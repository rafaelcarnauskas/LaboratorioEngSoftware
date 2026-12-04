// Listas, tempo e nichos separados por usuário: chave própria, recarga ao trocar
// de conta e, nas listas, nada de uma conta sobe para outra.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import useLists from '../4-busca-listas/modelo/useLists'
import useMyTime from '../5-historico/modelo/useMyTime'
import useCommunityNiches from '../2-comunidades/modelo/useCommunityNiches'
import { carregarListas, enviarOperacoes } from '../4-busca-listas/servico'
import { installLocalStorageStub } from './helpers/localStorageStub'

vi.mock('../4-busca-listas/servico', () => ({
  apiAtiva: true,
  erroApi: 'erro de api',
  carregarListas: vi.fn(),
  enviarOperacoes: vi.fn(),
}))

const lista = (id) => ({ id, name: `Lista ${id}`, description: '', tone: 'gold', updatedAt: 1, videoIds: [] })

let stub = null
let restoreStorage = null

beforeEach(() => {
  const installed = installLocalStorageStub()
  stub = installed.storage
  restoreStorage = installed.restore
  carregarListas.mockReset().mockResolvedValue([])
  enviarOperacoes.mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  restoreStorage?.()
})

// Listas que cada chamada a enviarOperacoes criou no servidor.
const criadas = () =>
  enviarOperacoes.mock.calls.flatMap(([, ops]) => ops.filter((op) => op.type === 'create').map((op) => op.listId))

describe('useLists por usuário', () => {
  it('as listas de A não sobem para a conta de B', async () => {
    stub.seed({ 'choosen.lists.v1.a': JSON.stringify([lista('da-a')]) })
    carregarListas.mockImplementation(async (usuario) => (usuario === 'a' ? [lista('da-a')] : []))
    const { result, rerender } = renderHook(({ usuario }) => useLists(usuario), { initialProps: { usuario: 'a' } })
    await waitFor(() => expect(carregarListas).toHaveBeenCalledWith('a'))

    rerender({ usuario: 'b' })
    expect(result.current.lists).toEqual([])
    await waitFor(() => expect(carregarListas).toHaveBeenCalledWith('b'))
    await act(async () => {})

    expect(enviarOperacoes).not.toHaveBeenCalled()
    expect(result.current.lists).toEqual([])
    expect(JSON.parse(stub.raw('choosen.lists.v1.b') ?? '[]')).toEqual([])
    expect(JSON.parse(stub.raw('choosen.lists.v1.a')).map((l) => l.id)).toEqual(['da-a'])
  })

  it('servidor vazio recebe só as listas da chave do próprio usuário', async () => {
    stub.seed({
      'choosen.lists.v1.b': JSON.stringify([lista('da-b')]),
      'choosen.lists.v1.a': JSON.stringify([lista('da-a')]),
    })
    renderHook(() => useLists('b'))
    await waitFor(() => expect(enviarOperacoes).toHaveBeenCalled())
    expect(criadas()).toEqual(['da-b'])
    expect(enviarOperacoes.mock.calls[0][0]).toBe('b')
  })

  it('apaga a chave antiga sem sufixo e nunca a envia', async () => {
    stub.seed({ 'choosen.lists.v1': JSON.stringify([lista('sem-dono')]) })
    const { result } = renderHook(() => useLists('a'))
    expect(result.current.lists).toEqual([])
    expect(stub.raw('choosen.lists.v1')).toBeNull()
    await waitFor(() => expect(carregarListas).toHaveBeenCalled())
    await act(async () => {})
    expect(enviarOperacoes).not.toHaveBeenCalled()
  })

  it('sem usuário fica vazio, não grava e não chama o servidor', () => {
    const { result } = renderHook(() => useLists(null))
    act(() => result.current.updateLists([lista('x')]))
    expect(result.current.lists).toEqual([lista('x')])
    expect(stub.snapshot()).toEqual({})
    expect(carregarListas).not.toHaveBeenCalled()
    expect(enviarOperacoes).not.toHaveBeenCalled()
  })
})

describe('useMyTime por usuário', () => {
  it('cada usuário tem a própria chave e a troca recarrega', () => {
    stub.seed({
      'choosen.mytime.v1.a': JSON.stringify({ dailyLimit: 30, reminders: { bedtime: false, screenTime: true, weekly: true } }),
      'choosen.mytime.v1': JSON.stringify({ dailyLimit: 120, reminders: { bedtime: true, screenTime: true, weekly: true } }),
    })
    const { result, rerender } = renderHook(({ usuario }) => useMyTime(usuario), { initialProps: { usuario: 'a' } })
    expect(result.current.settings.dailyLimit).toBe(30)
    expect(stub.raw('choosen.mytime.v1')).toBeNull()

    rerender({ usuario: 'b' })
    expect(result.current.settings.dailyLimit).toBe(60)
    act(() => result.current.setDailyLimit(90))
    expect(JSON.parse(stub.raw('choosen.mytime.v1.b')).dailyLimit).toBe(90)
    expect(JSON.parse(stub.raw('choosen.mytime.v1.a')).dailyLimit).toBe(30)

    rerender({ usuario: null })
    expect(result.current.settings.dailyLimit).toBe(60)
  })
})

describe('useCommunityNiches por usuário', () => {
  it('cada usuário tem os próprios filtros e a chave antiga é apagada', () => {
    stub.seed({
      'choosen.communityNiches.v1.a': JSON.stringify({ 'poli-usp': ['basquete'] }),
      'choosen.communityNiches.v1': JSON.stringify({ 'poli-usp': ['atletismo'] }),
    })
    const { result, rerender } = renderHook(({ usuario }) => useCommunityNiches(usuario), { initialProps: { usuario: 'a' } })
    expect(result.current.nichesFor('poli-usp')).toEqual(['basquete'])
    expect(stub.raw('choosen.communityNiches.v1')).toBeNull()

    rerender({ usuario: 'b' })
    expect(result.current.nichesFor('poli-usp')).toEqual([])

    rerender({ usuario: null })
    act(() => result.current.toggleNiche('poli-usp', 'rotina'))
    act(() => result.current.toggleNiche('poli-usp', 'atletismo'))
    expect(result.current.nichesFor('poli-usp')).toEqual(['atletismo'])
    expect(Object.keys(stub.snapshot())).toEqual(['choosen.communityNiches.v1.a'])
  })
})
