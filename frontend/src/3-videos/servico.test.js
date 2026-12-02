import { afterEach, describe, expect, it, vi } from 'vitest'
import { PRAZO_ARQUIVO_MS, avaliarVideo, exportarVideos, importarVideos } from './servico'

function responder(status, corpo) {
  const body = typeof corpo === 'string' ? corpo : JSON.stringify(corpo)
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })))
}

async function erroDe(promessa) {
  try {
    await promessa
  } catch (erro) {
    return erro
  }
  throw new Error('esperava falha')
}

describe('erros da API de vídeos', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('usa detail das rotas de vídeo (404)', async () => {
    responder(404, { detail: 'Vídeo não encontrado.' })
    const erro = await erroDe(avaliarVideo('x', 3))
    expect([erro.status, erro.message]).toEqual([404, 'Vídeo não encontrado.'])
  })

  it('no 422 de validação prefere a mensagem do primeiro campo', async () => {
    responder(422, { error: { code: 'validacao', message: 'Alguns campos são inválidos.',
      fields: [{ field: 'nota', message: 'Input should be less than or equal to 5' }] } })
    const erro = await erroDe(avaliarVideo('x', 6))
    expect([erro.status, erro.message]).toEqual([422, 'Input should be less than or equal to 5'])
  })

  it('sem fields usa error.message (401)', async () => {
    responder(401, { error: { code: 'sessao_invalida', message: 'Sessão inválida ou expirada. Entre novamente.' } })
    const erro = await erroDe(avaliarVideo('x', 3))
    expect([erro.status, erro.message]).toEqual([401, 'Sessão inválida ou expirada. Entre novamente.'])
  })

  it('corpo que não é JSON cai no texto padrão (500)', async () => {
    responder(500, 'Internal Server Error')
    const erro = await erroDe(avaliarVideo('x', 3))
    expect([erro.status, erro.message]).toEqual([500, 'PUT /videos/x/avaliacao respondeu 500'])
  })
})

describe('prazo das chamadas', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  // Promise que só termina quando o signal do fetch é abortado.
  const ateAbortar = (signal) => new Promise((_, rejeitar) => {
    signal.addEventListener('abort', () => rejeitar(new DOMException('abortado', 'AbortError')))
  })

  async function estadoDepois(promessa, ms) {
    let estado = 'pendente'
    promessa.then(() => { estado = 'ok' }, () => { estado = 'abortado' })
    await vi.advanceTimersByTimeAsync(ms)
    return estado
  }

  it('avaliarVideo aborta aos 8 s', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((url, init) => ateAbortar(init.signal)))
    const promessa = avaliarVideo('x', 3)
    expect(await estadoDepois(promessa, 7_999)).toBe('pendente')
    expect(await estadoDepois(promessa, 1)).toBe('abortado')
    await expect(promessa).rejects.toThrow('A operação demorou demais. Tente de novo.')
  })

  it('exportar mantém o prazo de 60 s também enquanto o corpo é baixado', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(async (url, init) => ({ ok: true, status: 200, blob: () => ateAbortar(init.signal) })))
    const promessa = exportarVideos('csv')
    expect(await estadoDepois(promessa, PRAZO_ARQUIVO_MS - 1)).toBe('pendente')
    expect(await estadoDepois(promessa, 1)).toBe('abortado')
  })

  it('importar espera mais que 8 s e aborta aos 60 s', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((url, init) => ateAbortar(init.signal)))
    const promessa = importarVideos(new File(['[]'], 'v.json'))
    expect(await estadoDepois(promessa, 8_001)).toBe('pendente')
    expect(await estadoDepois(promessa, PRAZO_ARQUIVO_MS - 8_001)).toBe('abortado')
  })
})
