// Recarga do catálogo descartada quando a sessão mudou no meio da busca.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { carregarCatalogo } from './catalogo'
import { finds } from '../3-videos/modelo/finds'
import { substituirFinds } from '../3-videos/modelo/findsIndex'
import { mockarRotas } from '../tests/helpers/fetchRotas'

const originais = [...finds]
const VIDEO = { id: 'novo-1', title: 'Novo', category: 'sports', communityId: 'poli-usp', author: 'x', caption: '', duration: 10 }

afterEach(() => {
  substituirFinds(originais)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('carregarCatalogo', () => {
  it('troca os finds quando a sessão continua a mesma', async () => {
    mockarRotas({ 'GET /api/v1/videos': () => [200, [VIDEO]], 'GET /api/v1/comunidades': () => [500, {}] })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const resultado = await carregarCatalogo()
    expect(resultado.videos).toBe(true)
    expect(finds.map((f) => f.id)).toEqual(['novo-1'])
  })

  it('com aindaValido falso não troca nada e devolve videos:false', async () => {
    mockarRotas({ 'GET /api/v1/videos': () => [200, [VIDEO]], 'GET /api/v1/comunidades': () => [200, []] })
    const resultado = await carregarCatalogo({ aindaValido: () => false })
    expect(resultado).toEqual({ videos: false, comunidades: false })
    expect(finds.map((f) => f.id)).toEqual(originais.map((f) => f.id))
  })
})
