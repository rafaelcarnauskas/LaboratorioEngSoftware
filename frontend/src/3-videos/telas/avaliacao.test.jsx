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

describe('AvaliacaoEstrelas: comentário', () => {
  const campo = () => screen.getByLabelText('Comentário da avaliação')
  const salvar = () => screen.getByRole('button', { name: 'Salvar comentário' })

  it('sem nota o botão fica desabilitado; com nota salva o texto com a mesma nota', async () => {
    const fetchMock = mockarRotas({
      [PUT]: (init) => {
        const { comentario } = JSON.parse(init.body)
        return [200, video({ mediaAvaliacao: 3, totalAvaliacoes: 1, minhaAvaliacao: 3, meuComentario: comentario?.trim() ?? null })]
      },
    })
    const user = userEvent.setup()
    render(<AvaliacaoEstrelas videoId="sports-1" />)
    expect(campo().getAttribute('maxLength')).toBe('500')
    await user.type(campo(), 'x')
    expect(salvar().disabled).toBe(true)

    cleanup()
    render(<AvaliacaoEstrelas videoId="sports-1" media={3} total={1} minha={3} />)
    expect(salvar().disabled).toBe(true) // rascunho igual ao salvo
    await user.type(campo(), '  Muito bom  ')
    await user.click(salvar())

    await waitFor(() => expect(campo().value).toBe('Muito bom'))
    expect(chamadasDe(fetchMock, PUT).at(-1).body).toEqual({ nota: 3, comentario: 'Muito bom' })
    expect(salvar().disabled).toBe(true)
  })

  it('trocar a nota mantém o comentário salvo, não o rascunho', async () => {
    const fetchMock = mockarRotas({
      [PUT]: (init) => [200, video({ mediaAvaliacao: 5, totalAvaliacoes: 1, minhaAvaliacao: 5,
        meuComentario: JSON.parse(init.body).comentario ?? null })],
    })
    const user = userEvent.setup()
    render(<AvaliacaoEstrelas videoId="sports-1" media={3} total={1} minha={3} comentario="salvo" />)
    expect(campo().value).toBe('salvo')
    await user.type(campo(), ' e não confirmado')
    await user.click(screen.getByRole('radio', { name: '5 estrelas' }))

    await waitFor(() => expect(screen.getByRole('radio', { name: '5 estrelas' }).getAttribute('aria-checked')).toBe('true'))
    expect(chamadasDe(fetchMock, PUT).at(-1).body).toEqual({ nota: 5, comentario: 'salvo' })
  })

  it('texto digitado antes da 1ª nota vai junto no primeiro clique na estrela', async () => {
    const fetchMock = mockarRotas({
      [PUT]: (init) => [200, video({ mediaAvaliacao: 4, totalAvaliacoes: 1, minhaAvaliacao: 4,
        meuComentario: JSON.parse(init.body).comentario?.trim() ?? null })],
    })
    const user = userEvent.setup()
    render(<AvaliacaoEstrelas videoId="sports-1" />)
    await user.type(campo(), '  Antes da nota  ')
    await user.click(screen.getByRole('radio', { name: '4 estrelas' }))

    await waitFor(() => expect(campo().value).toBe('Antes da nota'))
    expect(chamadasDe(fetchMock, PUT).at(-1).body).toEqual({ nota: 4, comentario: 'Antes da nota' })
    expect(salvar().disabled).toBe(true)
  })

  it('campo vazio + salvar remove o comentário (PUT só com a nota)', async () => {
    const fetchMock = mockarRotas({
      [PUT]: () => [200, video({ mediaAvaliacao: 4, totalAvaliacoes: 1, minhaAvaliacao: 4, meuComentario: null })],
    })
    const user = userEvent.setup()
    const onAvaliado = vi.fn()
    render(<AvaliacaoEstrelas videoId="sports-1" media={4} total={1} minha={4} comentario="antigo" onAvaliado={onAvaliado} />)
    await user.clear(campo())
    await user.click(salvar())

    await waitFor(() => expect(onAvaliado).toHaveBeenCalled())
    expect(chamadasDe(fetchMock, PUT).at(-1).body).toEqual({ nota: 4 })
    expect(campo().value).toBe('')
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
