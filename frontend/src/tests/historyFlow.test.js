// permanência atribuída, exibição do
// histórico, histórico recente da Home e roteamento do item recente.
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { attributedSeconds, MAX_ATTRIBUTED_SECONDS, MIN_DWELL_MS } from '../3-videos/telas/Finds'
import { groupHistory, recentlyWatched } from '../5-historico/modelo/usage'
import { hydrate } from '../3-videos/modelo/findsIndex'
import { buildUrl, parseUrl } from '../app/navigation'
import { finds } from '../3-videos/modelo/finds'

const RUNS = 100

const dwellArbitrary = fc.oneof(
  fc.integer({ min: -10_000, max: 400_000 }),
  // Concentra amostras na vizinhança do limiar de 3 segundos.
  fc.integer({ min: MIN_DWELL_MS - 50, max: MIN_DWELL_MS + 50 }),
  fc.double({ min: -1e6, max: 1e9, noNaN: true }),
  fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0),
)

const NOW = Date.UTC(2026, 2, 15, 12, 0, 0)

const eventsArbitrary = fc.array(
  fc.record({
    findId: fc.constantFrom(...finds.map((find) => find.id)),
    // Até dez dias antes de `now`, para cobrir Today, Yesterday e datas longas.
    watchedAt: fc.integer({ min: NOW - 10 * 86_400_000, max: NOW }),
    seconds: fc.integer({ min: 1, max: 90 }),
  }),
  { maxLength: 25 },
)

function sortedKey(events) {
  return [...events]
    .map((event) => `${event.findId}@${event.watchedAt}:${event.seconds}`)
    .sort()
}

function isDescending(events) {
  return events.every((event, index) => index === 0 || events[index - 1].watchedAt >= event.watchedAt)
}

describe('permanência atribuída', () => {
  // Registro só ocorre a partir de 3 segundos de permanência**
  //
  it('devolve valor positivo se e somente se a permanência é finita e >= 3000ms', () => {
    fc.assert(
      fc.property(dwellArbitrary, (dwellMs) => {
        const seconds = attributedSeconds(dwellMs)
        const shouldCount = Number.isFinite(dwellMs) && dwellMs >= MIN_DWELL_MS

        expect(seconds > 0).toBe(shouldCount)

        if (shouldCount) {
          expect(seconds).toBe(Math.min(Math.round(dwellMs / 1000), MAX_ATTRIBUTED_SECONDS))
          expect(seconds).toBeLessThanOrEqual(MAX_ATTRIBUTED_SECONDS)
        } else {
          expect(seconds).toBe(0)
        }
      }),
      { numRuns: RUNS },
    )
  })
  it('o teto é a duração do vídeo quando válida; senão, 90 s', () => {
    const duracaoArb = fc.oneof(fc.integer({ min: 1, max: 600 }), fc.constantFrom(undefined, null, NaN, 0, -5))
    fc.assert(
      fc.property(dwellArbitrary, duracaoArb, (dwellMs, duracao) => {
        const seconds = attributedSeconds(dwellMs, duracao)
        const teto = Number.isFinite(duracao) && duracao > 0 ? duracao : MAX_ATTRIBUTED_SECONDS
        expect(seconds).toBeGreaterThanOrEqual(0)
        expect(seconds).toBeLessThanOrEqual(teto)
        if (Number.isFinite(dwellMs) && dwellMs >= MIN_DWELL_MS) {
          expect(seconds).toBe(Math.min(Math.round(dwellMs / 1000), teto))
        } else {
          expect(seconds).toBe(0)
        }
      }),
      { numRuns: RUNS },
    )
  })

  it('um vídeo de 300 s com 300 s de foco registra 300 (chega a "assistido")', () => {
    expect(attributedSeconds(300_000, 300)).toBe(300)
    expect(attributedSeconds(300_000)).toBe(MAX_ATTRIBUTED_SECONDS)
  })
})

describe('exibição do histórico', () => {
  // Histórico é exibido em ordem decrescente de instante**
  //
  // **Validates: Requirements 6.7**
  it('é uma permutação do conjunto, decrescente em watchedAt', () => {
    fc.assert(
      fc.property(eventsArbitrary, (events) => {
        const groups = groupHistory(events, NOW)
        const shown = groups.flatMap((group) => group.items)

        expect(sortedKey(shown)).toEqual(sortedKey(events))
        expect(isDescending(shown)).toBe(true)
        // Cada rótulo de dia aparece em exatamente um grupo.
        expect(new Set(groups.map((group) => group.label)).size).toBe(groups.length)
      }),
      { numRuns: RUNS },
    )
  })
})

describe('histórico recente da Home', () => {
  // Histórico recente mostra os quatro finds mais recentes, sem repetir find**

  it('mostra min(finds distintos, 4) itens, sem repetir find, e nenhum find de fora é mais recente', () => {
    fc.assert(
      fc.property(eventsArbitrary, (events) => {
        const recent = recentlyWatched(events, 4)
        const distinct = new Set(events.map((event) => event.findId))

        expect(recent.length).toBe(Math.min(distinct.size, 4))
        expect(isDescending(recent)).toBe(true)
        expect(new Set(recent.map((event) => event.findId)).size).toBe(recent.length)

        const remaining = sortedKey(events)
        for (const key of sortedKey(recent)) {
          const at = remaining.indexOf(key)
          expect(at).toBeGreaterThanOrEqual(0)
          remaining.splice(at, 1)
        }

        // Cada item é a entrada mais recente do seu find.
        for (const item of recent) {
          const own = events.filter((event) => event.findId === item.findId)
          expect(item.watchedAt).toBe(Math.max(...own.map((event) => event.watchedAt)))
        }

        // Nenhum find que ficou de fora foi visto depois do item mais antigo mostrado.
        const shown = new Set(recent.map((event) => event.findId))
        const outside = events.filter((event) => !shown.has(event.findId))
        if (recent.length > 0 && outside.length > 0) {
          const oldestShown = recent[recent.length - 1].watchedAt
          expect(Math.max(...outside.map((event) => event.watchedAt))).toBeLessThanOrEqual(oldestShown)
        }
      }),
      { numRuns: RUNS },
    )
  })

  it('não repete o find visto em dois dias', () => {
    const events = [
      { findId: finds[0].id, watchedAt: NOW - 86_400_000, seconds: 600 },
      { findId: finds[1].id, watchedAt: NOW - 3_600_000, seconds: 30 },
      { findId: finds[0].id, watchedAt: NOW, seconds: 60 },
    ]
    expect(recentlyWatched(events, 4)).toEqual([events[2], events[1]])
  })

  // **Item do histórico recente roteia para a comunidade e o find certos**

  it('roteia para a comunidade e o find do item acionado', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...finds.map((find) => find.id)),
        fc.integer({ min: NOW - 86_400_000, max: NOW }),
        (findId, watchedAt) => {
          const [item] = hydrate([{ findId, watchedAt, seconds: 10 }])
          expect(item.find.id).toBe(findId)

          // O item da Home aciona openFinds(find.communityId, find.id).
          const url = buildUrl({
            screen: 'finds',
            communityId: item.find.communityId,
            findId: item.find.id,
          })
          const nav = parseUrl(url.slice(url.indexOf('?')))

          expect(nav).toEqual({
            screen: 'finds',
            communityId: item.find.communityId,
            findId: item.find.id,
            sanitized: false,
          })
        },
      ),
      { numRuns: RUNS },
    )
  })
})
