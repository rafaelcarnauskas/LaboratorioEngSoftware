// F5 etapa 4: downloads por usuário, "Meus downloads" e fila off-line de visualizações.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installLocalStorageStub } from '../../tests/helpers/localStorageStub'
import { perfilPadrao, semearSessao } from '../../tests/helpers/sessaoValida'
import { baixarVideo } from '../modelo/downloads'
import { enfileirar, enviarFila, pendentes } from '../../5-historico/modelo/filaOffline'
import { enviarFilaDoLogado, registrarOuEnfileirar } from '../../5-historico/servico'
import FaixaConexao from '../../app/FaixaConexao'

const armazemMock = vi.hoisted(() => ({ listar: vi.fn(), obter: vi.fn(), remover: vi.fn(), salvar: vi.fn() }))
vi.mock('../modelo/downloads', async (original) => ({ ...(await original()), armazem: armazemMock }))

const { default: MeusDownloads } = await import('./MeusDownloads')

const find = { id: 'demo-5min-1', title: 'Treino', duration: 300, midias: [
  { q: 360, url: 'http://api/360', kbps: 175 }, { q: 720, url: 'http://api/720', kbps: 448 }] }
const registro = (videoId, titulo) => ({ usuarioId: 'ana', videoId, titulo, duracao: 300, q: 360, bytes: 6_300_000, salvoEm: 1, blob: new Blob(['x']) })

let stub
function logar(id) {
  semearSessao(stub.storage, { ...perfilPadrao, id })
}
function ficarOnline(online) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
}

beforeEach(() => {
  stub = installLocalStorageStub()
  logar('ana')
  ficarOnline(true)
})
afterEach(() => {
  cleanup()
  stub.restore()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('fila off-line', () => {
  it('uma fila por usuário; envia só a pedida e remove cada item só depois do 2xx', async () => {
    enfileirar('ana', { findId: 'v1', seconds: 10, watchedAt: 1 })
    enfileirar('ana', { findId: 'v2', seconds: 20, watchedAt: 2 })
    enfileirar('bia', { findId: 'v3', seconds: 30, watchedAt: 3 })

    const enviar = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new TypeError('rede'))
    expect(await enviarFila('ana', enviar)).toBe(1)
    expect(pendentes('ana').map((i) => i.findId)).toEqual(['v2']) // a falha para o envio e o item fica
    expect(pendentes('bia').map((i) => i.findId)).toEqual(['v3'])

    expect(await enviarFila('ana', vi.fn().mockResolvedValue(undefined))).toBe(1)
    expect(pendentes('ana')).toEqual([])
  })

  it('registrarOuEnfileirar: off-line ou falha de rede → fila do logado; erro HTTP não entra', async () => {
    ficarOnline(false)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await registrarOuEnfileirar({ findId: 'v1', seconds: 5, watchedAt: 1 })).toBe('fila')
    expect(fetchMock).not.toHaveBeenCalled()

    ficarOnline(true)
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await registrarOuEnfileirar({ findId: 'v2', seconds: 6, watchedAt: 2 })).toBe('fila')
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 422 }))
    await expect(registrarOuEnfileirar({ findId: 'v3', seconds: 7, watchedAt: 3 })).rejects.toThrow('HTTP 422')
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 201 }))
    expect(await registrarOuEnfileirar({ findId: 'v4', seconds: 8, watchedAt: 4 })).toBe('enviada')

    expect(pendentes('ana').map((i) => i.findId)).toEqual(['v1', 'v2'])
    expect(pendentes('bia')).toEqual([])
  })

  it('envios simultâneos da fila do logado saem uma vez por item', async () => {
    enfileirar('ana', { findId: 'v1', seconds: 10, watchedAt: 1 })
    enfileirar('ana', { findId: 'v2', seconds: 20, watchedAt: 2 })
    const fetchMock = vi.fn(() => Promise.resolve(new Response('{}', { status: 201 })))
    vi.stubGlobal('fetch', fetchMock)
    const [a, b] = await Promise.all([enviarFilaDoLogado(), enviarFilaDoLogado()])
    expect([a, b]).toEqual([2, 2]) // a 2ª chamada reaproveita o mesmo envio
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(pendentes('ana')).toEqual([])
    expect(await enviarFilaDoLogado()).toBe(0) // a trava é solta no fim
  })

  it('a faixa mostra quantas visualizações a volta da rede enviou', async () => {
    vi.useFakeTimers()
    const aoVoltar = vi.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(2)
    render(<FaixaConexao aoVoltar={aoVoltar} />)
    expect(aoVoltar).toHaveBeenCalledTimes(1) // ao abrir on-line, a fila antiga sai em silêncio
    act(() => { window.dispatchEvent(new Event('offline')) })
    await act(async () => { window.dispatchEvent(new Event('online')) })
    expect(screen.getByTestId('faixa-conexao').textContent).toBe('Conexão restabelecida — 2 visualizações enviadas.')
    act(() => { vi.advanceTimersByTime(5000) })
    expect(screen.getByTestId('faixa-conexao').textContent).toBe('')
  })
})

describe('baixarVideo', () => {
  it('confere a cota, pede persistência, baixa o 360p e guarda com o usuário', async () => {
    const storage = { estimate: vi.fn().mockResolvedValue({ quota: 1e9, usage: 0 }), persist: vi.fn().mockResolvedValue(true) }
    const rede = vi.fn().mockResolvedValue(new Response('abc', { status: 206 }))
    const destino = { salvar: vi.fn() }
    const r = await baixarVideo(find, 'ana', { storage, rede, destino })
    expect(rede).toHaveBeenCalledWith('http://api/360')
    expect(storage.persist).toHaveBeenCalled()
    expect(destino.salvar).toHaveBeenCalledWith(expect.objectContaining({ usuarioId: 'ana', videoId: 'demo-5min-1', q: 360, bytes: 3 }))
    expect(r.blob.size).toBe(3)
  })

  it('sem espaço, sem usuário ou com HTTP de erro, não guarda nada', async () => {
    const destino = { salvar: vi.fn() }
    const cheio = { estimate: vi.fn().mockResolvedValue({ quota: 1e6, usage: 0 }) }
    await expect(baixarVideo(find, 'ana', { storage: cheio, rede: vi.fn(), destino })).rejects.toThrow('Sem espaço')
    await expect(baixarVideo(find, null, { destino })).rejects.toThrow()
    const falha = vi.fn().mockResolvedValue(new Response('', { status: 404 }))
    await expect(baixarVideo(find, 'ana', { storage: {}, rede: falha, destino })).rejects.toThrow('HTTP 404')
    expect(destino.salvar).not.toHaveBeenCalled()
  })
})

describe('Meus downloads', () => {
  it('lista só os do usuário logado, toca por objectURL (revogado na troca) e remove', async () => {
    armazemMock.listar.mockResolvedValue([registro('v1', 'Treino'), registro('v2', 'Pets')])
    armazemMock.remover.mockResolvedValue(undefined)
    const criar = vi.fn().mockReturnValueOnce('blob:1').mockReturnValueOnce('blob:2')
    const revogar = vi.fn()
    vi.stubGlobal('URL', Object.assign(globalThis.URL, { createObjectURL: criar, revokeObjectURL: revogar }))

    render(<MeusDownloads onBack={() => {}} />)
    expect(await screen.findByText('Treino')).toBeTruthy()
    expect(armazemMock.listar).toHaveBeenCalledWith('ana')
    expect(screen.getAllByText('360p · 6,3 MB')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: 'Assistir Treino' }))
    expect(screen.getByTestId('player-baixado').getAttribute('src')).toBe('blob:1')
    fireEvent.click(screen.getByRole('button', { name: 'Assistir Pets' }))
    expect(revogar).toHaveBeenCalledWith('blob:1')
    expect(screen.getByTestId('player-baixado').getAttribute('src')).toBe('blob:2')

    fireEvent.click(screen.getByRole('button', { name: 'Remover Pets' }))
    await waitFor(() => expect(screen.queryByText('Pets')).toBeNull())
    expect(armazemMock.remover).toHaveBeenCalledWith('ana', 'v2')
    expect(screen.queryByTestId('player-baixado')).toBeNull()
    expect(revogar).toHaveBeenCalledWith('blob:2')
  })

  it('vazio e erro do armazenamento', async () => {
    armazemMock.listar.mockResolvedValueOnce([])
    render(<MeusDownloads onBack={() => {}} />)
    expect(await screen.findByText(/Nenhum vídeo baixado/)).toBeTruthy()
    cleanup()
    armazemMock.listar.mockRejectedValueOnce(new Error('idb'))
    render(<MeusDownloads onBack={() => {}} />)
    expect((await screen.findByRole('alert')).textContent).toMatch(/Não foi possível abrir/)
  })
})
