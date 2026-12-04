// F1: estrelas do Finds e "Minhas avaliações", com o fetch simulado por rota.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AvaliacaoEstrelas from './AvaliacaoEstrelas'
import MinhasAvaliacoes from './MinhasAvaliacoes'
import { installLocalStorageStub } from '../../tests/helpers/localStorageStub'
import { semearSessao } from '../../tests/helpers/sessaoValida'
import { chamadasDe, mockarRotas } from '../../tests/helpers/fetchRotas'

const PUT = 'PUT /api/v1/videos/sports-1/avaliacao'
const DELETE = 'DELETE /api/v1/videos/sports-1/avaliacao'
const video = (campos) => ({ id: 'sports-1', title: 'Gol', ...campos })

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

describe('AvaliacaoEstrelas', () => {
  it('sem avaliações, clicar na 4ª estrela envia PUT {nota: 4} autenticado e mostra a nova média', async () => {
    const fetchMock = mockarRotas({
      [PUT]: () => [200, video({ mediaAvaliacao: 4.5, totalAvaliacoes: 2, minhaAvaliacao: 4 })],
    })
    const user = userEvent.setup()
    render(<AvaliacaoEstrelas videoId="sports-1" />)

    expect(screen.getByTestId('avaliacao-resumo').textContent).toBe('Sem avaliações')
    await user.click(screen.getByRole('radio', { name: '4 estrelas' }))

    await waitFor(() => expect(screen.getByTestId('avaliacao-resumo').textContent).toBe('4,5 · 2 avaliações'))
    const [chamada] = chamadasDe(fetchMock, PUT)
    expect(chamada.body).toEqual({ nota: 4 })
    expect(chamada.headers.Authorization).toBe('Bearer token-de-teste')
    expect(screen.getByRole('radio', { name: '4 estrelas' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('radio', { name: '5 estrelas' }).getAttribute('aria-checked')).toBe('false')
  })

  it('pelo teclado: Tab entra no grupo, setas movem e Enter avalia', async () => {
    const fetchMock = mockarRotas({
      [PUT]: () => [200, video({ mediaAvaliacao: 3, totalAvaliacoes: 1, minhaAvaliacao: 3 })],
    })
    const user = userEvent.setup()
    render(<AvaliacaoEstrelas videoId="sports-1" />)

    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: '1 estrela' }))
    await user.keyboard('{ArrowRight}{ArrowRight}{Enter}')

    await waitFor(() => expect(chamadasDe(fetchMock, PUT)).toHaveLength(1))
    expect(chamadasDe(fetchMock, PUT)[0].body).toEqual({ nota: 3 })
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: '3 estrelas' }))
  })

  it('remover avaliação envia DELETE e volta ao resumo do back', async () => {
    const fetchMock = mockarRotas({
      [DELETE]: () => [200, video({ mediaAvaliacao: null, totalAvaliacoes: 0, minhaAvaliacao: null })],
    })
    const user = userEvent.setup()
    render(<AvaliacaoEstrelas videoId="sports-1" media={5} total={1} minha={5} />)

    expect(screen.getByTestId('avaliacao-resumo').textContent).toBe('5,0 · 1 avaliação')
    await user.click(screen.getByRole('button', { name: 'Remover avaliação' }))

    await waitFor(() => expect(screen.getByTestId('avaliacao-resumo').textContent).toBe('Sem avaliações'))
    expect(chamadasDe(fetchMock, DELETE)).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Remover avaliação' })).toBeNull()
  })

  it('falha do back mantém a nota anterior e mostra o erro', async () => {
    mockarRotas({ [PUT]: () => [500, { detail: 'erro' }] })
    const user = userEvent.setup()
    render(<AvaliacaoEstrelas videoId="sports-1" media={2} total={1} minha={2} />)
    const regiao = screen.getByTestId('avaliacao-erro')
    expect([regiao.getAttribute('aria-live'), regiao.textContent]).toEqual(['polite', ''])

    await user.click(screen.getByRole('radio', { name: '5 estrelas' }))

    expect(await screen.findByText('Não foi possível salvar sua avaliação.')).toBe(regiao)
    expect(screen.getByRole('radio', { name: '2 estrelas' }).getAttribute('aria-checked')).toBe('true')
  })
})

describe('AvaliacaoEstrelas: otimista', () => {
  const adiado = () => {
    let resolve
    const promise = new Promise((res) => { resolve = res })
    return { promise, resolve }
  }
  const marcadas = () => screen.getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true')
    .map((r) => r.getAttribute('aria-label'))

  it('a estrela acende na hora com a média recalculada e volta atrás em erro', async () => {
    const resposta = adiado()
    mockarRotas({ [PUT]: () => resposta.promise })
    const user = userEvent.setup()
    render(<AvaliacaoEstrelas videoId="sports-1" media={2} total={1} />)

    await user.click(screen.getByRole('radio', { name: '4 estrelas' }))
    expect(marcadas()).toEqual(['4 estrelas'])
    expect(screen.getByTestId('avaliacao-resumo').textContent).toBe('3,0 · 2 avaliações')

    resposta.resolve([500, { detail: 'erro' }])
    expect(await screen.findByText('Não foi possível salvar sua avaliação.')).toBeTruthy()
    expect(marcadas()).toEqual([])
    expect(screen.getByTestId('avaliacao-resumo').textContent).toBe('2,0 · 1 avaliação')
  })

  it('"Remover avaliação" some na hora e volta em erro', async () => {
    const resposta = adiado()
    mockarRotas({ [DELETE]: () => resposta.promise })
    const user = userEvent.setup()
    render(<AvaliacaoEstrelas videoId="sports-1" media={5} total={1} minha={5} />)

    await user.click(screen.getByRole('button', { name: 'Remover avaliação' }))
    expect(marcadas()).toEqual([])
    expect(screen.getByTestId('avaliacao-resumo').textContent).toBe('Sem avaliações')

    resposta.resolve([500, {}])
    expect(await screen.findByText('Não foi possível salvar sua avaliação.')).toBeTruthy()
    expect(marcadas()).toEqual(['5 estrelas'])
    expect(screen.getByTestId('avaliacao-resumo').textContent).toBe('5,0 · 1 avaliação')
  })

  it('clique durante o envio: a última escolha vence e a resposta antiga não a sobrescreve', async () => {
    const respostas = [adiado(), adiado()]
    const fetchMock = mockarRotas({ [PUT]: () => respostas[chamadasDe(fetchMock, PUT).length - 1].promise })
    const user = userEvent.setup()
    render(<AvaliacaoEstrelas videoId="sports-1" />)

    await user.click(screen.getByRole('radio', { name: '3 estrelas' }))
    await user.click(screen.getByRole('radio', { name: '5 estrelas' }))
    expect(marcadas()).toEqual(['5 estrelas'])
    // Um envio por vez: o 5 espera o 3 terminar.
    expect(chamadasDe(fetchMock, PUT)).toHaveLength(1)

    respostas[0].resolve([200, video({ mediaAvaliacao: 3, totalAvaliacoes: 1, minhaAvaliacao: 3 })])
    await waitFor(() => expect(chamadasDe(fetchMock, PUT)).toHaveLength(2))
    expect(chamadasDe(fetchMock, PUT).map((c) => c.body.nota)).toEqual([3, 5])
    expect(marcadas()).toEqual(['5 estrelas'])

    respostas[1].resolve([200, video({ mediaAvaliacao: 5, totalAvaliacoes: 1, minhaAvaliacao: 5 })])
    await waitFor(() => expect(screen.getByRole('radiogroup').getAttribute('aria-busy')).toBe('false'))
    expect(marcadas()).toEqual(['5 estrelas'])
    expect(screen.getByTestId('avaliacao-resumo').textContent).toBe('5,0 · 1 avaliação')
  })
})

describe('MinhasAvaliacoes', () => {
  const ROTA = 'GET /api/v1/videos/avaliacoes/minhas'

  it('lista o histórico de avaliações com nota e comentário', async () => {
    mockarRotas({
      [ROTA]: () => [200, [
        { videoId: 'sports-1', titulo: 'Gol de placa', nota: 5, comentario: 'Demais', avaliadoEm: '2026-11-20T10:00:00Z' },
        { videoId: 'tips-1', titulo: 'Atalhos', nota: 2, comentario: null, avaliadoEm: '2026-11-21T10:00:00Z' },
      ]],
    })
    render(<MinhasAvaliacoes onBack={() => {}} />)

    expect(screen.getByRole('status').textContent).toContain('Carregando')
    expect(await screen.findByText('Gol de placa')).toBeTruthy()
    expect(screen.getByText('Demais')).toBeTruthy()
    expect(screen.getByLabelText('Nota 5 de 5').textContent).toBe('★★★★★')
    expect(screen.getByLabelText('Nota 2 de 5').textContent).toBe('★★☆☆☆')
  })

  it('mostra estado vazio e erro', async () => {
    mockarRotas({ [ROTA]: () => [200, []] })
    render(<MinhasAvaliacoes onBack={() => {}} />)
    expect(await screen.findByText('Você ainda não avaliou nenhum vídeo.')).toBeTruthy()
    cleanup()

    mockarRotas({ [ROTA]: () => [500, {}] })
    render(<MinhasAvaliacoes onBack={() => {}} />)
    expect((await screen.findByRole('alert')).textContent).toBe('Não foi possível carregar suas avaliações.')
  })
})

describe('AvaliacaoEstrelas: sem campo de texto', () => {
  it('sobre o vídeo só há as estrelas (o texto vai no painel de comentários)', () => {
    render(<AvaliacaoEstrelas videoId="sports-1" media={3} total={1} minha={3} comentario="salvo" />)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Salvar comentário' })).toBeNull()
  })

  it('trocar a nota mantém o comentário de avaliação já salvo', async () => {
    const fetchMock = mockarRotas({
      [PUT]: (init) => [200, video({ mediaAvaliacao: 5, totalAvaliacoes: 1, minhaAvaliacao: 5,
        meuComentario: JSON.parse(init.body).comentario ?? null })],
    })
    const user = userEvent.setup()
    render(<AvaliacaoEstrelas videoId="sports-1" media={3} total={1} minha={3} comentario="salvo" />)
    await user.click(screen.getByRole('radio', { name: '5 estrelas' }))

    await waitFor(() => expect(screen.getByRole('radio', { name: '5 estrelas' }).getAttribute('aria-checked')).toBe('true'))
    expect(chamadasDe(fetchMock, PUT).at(-1).body).toEqual({ nota: 5, comentario: 'salvo' })
  })
})

describe('Compartilhar no WhatsApp', () => {
  const textoDo = (link) => {
    const url = new URL(link.getAttribute('href'))
    expect(`${url.origin}${url.pathname}`).toBe('https://wa.me/')
    expect([link.getAttribute('target'), link.getAttribute('rel')]).toEqual(['_blank', 'noopener noreferrer'])
    return url.searchParams.get('text')
  }

  it('depois de avaliar, o link leva título, nota, comentário e o link do find', async () => {
    mockarRotas({ [PUT]: () => [200, video({ mediaAvaliacao: 4, totalAvaliacoes: 1, minhaAvaliacao: 4, meuComentario: 'jogaço' })] })
    const user = userEvent.setup()
    render(<AvaliacaoEstrelas videoId="sports-1" titulo="Gol" urlCompartilhar="http://localhost/?tela=finds&find=sports-1" />)
    expect(screen.queryByRole('link', { name: 'Compartilhar no WhatsApp' })).toBeNull()

    await user.click(screen.getByRole('radio', { name: '4 estrelas' }))
    const link = await screen.findByRole('link', { name: 'Compartilhar no WhatsApp' })
    expect(textoDo(link)).toBe('Gol — 4★: jogaço http://localhost/?tela=finds&find=sports-1')
  })

  it('em Minhas avaliações usa o find do catálogo; sem comentário não põe ": "', async () => {
    const { findShareUrl } = await import('../orquestrador')
    const { findsById } = await import('../modelo/findsIndex')
    mockarRotas({
      'GET /api/v1/videos/avaliacoes/minhas': () => [200, [
        { videoId: 'sports-1', titulo: 'Final', nota: 5, comentario: 'top', avaliadoEm: '2026-11-27T10:00:00Z' },
        { videoId: 'fora-do-catalogo', titulo: 'Outro', nota: 3, comentario: null, avaliadoEm: '2026-11-26T10:00:00Z' },
      ]],
    })
    render(<MinhasAvaliacoes onBack={() => {}} />)

    const final = await screen.findByRole('link', { name: 'Compartilhar no WhatsApp: Final' })
    expect(textoDo(final)).toBe(`Final — 5★: top ${findShareUrl(findsById.get('sports-1'))}`)
    expect(textoDo(screen.getByRole('link', { name: 'Compartilhar no WhatsApp: Outro' }))).toBe('Outro — 3★')
  })
})
