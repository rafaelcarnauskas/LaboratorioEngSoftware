// Property 15 do design: contrato puro de `mergeEvent` (Servico_Historico), e o
// hook `useHistory` separado por usuário.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import fc from 'fast-check'
import useHistory, { mergeEvent, MAX_EVENT_SECONDS } from './useHistory'
import { eventKey, minutesForDay, recentlyWatched, toDayKey } from './usage'
import { installLocalStorageStub } from '../../tests/helpers/localStorageStub'

const RUNS = 100
const MAX_EVENTS = 100
const DAY_MS = 24 * 60 * 60 * 1000

// Réplica do validador de leitura de `useHistory` (não exportado pelo módulo):
// a Property 15 exige que tudo que `mergeEvent` produz passe nessa validação.
function isValidEvent(event) {
  return (
    event !== null && typeof event === 'object' &&
    typeof event.findId === 'string' && event.findId.length > 0 &&
    Number.isFinite(event.watchedAt) && event.watchedAt > 0 &&
    Number.isInteger(event.seconds) && event.seconds > 0 && event.seconds <= MAX_EVENT_SECONDS
  )
}

// Instantes espalhados por alguns dias, para ter o mesmo find em dias diferentes.
function viewsArbitrary(poolSize) {
  const findId = fc.integer({ min: 0, max: poolSize - 1 }).map((index) => `find-${index}`)

  return fc.array(
    fc.record({
      findId,
      watchedAt: fc.integer({ min: 1_700_000_000_000, max: 1_700_000_000_000 + 4 * DAY_MS }),
      seconds: fc.integer({ min: 1, max: 90 }),
    }),
    { minLength: 1, maxLength: 160 },
  )
}

function fold(views) {
  return views.reduce((events, view) => mergeEvent(events, view), [])
}

describe('mergeEvent', () => {
  // **Property 15: Histórico mantém uma entrada por find e dia, acumulando o
  // tempo e guardando o instante mais recente**
  //
  // **Validates: Requirements 6.2, 6.12**
  it('mantém uma entrada por find e dia, soma os segundos e guarda o instante mais recente', () => {
    // Pool pequeno: com 4 dias, fica abaixo do teto de 100 e nada é descartado,
    // então os invariantes de acumulação valem sobre a sequência inteira.
    fc.assert(
      fc.property(viewsArbitrary(20), (views) => {
        const events = fold(views)

        const keys = events.map(eventKey)
        expect(new Set(keys).size).toBe(keys.length)
        expect(events.length).toBeLessThanOrEqual(MAX_EVENTS)
        expect(events.every(isValidEvent)).toBe(true)

        expect(new Set(keys)).toEqual(new Set(views.map(eventKey)))

        for (const event of events) {
          const own = views.filter((view) => eventKey(view) === eventKey(event))
          const expectedWatchedAt = Math.max(...own.map((view) => view.watchedAt))
          const expectedSeconds = Math.min(
            own.reduce((total, view) => total + view.seconds, 0),
            MAX_EVENT_SECONDS,
          )

          expect(event.watchedAt).toBe(expectedWatchedAt)
          expect(event.seconds).toBe(expectedSeconds)
        }
      }),
      { numRuns: RUNS },
    )
  })

  it('corta em 100 entradas sem descartar nada mais recente do que o que mantém', () => {
    // Pool acima do teto: aqui o corte age, e o que importa é a regra de
    // descarte (o mais antigo sai) e o tamanho máximo.
    fc.assert(
      fc.property(viewsArbitrary(150), (views) => {
        const events = fold(views)

        expect(events.length).toBeLessThanOrEqual(MAX_EVENTS)
        expect(events.every(isValidEvent)).toBe(true)

        const kept = new Set(events.map(eventKey))
        const droppedTimes = views
          .filter((view) => !kept.has(eventKey(view)))
          .map((view) => view.watchedAt)

        if (droppedTimes.length > 0) {
          const oldestKept = Math.min(...events.map((event) => event.watchedAt))
          expect(Math.max(...droppedTimes)).toBeLessThanOrEqual(oldestKept)
        }
      }),
      { numRuns: RUNS },
    )
  })

  it('soma os segundos de uma revisita no mesmo dia e avança watchedAt', () => {
    const first = mergeEvent([], { findId: 'sports-1', watchedAt: 1000, seconds: 10 })
    const second = mergeEvent(first, { findId: 'sports-1', watchedAt: 5000, seconds: 7 })

    expect(second).toEqual([{ findId: 'sports-1', watchedAt: 5000, seconds: 17 }])
  })

  it('não retrocede watchedAt quando a visualização registrada é mais antiga', () => {
    const events = mergeEvent(
      [{ findId: 'cute-1', watchedAt: 9000, seconds: 12 }],
      { findId: 'cute-1', watchedAt: 4000, seconds: 3 },
    )

    expect(events).toEqual([{ findId: 'cute-1', watchedAt: 9000, seconds: 15 }])
  })

  it('10 min na segunda e 1 min na terça contam cada um no seu dia', () => {
    const monday = new Date(2026, 2, 9, 12, 0).getTime()
    const tuesday = new Date(2026, 2, 10, 12, 0).getTime()
    const events = mergeEvent(
      mergeEvent([], { findId: 'sports-1', watchedAt: monday, seconds: 600 }),
      { findId: 'sports-1', watchedAt: tuesday, seconds: 60 },
    )

    expect(events).toEqual([
      { findId: 'sports-1', watchedAt: tuesday, seconds: 60 },
      { findId: 'sports-1', watchedAt: monday, seconds: 600 },
    ])
    expect(minutesForDay(events, toDayKey(monday))).toBe(10)
    expect(minutesForDay(events, toDayKey(tuesday))).toBe(1)
    // A Home mostra o find uma vez só, pela entrada mais recente.
    expect(recentlyWatched(events)).toEqual([{ findId: 'sports-1', watchedAt: tuesday, seconds: 60 }])
  })
})

describe('useHistory por usuário', () => {
  let stub = null
  let restoreStorage = null

  beforeEach(() => {
    const installed = installLocalStorageStub()
    stub = installed.storage
    restoreStorage = installed.restore
  })

  afterEach(() => {
    restoreStorage?.()
  })

  const anaEvents = [{ findId: 'sports-1', watchedAt: 2000, seconds: 30 }]

  it('lê e grava na chave do usuário e apaga a chave antiga sem sufixo', () => {
    stub.seed({
      'choosen.history.v1': JSON.stringify([{ findId: 'cute-1', watchedAt: 1000, seconds: 5 }]),
      'choosen.history.v1.7': JSON.stringify(anaEvents),
    })

    const { result, unmount } = renderHook(() => useHistory(7))
    expect(result.current.events).toEqual(anaEvents)
    expect(stub.raw('choosen.history.v1')).toBeNull()

    act(() => result.current.recordView('tips-1', 12, 3000))
    expect(JSON.parse(stub.raw('choosen.history.v1.7'))).toEqual([
      { findId: 'tips-1', watchedAt: 3000, seconds: 12 },
      ...anaEvents,
    ])
    unmount()
  })

  it('sem usuário fica vazio e não grava nada', () => {
    stub.seed({ 'choosen.history.v1.7': JSON.stringify(anaEvents) })

    const { result, unmount } = renderHook(() => useHistory(null))
    expect(result.current.events).toEqual([])
    expect(result.current.storageError).toBe('')

    act(() => result.current.recordView('tips-1', 12, 3000))
    expect(result.current.events).toEqual([])
    expect(stub.raw('choosen.history.v1.null')).toBeNull()
    expect(stub.raw('choosen.history.v1.7')).toBe(JSON.stringify(anaEvents))
    unmount()
  })

  it('na troca de usuário não mostra os eventos do anterior', () => {
    const brunoEvents = [{ findId: 'cute-1', watchedAt: 5000, seconds: 40 }]
    stub.seed({
      'choosen.history.v1.7': JSON.stringify(anaEvents),
      'choosen.history.v1.8': JSON.stringify(brunoEvents),
    })

    const { result, rerender, unmount } = renderHook(({ id }) => useHistory(id), { initialProps: { id: 7 } })
    expect(result.current.events).toEqual(anaEvents)

    // Logout: nada do usuário anterior em memória.
    rerender({ id: null })
    expect(result.current.events).toEqual([])

    // Outra conta (id em texto também vale): só o histórico dela.
    rerender({ id: '8' })
    expect(result.current.events).toEqual(brunoEvents)
    act(() => result.current.recordView('tips-1', 10, 6000))
    expect(result.current.events.map((event) => event.findId)).toEqual(['tips-1', 'cute-1'])
    expect(stub.raw('choosen.history.v1.7')).toBe(JSON.stringify(anaEvents))

    // Volta para a primeira conta sem misturar com a segunda.
    rerender({ id: 7 })
    expect(result.current.events).toEqual(anaEvents)
    unmount()
  })

  it('aceita o mesmo find em dias diferentes e recusa duas entradas no mesmo dia', () => {
    const twoDays = [
      { findId: 'sports-1', watchedAt: 2 * DAY_MS + 1000, seconds: 60 },
      { findId: 'sports-1', watchedAt: 1000, seconds: 600 },
    ]
    stub.seed({ 'choosen.history.v1.7': JSON.stringify(twoDays) })
    const ok = renderHook(() => useHistory(7))
    expect(ok.result.current.events).toEqual(twoDays)
    expect(ok.result.current.storageError).toBe('')
    ok.unmount()

    stub.seed({
      'choosen.history.v1.7': JSON.stringify([
        { findId: 'sports-1', watchedAt: 2000, seconds: 60 },
        { findId: 'sports-1', watchedAt: 1000, seconds: 600 },
      ]),
    })
    const bad = renderHook(() => useHistory(7))
    expect(bad.result.current.events).toEqual([])
    expect(bad.result.current.storageError).not.toBe('')
    bad.unmount()
  })
})
