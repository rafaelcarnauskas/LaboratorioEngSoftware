// F1: ordenar/filtrar a busca por avaliação.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { searchVideos } from './search'

const videos = [
  { id: 'a', title: 'A', creator: '@x', category: 'Sports', duration: '0:30', mediaAvaliacao: 3.2 },
  { id: 'b', title: 'B', creator: '@x', category: 'Tips', duration: '0:30', mediaAvaliacao: 4.8 },
  { id: 'c', title: 'C', creator: '@x', category: 'Sports', duration: '0:30', mediaAvaliacao: null },
]

describe('searchVideos por avaliação', () => {
  it('ordena pela média, sem avaliação por último', () => {
    expect(searchVideos(videos, { sort: 'rating' }).map((v) => v.id)).toEqual(['b', 'a', 'c'])
  })

  it('filtra pela nota mínima', () => {
    expect(searchVideos(videos, { minRating: 4 }).map((v) => v.id)).toEqual(['b'])
    expect(searchVideos(videos, { minRating: 0 }).map((v) => v.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('searchOnServer por avaliação, comunidade e autor (F6)', () => {
  afterEach(() => {
    vi.resetModules()
    vi.doUnmock('../servico')
  })

  it('pede tudo ao GET /busca (ordem=rating, comunidade, authorId) e aplica só a nota mínima', async () => {
    const buscarVideos = vi.fn(async () => [
      { id: 'b', title: 'Bola', creator: 'x', authorId: 'u-1', category: 'sports', communityId: 'poli', durationSeconds: 30,
        summary: 'Resumo da bola', mediaAvaliacao: 4.5, totalAvaliacoes: 2 },
      { id: 'd', title: 'Dica', creator: 'x', authorId: 'u-1', category: 'tips', communityId: 'poli', durationSeconds: 30,
        summary: '', mediaAvaliacao: 3.9, totalAvaliacoes: 1 },
    ])
    vi.doMock('../servico', () => ({ apiAtiva: true, buscarVideos }))
    const { searchOnServer } = await import('../orquestrador')

    const found = await searchOnServer({ query: '', category: 'All', duration: 'any', sort: 'rating', minRating: 4,
      community: 'poli', author: { id: 'u-1', nome: 'x' } })

    expect(buscarVideos).toHaveBeenCalledWith({ termo: '', categoria: 'All', duracao: 'any', ordem: 'rating', comunidade: 'poli', autor: 'u-1' })
    expect(found.map((v) => v.id)).toEqual(['b'])
    expect(found[0]).toMatchObject({ creator: '@x', authorId: 'u-1', communityId: 'poli', summary: 'Resumo da bola', duration: '0:30' })
  })
})

describe('searchVideos local por comunidade, autor e resumo', () => {
  const locais = [
    { id: 'a', title: 'A', creator: '@ana', authorId: 'u-1', category: 'Tips', communityId: 'poli', duration: '0:30', summary: 'cálculo sem decorar' },
    { id: 'b', title: 'B', creator: '@bia', category: 'Tips', communityId: 'pet', duration: '0:30', summary: '' },
  ]
  it('filtra e busca no resumo', () => {
    expect(searchVideos(locais, { community: 'pet' }).map((v) => v.id)).toEqual(['b'])
    expect(searchVideos(locais, { author: { id: 'u-1', nome: 'ana' } }).map((v) => v.id)).toEqual(['a'])
    expect(searchVideos(locais, { author: { id: 'u-9', nome: 'bia' } }).map((v) => v.id)).toEqual(['b'])
    expect(searchVideos(locais, { query: 'decorar' }).map((v) => v.id)).toEqual(['a'])
  })
})
