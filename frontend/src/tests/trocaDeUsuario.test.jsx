// Trocar de usuário sem recarregar a página: a nota de A não pode aparecer para B.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from '../app/App'
import { aplicarAvaliacao, findsById } from '../3-videos/modelo/findsIndex'
import { installLocalStorageStub } from './helpers/localStorageStub'
import { perfilPadrao, semearSessao } from './helpers/sessaoValida'

const ESPERA = { timeout: 4000 }
const perfilB = { ...perfilPadrao, id: 2, name: 'Bia Lima', username: 'bia', email: 'bia@exemplo.com' }
const json = (status, corpo) => new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } })

let restoreStorage = () => {}
let fetchMock = null

beforeEach(() => {
  vi.stubEnv('VITE_API_URL', '')
  let storage
  ;({ storage, restore: restoreStorage } = installLocalStorageStub())
  semearSessao(storage)
  const original = findsById.get('sports-1')
  const videoDaApi = { ...original, image: null, avatar: null, mediaAvaliacao: 5, totalAvaliacoes: 1 }
  const rotas = {
    'GET /api/v1/usuarios/me': () => json(200, perfilPadrao),
    'POST /api/v1/auth/logout': () => new Response(null, { status: 204 }),
    'POST /api/v1/auth/login': () => json(200, { token: 'token-b', expiresAt: '2999-01-01T00:00:00Z', user: perfilB }),
    'GET /api/v1/videos': (init) => json(200, [{
      ...videoDaApi,
      ...(init.headers?.Authorization === 'Bearer token-de-teste'
        ? { minhaAvaliacao: 5, meuComentario: 'só do A' }
        : { minhaAvaliacao: null, meuComentario: null }),
    }]),
    'GET /api/v1/comunidades': () => json(503, {}),
  }
  fetchMock = vi.fn(async (url, init = {}) => {
    const rota = rotas[`${(init.method ?? 'GET').toUpperCase()} ${new URL(url).pathname}`]
    if (!rota) throw new TypeError('Failed to fetch')
    return rota(init)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  restoreStorage()
})

it('sair e entrar com outro usuário não mostra a nota do anterior', { timeout: 15_000 }, async () => {
  // A já avaliou sports-1 com 5 (estado deixado no catálogo pela sessão dele).
  aplicarAvaliacao({ id: 'sports-1', mediaAvaliacao: 5, totalAvaliacoes: 1, minhaAvaliacao: 5, meuComentario: 'só do A' })
  const user = userEvent.setup()
  render(<App />)

  await screen.findByRole('heading', { name: /^Olá, Victor/ }, ESPERA)
  await user.click(screen.getByRole('button', { name: 'Perfil' }))
  await user.click(await screen.findByRole('button', { name: 'Sair' }))
  await screen.findByRole('heading', { name: 'Bem-vindo de volta' }, ESPERA)
  expect(findsById.get('sports-1')).toMatchObject({ minhaAvaliacao: null, meuComentario: null })

  await user.type(document.getElementById('login-email'), 'bia@exemplo.com')
  await user.type(document.getElementById('login-password'), 'senha12345')
  await user.click(screen.getByTestId('login-entrar'))
  await screen.findByRole('heading', { name: /^Olá, Bia/ }, ESPERA)

  const buscas = fetchMock.mock.calls.filter(([url]) => new URL(url).pathname === '/api/v1/videos')
  expect(buscas.at(-1)[1].headers.Authorization).toBe('Bearer token-b')

  act(() => {
    window.history.pushState(null, '', '/?tela=finds&categoria=sports')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  const post = await screen.findByText((_, el) => el?.getAttribute?.('data-find-id') === 'sports-1', {}, ESPERA)
  await waitFor(() => expect(post.querySelectorAll('[role="radio"]')).toHaveLength(5))
  expect(post.querySelectorAll('[role="radio"][aria-checked="true"]')).toHaveLength(0)
  expect(post.querySelector('[data-testid="avaliacao-resumo"]').textContent).toContain('1 avaliação')
  expect(findsById.get('sports-1').meuComentario).toBeNull()
})
