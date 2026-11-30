// F6: busca com resumo, comunidade e "Vídeos de @autor".
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SearchView from './SearchView'

const VIDEOS = [
  { id: 'a', title: 'Cálculo rápido', creator: '@ana', authorId: 'u-ana', category: 'Tips', communityId: 'poli-usp',
    duration: '0:30', summary: 'Como estudar cálculo sem decorar', color: '#fff', artwork: 'search', mediaAvaliacao: null, totalAvaliacoes: 0 },
  { id: 'b', title: 'Gato dorminhoco', creator: '@bia', authorId: 'u-bia', category: 'Cute', communityId: 'vida-de-pet',
    duration: '0:40', summary: '', color: '#fff', artwork: 'search', mediaAvaliacao: null, totalAvaliacoes: 0 },
  { id: 'c', title: 'Mais cálculo', creator: '@ana', authorId: 'u-ana', category: 'Tips', communityId: 'poli-usp',
    duration: '0:50', summary: 'Derivadas com exemplos', color: '#fff', artwork: 'search', mediaAvaliacao: null, totalAvaliacoes: 0 },
]
const COMUNIDADES = [{ id: 'poli-usp', name: 'Poli USP' }, { id: 'vida-de-pet', name: 'Vida de Pet' }]

afterEach(cleanup)

const titulos = () => screen.queryAllByRole('heading', { level: 3 }).map((h) => h.textContent)

describe('SearchView F6', () => {
  it('mostra o resumo, filtra por comunidade e por autor com chip para limpar', async () => {
    const user = userEvent.setup()
    render(<SearchView videos={VIDEOS} lists={[]} onListsChange={() => {}} storageError="" communities={COMUNIDADES} />)

    const cartao = screen.getByRole('heading', { name: 'Cálculo rápido' }).closest('article')
    expect(within(cartao).getByText('Como estudar cálculo sem decorar').className).toBe('search-video-summary')

    await user.selectOptions(screen.getByLabelText('Comunidade'), 'vida-de-pet')
    expect(titulos()).toEqual(['Gato dorminhoco'])
    await user.selectOptions(screen.getByLabelText('Comunidade'), '')

    const de = screen.getByRole('heading', { name: 'Cálculo rápido' }).closest('article')  // o cartão foi remontado
    await user.click(within(de).getByRole('button', { name: 'Ver vídeos de @ana' }))
    expect(screen.getByText('Vídeos de @ana')).toBeTruthy()
    expect(titulos()).toEqual(['Cálculo rápido', 'Mais cálculo'])

    await user.click(screen.getByRole('button', { name: 'Remover o filtro de @ana' }))
    expect(titulos()).toHaveLength(3)
  })
})
