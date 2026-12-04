// useCommunities: chave por usuário, join/leave otimistas com desfazer em
// falha, "a última ação vence" e convergência com `GET /comunidades/minhas`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import useCommunities from './useCommunities'
import { communities, findCommunity } from './communities'
import { minhasComunidades, participarNaComunidade, sairDaComunidade } from '../servico'
import { installLocalStorageStub } from '../../tests/helpers/localStorageStub'

vi.mock('../servico', () => ({
  participarNaComunidade: vi.fn(),
  sairDaComunidade: vi.fn(),
  minhasComunidades: vi.fn(),
}))

const chave = (usuarioId) => `choosen.communities.v1.${usuarioId}`
const ids = (result) => result.current.memberships.map((m) => m.id)

// Promessa resolvida/rejeitada à mão, para controlar a ordem das respostas.
function adiada() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

let stub = null
let restoreStorage = null
let contagens = null

beforeEach(() => {
  const installed = installLocalStorageStub()
  stub = installed.storage
  restoreStorage = installed.restore
  contagens = new Map(communities.map((c) => [c.id, c.memberCount]))
  participarNaComunidade.mockReset().mockResolvedValue({})
  sairDaComunidade.mockReset().mockResolvedValue({})
  minhasComunidades.mockReset().mockResolvedValue([])
})

afterEach(() => {
  vi.unstubAllEnvs()
  for (const community of communities) community.memberCount = contagens.get(community.id)
  restoreStorage?.()
})

describe('useCommunities: dados por usuário', () => {
  it('sem usuário fica vazio e não grava nada', () => {
    const { result } = renderHook(() => useCommunities(null))
    act(() => result.current.joinCommunity('poli-usp'))
    expect(ids(result)).toEqual(['poli-usp'])
    expect(stub.snapshot()).toEqual({})
  })

  it('apaga a chave antiga sem sufixo e não a usa', () => {
    stub.seed({ 'choosen.communities.v1': JSON.stringify([{ id: 'poli-usp', joinedAt: 1 }]) })
    const { result } = renderHook(() => useCommunities('a'))
    expect(ids(result)).toEqual([])
    expect(stub.raw('choosen.communities.v1')).toBeNull()
  })

  it('recarrega da chave do novo usuário ao trocar de conta', () => {
    stub.seed({
      [chave('a')]: JSON.stringify([{ id: 'poli-usp', joinedAt: 1 }]),
      [chave('b')]: JSON.stringify([{ id: 'vida-de-pet', joinedAt: 2 }]),
    })
    const { result, rerender } = renderHook(({ usuario }) => useCommunities(usuario), {
      initialProps: { usuario: 'a' },
    })
    expect(ids(result)).toEqual(['poli-usp'])

    rerender({ usuario: 'b' })
    expect(ids(result)).toEqual(['vida-de-pet'])

    // Logout: nada do anterior fica em memória.
    rerender({ usuario: null })
    expect(ids(result)).toEqual([])

    rerender({ usuario: 'a' })
    act(() => result.current.joinCommunity('judo-brasil'))
    expect(JSON.parse(stub.raw(chave('a'))).map((m) => m.id)).toEqual(['poli-usp', 'judo-brasil'])
    expect(JSON.parse(stub.raw(chave('b'))).map((m) => m.id)).toEqual(['vida-de-pet'])
  })
})

describe('useCommunities: ações otimistas', () => {
  it('entra na hora, ajusta a contagem e depois usa a do servidor', async () => {
    const resposta = adiada()
    participarNaComunidade.mockReturnValue(resposta.promise)
    const antes = findCommunity('poli-usp').memberCount
    const { result } = renderHook(() => useCommunities('a'))

    act(() => result.current.joinCommunity('poli-usp'))
    expect(ids(result)).toEqual(['poli-usp'])
    expect(JSON.parse(stub.raw(chave('a'))).map((m) => m.id)).toEqual(['poli-usp'])
    expect(findCommunity('poli-usp').memberCount).toBe(antes + 1)

    await act(async () => resposta.resolve({ quantidade_membros: 42 }))
    expect(participarNaComunidade).toHaveBeenCalledWith('poli-usp')
    expect(findCommunity('poli-usp').memberCount).toBe(42)
    expect(result.current.syncError).toBe('')
  })

  it('desfaz a entrada e a contagem quando o servidor falha', async () => {
    const resposta = adiada()
    participarNaComunidade.mockReturnValue(resposta.promise)
    const antes = findCommunity('poli-usp').memberCount
    const { result } = renderHook(() => useCommunities('a'))

    act(() => result.current.joinCommunity('poli-usp'))
    await act(async () => resposta.reject(new Error('rede')))

    expect(ids(result)).toEqual([])
    expect(JSON.parse(stub.raw(chave('a')))).toEqual([])
    expect(findCommunity('poli-usp').memberCount).toBe(antes)
    expect(result.current.syncError).toBe('Não foi possível entrar em Poli USP. Tente de novo.')
  })

  it('desfaz a saída quando o servidor falha', async () => {
    stub.seed({ [chave('a')]: JSON.stringify([{ id: 'vida-de-pet', joinedAt: 5 }]) })
    sairDaComunidade.mockRejectedValue(new Error('rede'))
    const antes = findCommunity('vida-de-pet').memberCount
    const { result } = renderHook(() => useCommunities('a'))

    act(() => result.current.leaveCommunity('vida-de-pet'))
    expect(ids(result)).toEqual([])
    expect(findCommunity('vida-de-pet').memberCount).toBe(antes - 1)

    await waitFor(() => expect(result.current.syncError).toBe('Não foi possível sair de Vida de Pet. Tente de novo.'))
    expect(result.current.memberships).toEqual([{ id: 'vida-de-pet', joinedAt: 5 }])
    expect(findCommunity('vida-de-pet').memberCount).toBe(antes)
  })

  it('a última ação vence: a falha de uma ação antiga não desfaz a nova', async () => {
    const entrada = adiada()
    participarNaComunidade.mockReturnValue(entrada.promise)
    const saida = adiada()
    sairDaComunidade.mockReturnValue(saida.promise)
    const antes = findCommunity('poli-usp').memberCount
    const { result } = renderHook(() => useCommunities('a'))

    act(() => result.current.joinCommunity('poli-usp'))
    act(() => result.current.leaveCommunity('poli-usp'))
    expect(ids(result)).toEqual([])

    // A entrada (antiga) falha: nada é desfeito, a saída ainda vai decidir.
    await act(async () => entrada.reject(new Error('rede')))
    expect(ids(result)).toEqual([])
    expect(result.current.syncError).toBe('')

    await act(async () => saida.resolve({ quantidade_membros: antes }))
    expect(ids(result)).toEqual([])
    expect(findCommunity('poli-usp').memberCount).toBe(antes)
    expect(result.current.syncError).toBe('')
  })

  it('se a última ação falha, volta ao que o servidor confirmou', async () => {
    participarNaComunidade.mockRejectedValue(new Error('rede'))
    sairDaComunidade.mockRejectedValue(new Error('rede'))
    const antes = findCommunity('poli-usp').memberCount
    const { result } = renderHook(() => useCommunities('a'))

    act(() => result.current.joinCommunity('poli-usp'))
    act(() => result.current.leaveCommunity('poli-usp'))
    act(() => result.current.joinCommunity('poli-usp'))

    await waitFor(() => expect(result.current.syncError).not.toBe(''))
    expect(ids(result)).toEqual([])
    expect(findCommunity('poli-usp').memberCount).toBe(antes)
  })
})

describe('useCommunities: convergência com o servidor', () => {
  beforeEach(() => {
    vi.stubEnv('MODE', 'development')
  })

  it('substitui o local pelo servidor, mantendo só comunidades do catálogo', async () => {
    stub.seed({ [chave('a')]: JSON.stringify([{ id: 'poli-usp', joinedAt: 1 }]) })
    minhasComunidades.mockResolvedValue([
      { comunidade_id: 'vida-de-pet', entrou_em: '2026-01-02T00:00:00Z' },
      { comunidade_id: 'comunidade-so-no-servidor', entrou_em: '2026-01-03T00:00:00Z' },
    ])
    const { result } = renderHook(() => useCommunities('a'))

    await waitFor(() => expect(ids(result)).toEqual(['vida-de-pet']))
    expect(result.current.memberships[0].joinedAt).toBe(Date.parse('2026-01-02T00:00:00Z'))
    expect(JSON.parse(stub.raw(chave('a'))).map((m) => m.id)).toEqual(['vida-de-pet'])
    expect(result.current.syncError).toBe('')
  })

  it('mantém o local, sem erro, quando a busca falha', async () => {
    stub.seed({ [chave('a')]: JSON.stringify([{ id: 'poli-usp', joinedAt: 1 }]) })
    minhasComunidades.mockRejectedValue(new Error('rede'))
    const { result } = renderHook(() => useCommunities('a'))

    await waitFor(() => expect(minhasComunidades).toHaveBeenCalled())
    await act(async () => {})
    expect(ids(result)).toEqual(['poli-usp'])
    expect(result.current.syncError).toBe('')
    expect(result.current.storageError).toBe('')
  })

  it('não busca sem usuário', async () => {
    renderHook(() => useCommunities(null))
    await act(async () => {})
    expect(minhasComunidades).not.toHaveBeenCalled()
  })
})
