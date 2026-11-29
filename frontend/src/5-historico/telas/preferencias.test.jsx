// F3: seção "Para você" e categorias preferidas.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ParaVoce from './ParaVoce'
import CategoriasPreferidas from './CategoriasPreferidas'
import { installLocalStorageStub } from '../../tests/helpers/localStorageStub'
import { semearSessao } from '../../tests/helpers/sessaoValida'
import { chamadasDe, mockarRotas } from '../../tests/helpers/fetchRotas'

const RECOMENDADOS = 'GET /api/v1/historico/recomendados'
const CATEGORIAS = 'GET /api/v1/historico/preferencias/categorias'

let restore = () => {}
beforeEach(() => {
  const instalado = installLocalStorageStub()
  semearSessao(instalado.storage)
  restore = instalado.restore
})
afterEach(() => {
  cleanup()
  restore()
  vi.unstubAllGlobals()
})

describe('ParaVoce', () => {
  it('pede 10 recomendados e abre o vídeo escolhido', async () => {
    const fetchMock = mockarRotas({
      [RECOMENDADOS]: () => [200, [
        { id: 'sports-3', title: 'Treino de passe', category: 'sports', communityId: 'poli', author: 'coach', caption: '', duration: 40 },
      ]],
    })
    const onOpenFind = vi.fn()
    const user = userEvent.setup()
    render(<ParaVoce onOpenFind={onOpenFind} />)

    expect(screen.getByRole('heading', { name: 'Para você' })).toBeTruthy()
    await user.click(await screen.findByRole('button', { name: /Treino de passe/ }))
    expect(onOpenFind).toHaveBeenCalledWith('poli', 'sports-3')
    const [chamada] = chamadasDe(fetchMock, RECOMENDADOS)
    expect(chamada.url.searchParams.get('limite')).toBe('10')
    expect(chamada.headers.Authorization).toBe('Bearer token-de-teste')
  })

  it('mostra estado vazio e erro', async () => {
    mockarRotas({ [RECOMENDADOS]: () => [200, []] })
    render(<ParaVoce onOpenFind={() => {}} />)
    expect(await screen.findByText('Assista a alguns vídeos para receber recomendações.')).toBeTruthy()
    cleanup()

    mockarRotas({ [RECOMENDADOS]: () => [500, {}] })
    render(<ParaVoce onOpenFind={() => {}} />)
    expect((await screen.findByRole('alert')).textContent).toBe('Não foi possível carregar as recomendações.')
  })
})

describe('CategoriasPreferidas', () => {
  it('lista as categorias na ordem do back, com rótulo em português e pontos', async () => {
    mockarRotas({ [CATEGORIAS]: () => [200, [{ categoria: 'sports', pontos: 7 }, { categoria: 'tips', pontos: 1 }]] })
    render(<CategoriasPreferidas />)

    const itens = await screen.findAllByRole('listitem')
    expect(itens.map((item) => item.textContent)).toEqual(['Esportes7 pontos', 'Dicas1 ponto'])
  })

  it('mostra erro quando o back falha', async () => {
    mockarRotas({ [CATEGORIAS]: () => [503, {}] })
    render(<CategoriasPreferidas />)
    expect((await screen.findByRole('alert')).textContent).toBe('Não foi possível carregar suas preferências.')
  })
})

describe('ParaVoce: card pelo catálogo do front', () => {
  it('o que o back traz vale; capa nula e legenda saem do catálogo; fora dele, capa gerada', async () => {
    const { findsById } = await import('../../3-videos/modelo/findsIndex')
    const [id, local] = findsById.entries().next().value
    mockarRotas({
      [RECOMENDADOS]: () => [200, [
        { id, title: local.title, category: local.category, communityId: local.communityId, author: 'outro', image: null },
        { id: 'fora-do-catalogo', title: 'Só no back', category: 'tips', communityId: 'poli', author: 'x', image: null },
      ]],
    })
    render(<ParaVoce onOpenFind={() => {}} />)

    const doCatalogo = await screen.findByRole('button', { name: new RegExp(local.title) })
    expect(doCatalogo.querySelector('img').getAttribute('src')).toBe(local.image)
    expect(doCatalogo.textContent).toContain('@outro')
    const fora = screen.getByRole('button', { name: /Só no back/ })
    expect(fora.querySelector('img').getAttribute('src')).toBeTruthy()
  })
})
