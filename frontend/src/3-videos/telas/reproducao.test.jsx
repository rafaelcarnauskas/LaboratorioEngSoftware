// F5 etapa 3: regras do player, aviso de retorno e faixa de rede.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CHAVE_QUALIDADE, acumularReproducao, deveOferecerRetomada, escolherQualidade, fonteDoVideo, formatarTempo,
} from '../modelo/reproducao'

const historico = vi.hoisted(() => ({ carregarPosicao: vi.fn(), salvarPosicao: vi.fn() }))
vi.mock('../../5-historico/servico', () => ({ apiAtiva: true, ...historico }))
const videos = vi.hoisted(() => ({ medirBanda: vi.fn() }))
vi.mock('../servico', () => videos)
const downloads = vi.hoisted(() => ({ armazem: { obter: vi.fn() }, baixarVideo: vi.fn() }))
vi.mock('../modelo/downloads', () => downloads)
vi.mock('../../1-autenticacao/modelo/session.js', () => ({ getSession: () => ({ user: { id: 'ana' } }) }))

const { default: PlayerVideo } = await import('./PlayerVideo')
const { default: FaixaConexao } = await import('../../app/FaixaConexao')

const midias = [{ q: 360, url: 'http://api/v1/360', kbps: 175 }, { q: 720, url: 'http://api/v1/720', kbps: 448 }]
const find = { id: 'demo-5min-1', title: 'Treino', duration: 300, image: 'capa.png', midias }

// O jsdom não reproduz mídia: o teste controla tempo, pausa e prontidão do elemento.
function controlarVideo(video) {
  const estado = { currentTime: 0, paused: true }
  Object.defineProperty(video, 'readyState', { configurable: true, value: 4 })
  Object.defineProperty(video, 'currentTime', { configurable: true, get: () => estado.currentTime, set: (v) => { estado.currentTime = v } })
  Object.defineProperty(video, 'paused', { configurable: true, get: () => estado.paused })
  // Evento nativo (sem o act do fireEvent): o autoplay chama play() de dentro de um efeito.
  video.play = vi.fn(() => { estado.paused = false; video.dispatchEvent(new Event('play')); return Promise.resolve() })
  video.pause = vi.fn(() => { if (!estado.paused) { estado.paused = true; video.dispatchEvent(new Event('pause')) } })
  return estado
}

beforeEach(() => {
  localStorage.clear()
  historico.carregarPosicao.mockResolvedValue(null)
  historico.salvarPosicao.mockResolvedValue(true)
  videos.medirBanda.mockResolvedValue(null)
  downloads.armazem.obter.mockResolvedValue(null)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('regras puras', () => {
  it('qualidade: manual vence, depois medição, downlink só como pista; 2,5 Mbps é o limiar', () => {
    expect(escolherQualidade({ manual: '360', medidoMbps: 50 })).toBe(360)
    expect(escolherQualidade({ manual: '720', medidoMbps: 0.1 })).toBe(720)
    expect(escolherQualidade({ medidoMbps: 1.5 })).toBe(720)
    expect(escolherQualidade({ medidoMbps: 1.4, downlinkMbps: 10 })).toBe(360)
    expect(escolherQualidade({ downlinkMbps: 10 })).toBe(720)
    expect(escolherQualidade({ downlinkMbps: 0.5 })).toBe(360)
    // Sem medição nem pista: a melhor disponível.
    expect(escolherQualidade({})).toBe(720)
    expect(escolherQualidade({ medidoMbps: 10, disponiveis: [360] })).toBe(360)
    expect(escolherQualidade({ manual: '720', disponiveis: [360] })).toBe(360)
  })

  it('fonte: midias têm precedência sobre mediaUrl', () => {
    expect(fonteDoVideo({ midias, mediaUrl: 'http://externo' }, 720)).toBe('http://api/v1/720')
    expect(fonteDoVideo({ midias: [], mediaUrl: 'http://externo' }, 720)).toBe('http://externo')
    expect(fonteDoVideo({ midias: [] }, 360)).toBeNull()
  })

  it('tempo reproduzido: só deltas de 0 a 1,5 s contam (seek não), com teto na duração', () => {
    let e = { ultimo: null, total: 0 }
    for (const t of [0, 1, 2, 3, 60, 61, 30, 31]) e = acumularReproducao(e, t, 300)
    expect(e.total).toBe(5) // 0→3 (3 s), 60→61 (1 s), 30→31 (1 s); os pulos 3→60 e 61→30 não contam
    e = acumularReproducao({ ultimo: 9, total: 9.5 }, 10, 10)
    expect(e.total).toBe(10)
  })

  it('retomada só entre 5 s e duração − 10 s; mm:ss', () => {
    expect([4, 5, 290, 291].map((p) => deveOferecerRetomada(p, 300))).toEqual([false, true, true, false])
    expect(formatarTempo(125.9)).toBe('02:05')
  })
})

describe('PlayerVideo', () => {
  it('em foco, começa sozinho da posição salva (sem perguntar)', async () => {
    historico.carregarPosicao.mockResolvedValue({ segundos: 125, atualizadoEm: 'x' })
    const { rerender } = render(<PlayerVideo find={find} ativo={false} onReproduzido={() => {}} />)
    expect(historico.carregarPosicao).not.toHaveBeenCalled()
    const video = screen.getByTestId('player')
    const estado = controlarVideo(video)
    rerender(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)

    await waitFor(() => expect(video.play).toHaveBeenCalledTimes(1))
    expect(estado.currentTime).toBe(125)
    await waitFor(() => expect(screen.queryByText(/Continuar de/)).toBeNull())
    expect(historico.carregarPosicao).toHaveBeenCalledTimes(1)

    // Aviso de retorno: diz de onde continuou e deixa voltar ao início.
    const aviso = await screen.findByRole('status', { name: 'Continuando de onde parou' })
    expect(aviso.textContent).toContain('Continuando de 02:05')
    fireEvent.click(screen.getByRole('button', { name: 'Do início' }))
    expect(estado.currentTime).toBe(0)
    expect(screen.queryByRole('status', { name: 'Continuando de onde parou' })).toBeNull()
  })

  it('o aviso de retorno some sozinho', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    historico.carregarPosicao.mockResolvedValue({ segundos: 125, atualizadoEm: 'x' })
    const { rerender } = render(<PlayerVideo find={find} ativo={false} onReproduzido={() => {}} />)
    controlarVideo(screen.getByTestId('player'))
    rerender(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    await screen.findByRole('status', { name: 'Continuando de onde parou' })
    act(() => { vi.advanceTimersByTime(8_000) })
    expect(screen.queryByRole('status', { name: 'Continuando de onde parou' })).toBeNull()
  })

  it('posição fora da janela (perto do início ou do fim): começa do início', async () => {
    historico.carregarPosicao.mockResolvedValue({ segundos: 3, atualizadoEm: 'x' })
    const { rerender } = render(<PlayerVideo find={find} ativo={false} onReproduzido={() => {}} />)
    const video = screen.getByTestId('player')
    const estado = controlarVideo(video)
    rerender(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    await waitFor(() => expect(video.play).toHaveBeenCalledTimes(1))
    expect(estado.currentTime).toBe(0)
    expect(screen.queryByRole('status', { name: 'Continuando de onde parou' })).toBeNull()
  })

  it('conta só o tempo reproduzido (seek não) e salva a posição inteira ao pausar', () => {
    const onReproduzido = vi.fn()
    render(<PlayerVideo find={find} ativo onReproduzido={onReproduzido} />)
    const video = screen.getByTestId('player')
    const estado = controlarVideo(video)

    video.play()
    for (const t of [0.5, 1.4, 2.3, 150, 150.9]) {
      estado.currentTime = t
      fireEvent.timeUpdate(video)
    }
    const total = onReproduzido.mock.calls.reduce((soma, [, delta]) => soma + delta, 0)
    expect(total).toBeCloseTo(3.2) // 0→2,3 e 150→150,9; o pulo para 150 não conta
    expect(onReproduzido).toHaveBeenCalledWith('demo-5min-1', expect.any(Number))

    video.pause()
    expect(historico.salvarPosicao).toHaveBeenLastCalledWith('demo-5min-1', 150.9, { keepalive: false })
  })

  it('sair da tela salva a posição com keepalive; sem ter tocado, não salva', () => {
    const { unmount } = render(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    unmount()
    expect(historico.salvarPosicao).not.toHaveBeenCalled()

    render(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    const video = screen.getByTestId('player')
    const estado = controlarVideo(video)
    video.play()
    estado.currentTime = 42.7
    fireEvent.timeUpdate(video)
    cleanup()
    expect(historico.salvarPosicao).toHaveBeenLastCalledWith('demo-5min-1', 42.7, { keepalive: true })
  })

  it('qualidade: Auto segue a banda medida; a escolha manual fica no localStorage', async () => {
    videos.medirBanda.mockResolvedValue(8)
    render(<PlayerVideo find={find} ativo={false} onReproduzido={() => {}} />)
    const video = screen.getByTestId('player')
    expect(videos.medirBanda).toHaveBeenCalledWith('http://api/v1/360')
    await waitFor(() => expect(video.dataset.qualidade).toBe('720'))
    expect(video.getAttribute('src')).toBe('http://api/v1/720')
    expect(screen.getByRole('option', { name: 'Auto (720p)' })).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Qualidade'), { target: { value: '360' } })
    expect(video.getAttribute('src')).toBe('http://api/v1/360')
    expect(localStorage.getItem(CHAVE_QUALIDADE)).toBe('360')
  })

  it('troca de qualidade volta ao mesmo ponto e continua tocando', async () => {
    render(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    const video = screen.getByTestId('player')
    const estado = controlarVideo(video)
    Object.defineProperty(video, 'currentSrc', { configurable: true, get: () => video.getAttribute('src') })
    await waitFor(() => expect(video.getAttribute('src')).toBe('http://api/v1/720'))
    fireEvent.loadedMetadata(video)
    await waitFor(() => expect(video.play).toHaveBeenCalledTimes(1)) // autoplay
    estado.currentTime = 80
    fireEvent.timeUpdate(video)

    fireEvent.change(screen.getByLabelText('Qualidade'), { target: { value: '360' } })
    estado.currentTime = 0 // o navegador recarrega o arquivo
    estado.paused = true
    fireEvent.loadedMetadata(video)
    expect(estado.currentTime).toBe(80)
    expect(video.play).toHaveBeenCalledTimes(2)
  })
})

describe('PlayerVideo: rede', () => {
  it('fora de foco não pré-carrega; no Auto, sem src enquanto a banda é medida', async () => {
    let medir
    videos.medirBanda.mockReturnValue(new Promise((resolve) => { medir = resolve }))
    const { rerender } = render(<PlayerVideo find={find} ativo={false} onReproduzido={() => {}} />)
    const video = screen.getByTestId('player')
    expect(video.getAttribute('preload')).toBe('none')
    expect(video.hasAttribute('src')).toBe(false)

    rerender(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    expect(video.getAttribute('preload')).toBe('metadata')
    expect(video.hasAttribute('src')).toBe(false)
    await act(async () => { medir(1) })
    expect(video.getAttribute('src')).toBe('http://api/v1/360')
  })

  it('com qualidade manual não espera a medição', () => {
    localStorage.setItem(CHAVE_QUALIDADE, '720')
    videos.medirBanda.mockReturnValue(new Promise(() => {}))
    render(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    expect(screen.getByTestId('player').getAttribute('src')).toBe('http://api/v1/720')
    expect(videos.medirBanda).not.toHaveBeenCalled()
  })
})

describe('PlayerVideo: começa sozinho', () => {
  it('toca sozinho assim que tem arquivo (no Auto, depois da medição)', async () => {
    let medir
    videos.medirBanda.mockReturnValue(new Promise((resolve) => { medir = resolve }))
    render(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    const video = screen.getByTestId('player')
    controlarVideo(video)
    expect(video.play).not.toHaveBeenCalled() // ainda medindo: sem arquivo
    await act(async () => { medir(10) })
    expect(video.getAttribute('src')).toBe('http://api/v1/720')
    expect(video.play).toHaveBeenCalledTimes(1)
  })

  it('se o navegador barra o som, toca sem som', async () => {
    localStorage.setItem(CHAVE_QUALIDADE, '360')
    const { rerender } = render(<PlayerVideo find={find} ativo={false} onReproduzido={() => {}} />)
    const video = screen.getByTestId('player')
    controlarVideo(video)
    video.play.mockImplementationOnce(() => Promise.reject(new DOMException('sem gesto', 'NotAllowedError')))
    rerender(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    await waitFor(() => expect(video.play).toHaveBeenCalledTimes(2))
    expect(video.muted).toBe(true)
  })

  it('rolar para longe pausa; voltar toca de novo', async () => {
    const { rerender } = render(<PlayerVideo find={find} ativo={false} onReproduzido={() => {}} />)
    const video = screen.getByTestId('player')
    controlarVideo(video)
    rerender(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    await waitFor(() => expect(video.play).toHaveBeenCalledTimes(1))
    rerender(<PlayerVideo find={find} ativo={false} onReproduzido={() => {}} />)
    expect(video.pause).toHaveBeenCalled()
    rerender(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    expect(video.play).toHaveBeenCalledTimes(2)
  })
})

describe('PlayerVideo: baixar', () => {
  it('Baixar guarda o 360p do usuário; em foco, um vídeo já baixado aparece como Baixado', async () => {
    let terminar
    downloads.baixarVideo.mockReturnValue(new Promise((resolve) => { terminar = resolve }))
    render(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    await waitFor(() => expect(downloads.armazem.obter).toHaveBeenCalledWith('ana', 'demo-5min-1'))
    fireEvent.click(screen.getByRole('button', { name: 'Baixar (360p)' }))
    expect(screen.getByRole('button', { name: 'Baixando…' }).disabled).toBe(true)
    expect(downloads.baixarVideo).toHaveBeenCalledWith(find, 'ana')
    await act(async () => { terminar({}) })
    expect(screen.getByRole('button', { name: 'Baixado ✓' })).toBeTruthy()
    cleanup()

    downloads.armazem.obter.mockResolvedValue({ videoId: 'demo-5min-1' })
    render(<PlayerVideo find={find} ativo onReproduzido={() => {}} />)
    expect(await screen.findByRole('button', { name: 'Baixado ✓' })).toBeTruthy()
  })

  it('erro do download aparece no player', async () => {
    downloads.baixarVideo.mockRejectedValue(new Error('Sem espaço no navegador para guardar este vídeo.'))
    render(<PlayerVideo find={find} ativo={false} onReproduzido={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Baixar (360p)' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Sem espaço no navegador para guardar este vídeo.')
  })
})

describe('FaixaConexao', () => {
  it('avisa ao cair a rede e, ao voltar, mostra "Conexão restabelecida." por alguns segundos', () => {
    vi.useFakeTimers()
    render(<FaixaConexao />)
    const faixa = screen.getByTestId('faixa-conexao')
    expect(faixa.textContent).toBe('')
    act(() => { window.dispatchEvent(new Event('offline')) })
    expect(faixa.textContent).toBe('Você está off-line — só os downloads tocam.')
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(faixa.textContent).toBe('Conexão restabelecida.')
    act(() => { vi.advanceTimersByTime(5000) })
    expect(faixa.textContent).toBe('')
  })
})
