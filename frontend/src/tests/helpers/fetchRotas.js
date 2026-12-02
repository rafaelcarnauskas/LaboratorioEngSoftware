// `fetch` simulado por rota: { 'GET /api/v1/videos': (init, url) => [status, corpo] | Response }.
// Rota ausente responde 404. Chame `vi.unstubAllGlobals()` no `afterEach`.
import { vi } from 'vitest'

export function respostaJson(status, corpo) {
  return new Response(corpo === null ? null : JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export function mockarRotas(rotas) {
  const mock = vi.fn(async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url)
    const chave = `${(init.method ?? 'GET').toUpperCase()} ${url.pathname}`
    const rota = rotas[chave]
    if (!rota) return respostaJson(404, { detail: `sem rota ${chave}` })
    const resultado = await rota(init, url)
    return resultado instanceof Response ? resultado : respostaJson(...resultado)
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

// Chamadas feitas para `METODO /caminho`, com o corpo JSON já lido.
export function chamadasDe(mock, chave) {
  return mock.mock.calls
    .filter(([input, init = {}]) => `${(init.method ?? 'GET').toUpperCase()} ${new URL(input).pathname}` === chave)
    .map(([input, init = {}]) => ({
      url: new URL(input),
      headers: init.headers ?? {},
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
    }))
}
