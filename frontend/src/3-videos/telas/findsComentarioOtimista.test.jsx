// Comentário otimista do Finds com a API ligada: entra na hora como "Enviando…",
// o servidor confirma a contagem e, em erro, o pendente sai e o texto volta ao campo.
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Finds from './Finds'
import { finds } from '../modelo/finds'
import { comentarVideo } from '../servico'

vi.mock('../servico', async (importOriginal) => ({
  ...(await importOriginal()),
  comentariosNaApi: true,
  comentarVideo: vi.fn(),
  listarComentarios: vi.fn(async () => []),
}))

afterEach(cleanup)

function adiado() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

it('publica na hora, confirma com o servidor e desfaz o que falhou', async () => {
  const find = finds[0]
  const primeiro = adiado()
  const segundo = adiado()
  comentarVideo.mockReturnValueOnce(primeiro.promise).mockReturnValueOnce(segundo.promise)
  const user = userEvent.setup()
  const { container } = render(<Finds communityId={find.communityId} niches={[find.nicheId]} />)
  const post = within(container.querySelector(`[data-find-id="${find.id}"]`))
  const campo = () => post.getByLabelText('Comentário')
  const itens = () => [...post.getByTestId('lista-comentarios').querySelectorAll('li')]

  await user.click(post.getByTestId('abrir-comentarios'))
  await user.type(campo(), 'Oi')
  await user.click(post.getByTestId('acao-principal'))

  // Na hora: no topo, marcado como pendente, e o campo já limpo.
  expect(itens().map((li) => li.textContent)).toEqual(['você OiEnviando…'])
  expect(campo().value).toBe('')

  // Um segundo comentário pode sair enquanto o primeiro está pendente.
  await user.type(campo(), 'Dois')
  await user.click(post.getByTestId('acao-principal'))
  expect(itens()).toHaveLength(2)
  expect(comentarVideo.mock.calls).toEqual([[find.id, 'Oi'], [find.id, 'Dois']])

  // Resposta do 1º: a marca some e a contagem vem do servidor.
  primeiro.resolve({ id: find.id, likes: find.likes, commentCount: 42, minhaCurtida: false })
  await waitFor(() => expect(post.getByTestId('abrir-comentarios').textContent).toBe('42'))
  expect(itens().map((li) => li.textContent)).toEqual(['você DoisEnviando…', 'você OiCompartilhar no WhatsApp'])
  expect(post.getByRole('status').textContent).toBe('Comentário publicado.')

  // Só o confirmado vai para o WhatsApp: texto, autor, vídeo e o link do vídeo.
  const whatsapp = post.getAllByRole('link', { name: 'Compartilhar no WhatsApp o comentário de você' })
  expect(whatsapp).toHaveLength(1)
  const texto = decodeURIComponent(whatsapp[0].getAttribute('href').replace('https://wa.me/?text=', ''))
  expect(texto).toBe(`"Oi" — @você sobre "${find.title || find.caption}" ${window.location.origin}/?tela=finds&comunidade=${find.communityId}&find=${find.id}`)

  // Erro do 2º: sai da lista, o texto volta ao campo e o erro aparece.
  segundo.reject(new Error('Sem conexão.'))
  await waitFor(() => expect(post.getByRole('alert').textContent).toBe('Sem conexão.'))
  expect(itens().map((li) => li.textContent)).toEqual(['você OiCompartilhar no WhatsApp'])
  expect(campo().value).toBe('Dois')
  expect(post.getByTestId('abrir-comentarios').textContent).toBe('42')
})
