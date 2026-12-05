//os cards de histórico e os cards de comunidade.
//
// Escolha de alvo: ha dois lugares (o card da Tela_History e
// o card do histórico recente da Tela_Home) e a Property 31 fala do card de
// comunidade da Tela_Home. `History` é importável direto; `CommunityTile` e o
// card de histórico recente vivem dentro de `App.jsx` e não são exportados,
// então os dois são exercitados montando `App` inteiro, com o estado chegando
// pelo `localStorage` — que é a única entrada que esses componentes têm. Testar
// o cabeçalho de `CommunityDetail` seria mais barato, mas o Requisito 1.5 é
// sobre o card da Home, e é ele que precisa de cobertura.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import fc from 'fast-check'
import App from '../app/App'
import History from '../5-historico/telas/History'
import { finds } from '../3-videos/modelo/finds'
import { communities } from '../2-comunidades/modelo/communities'
import { countByCommunity } from '../3-videos/modelo/findsIndex'
import { formatTime, recentlyWatched } from '../5-historico/modelo/usage'
import { installLocalStorageStub } from './helpers/localStorageStub'
import { mockarFetchPerfil, perfilPadrao, semearSessao } from './helpers/sessaoValida'

const RUNS = 25
const PROPERTY_TIMEOUT_MS = 120_000

// Hora local em 24h
const clockPattern = /^([01][0-9]|2[0-3]):[0-5][0-9]$/

// Histórico também fica na chave do usuário logado.
const historyKey = `choosen.history.v1.${perfilPadrao.id}`
// Adesões ficam na chave do usuário logado (perfilPadrao).
const communitiesKey = `choosen.communities.v1.${perfilPadrao.id}`

let stub = null
let restoreStorage = null

beforeEach(() => {
  const installed = installLocalStorageStub()
  stub = installed.storage
  restoreStorage = installed.restore
  // Confirmação do token salvo pelo `App` (`GET /usuarios/me`).
  mockarFetchPerfil()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  restoreStorage?.()
  stub = null
  restoreStorage = null
})

// --- geradores -----------------------------------------------------------

// Evento_Visualizacao válido para o Servico_Historico: um por find, `seconds`
// inteiro positivo e `watchedAt` dentro dos últimos sete dias.
const eventPlansArbitrary = fc
  .uniqueArray(fc.constantFrom(...finds.map((find) => find.id)), { minLength: 1, maxLength: finds.length })
  .chain((findIds) =>
    fc.tuple(
      ...findIds.map((findId) =>
        fc.record({
          findId: fc.constant(findId),
          minutesAgo: fc.integer({ min: 0, max: 7 * 24 * 60 - 1 }),
          seconds: fc.integer({ min: 1, max: 90 }),
        }),
      ),
    ),
  )

function buildEvents(plans, now) {
  return plans.map((plan) => ({
    findId: plan.findId,
    watchedAt: now - plan.minutesAgo * 60_000,
    seconds: plan.seconds,
  }))
}

const findsById = new Map(finds.map((find) => [find.id, find]))

// App exibe uma tela de carregamento por 1,5s antes do conteúdo.
// Começa com sessão salva (token válido, confirmado pelo `GET /usuarios/me`
// simulado) para pular a tela de login (testada no Selenium). A confirmação é
// assíncrona, por isso o relógio avança dentro de um `act` assíncrono.
async function renderApp() {
  semearSessao(stub)
  vi.useFakeTimers()
  try {
    const utils = render(<App />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    return utils
  } finally {
    vi.useRealTimers()
  }
}

describe('Cards de histórico', () => {
  //Card de histórico expõe título, autor e hora em `HH:MM`**
 
  it('expõe título, autor e hora em HH:MM em cada card da Tela_History', () => {
    fc.assert(
      fc.property(eventPlansArbitrary, (plans) => {
        cleanup()

        const now = Date.now()
        const events = buildEvents(plans, now)
        const { container } = render(<History events={events} />)

        const cards = [...container.querySelectorAll('.history-card')]
        expect(cards).toHaveLength(events.length)

        for (const event of events) {
          const find = findsById.get(event.findId)
          const card = cards.find((item) => item.textContent.includes(find.title))

          expect(card).toBeDefined()
          expect(card.querySelector('h3').textContent).toBe(find.title)
          expect(card.textContent).toContain(find.author)

          const clock = card.querySelector('.history-card-meta span').textContent
          expect(clock).toBe(formatTime(event.watchedAt))
          expect(clock).toMatch(clockPattern)
        }
      }),
      { numRuns: RUNS },
    )
  }, PROPERTY_TIMEOUT_MS)

  it('abre o vídeo de novo ao clicar no card da Tela_History', () => {
    const find = finds[0]
    const onOpenFind = vi.fn()
    const { getByRole } = render(
      <History events={[{ findId: find.id, watchedAt: Date.now(), seconds: 10 }]} onOpenFind={onOpenFind} />,
    )

    fireEvent.click(getByRole('button', { name: `Assistir ${find.title} novamente` }))

    expect(onOpenFind).toHaveBeenCalledTimes(1)
    expect(onOpenFind).toHaveBeenCalledWith(find.communityId, find.id)
  })

  it('o menu "•••" do card continua abrindo sem abrir o vídeo', () => {
    const find = finds[0]
    const onOpenFind = vi.fn()
    const { getByRole } = render(
      <History events={[{ findId: find.id, watchedAt: Date.now(), seconds: 10 }]} onOpenFind={onOpenFind} />,
    )

    fireEvent.click(getByRole('button', { name: `Mais opções de ${find.title}` }))

    expect(getByRole('menu')).toBeDefined()
    expect(onOpenFind).not.toHaveBeenCalled()
  })

  // ** Card de histórico expõe título, autor e hora em `HH:MM`**

  it('expõe título, autor e hora em HH:MM em cada card do histórico recente da Tela_Home', async () => {
    await fc.assert(
      fc.asyncProperty(eventPlansArbitrary, async (plans) => {
        cleanup()
        stub.reset()

        const now = Date.now()
        const events = buildEvents(plans, now)
        stub.seed({ [historyKey]: JSON.stringify(events) })

        const { container } = await renderApp()

        //a seção mostra os quatro mais recentes.
        const expected = recentlyWatched(events, 4)
        const cards = [...container.querySelectorAll('.home-recent-card')]
        expect(cards).toHaveLength(expected.length)

        cards.forEach((card, index) => {
          const event = expected[index]
          const find = findsById.get(event.findId)

          expect(card.querySelector('strong').textContent).toBe(find.title)
          expect(card.textContent).toContain(`@${find.author}`)

          const clock = card.querySelector('.home-recent-time').textContent
          expect(clock).toBe(formatTime(event.watchedAt))
          expect(clock).toMatch(clockPattern)
        })
      }),
      { numRuns: RUNS },
    )
  }, PROPERTY_TIMEOUT_MS)
})

// Adesões válidas para o Servico_Comunidades: subconjunto do catálogo, cada uma
// com um instante de entrada próprio.
const membershipsArbitrary = fc
  .subarray(communities.map((community) => community.id))
  .chain((ids) =>
    fc.tuple(
      ...ids.map((id) =>
        fc.record({ id: fc.constant(id), joinedAt: fc.integer({ min: 1, max: 10_000 }) }),
      ),
    ),
  )

describe('Card de comunidade da Home', () => {
  // **Card de comunidade expõe nome, ícone, descrição, membros e
  // contagem de finds**

  it('expõe nome, ícone, descrição, membros e a contagem de finds de cada comunidade do catálogo', async () => {
    await fc.assert(
      fc.asyncProperty(membershipsArbitrary, async (memberships) => {
        cleanup()
        stub.reset()
        stub.seed({ [communitiesKey]: JSON.stringify(memberships) })

        const { container } = await renderApp()

        // Aderidas e sugeridas particionam o catálogo: um card por comunidade.
        const tiles = [...container.querySelectorAll('.community-tile')]
        expect(tiles).toHaveLength(communities.length)

        for (const community of communities) {
          const tile = container.querySelector(`[aria-label="Abrir ${community.name}"]`)
          expect(tile).not.toBeNull()

          expect(tile.querySelector('strong').textContent).toBe(community.name)
          expect(tile.querySelector('.community-tile-icon').textContent).toBe(community.icon)
          expect(tile.querySelector('.community-tile-description').textContent).toBe(
            community.description,
          )

          const meta = tile.querySelector('.community-tile-meta').textContent
          expect(meta).toContain(`${community.memberCount.toLocaleString('pt-BR')} membros`)

          // A contagem exibida é a dos finds cujo communityId é esta comunidade.
          const findCount = finds.filter((find) => find.communityId === community.id).length
          expect(countByCommunity(community.id)).toBe(findCount)
          expect(meta).toContain(`${findCount} ${findCount === 1 ? 'vídeo' : 'vídeos'}`)
        }
      }),
      { numRuns: RUNS },
    )
  }, PROPERTY_TIMEOUT_MS)
})
