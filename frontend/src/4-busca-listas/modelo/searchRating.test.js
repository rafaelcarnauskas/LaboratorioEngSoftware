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

describe('searchOnServer por avaliação', () => {
  afterEach(() => {
    vi.resetModules()
    vi.doUnmock('../servico')
    vi.doUnmock('../../3-videos/servico')
  })

  it('usa GET /videos?ordenar=avaliacao&notaMinima e aplica termo/categoria localmente', async () => {
    const listarVideos = vi.fn(async () => [
      { id: 'b', title: 'Bola', author: 'x', category: 'sports', duration: 30, mediaAvaliacao: 4.5, totalAvaliacoes: 2 },
      { id: 'd', title: 'Dica', author: 'y', category: 'tips', duration: 30, mediaAvaliacao: 4.1, totalAvaliacoes: 1 },
    ])
    vi.doMock('../servico', () => ({ apiAtiva: true, buscarVideos: vi.fn() }))
    vi.doMock('../../3-videos/servico', () => ({ listarVideos }))
    const { searchOnServer } = await import('../orquestrador')

    const found = await searchOnServer({ query: '', category: 'Sports', duration: 'any', sort: 'rating', minRating: 4 })

    expect(listarVideos).toHaveBeenCalledWith({ ordenar: 'avaliacao', notaMinima: 4 })
    expect(found.map((v) => v.id)).toEqual(['b'])
    expect(found[0]).toMatchObject({ creator: '@x', duration: '0:30', mediaAvaliacao: 4.5, totalAvaliacoes: 2 })
  })
})
