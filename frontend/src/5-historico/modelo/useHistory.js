import { useEffect, useState } from 'react'
import { apiAtiva, carregarVisualizacoes, erroApi, limparHistorico, registrarOuEnfileirar } from '../servico'
import { eventKey } from './usage'

// Uma chave por usuário: `choosen.history.v1.<usuarioId>`. A chave sem sufixo é a
// antiga, compartilhada entre contas; não dá para saber de quem era, então é apagada.
const legacyKey = 'choosen.history.v1'
const storageKeyFor = (owner) => `${legacyKey}.${owner}`
const maxEvents = 100

// Teto de sanidade do total acumulado por find num dia: 24 horas em segundos.
// Não é limite de produto, é filtro de payload corrompido — nenhuma sequência
// plausível de visualizações de 90s chega perto disso.
export const MAX_EVENT_SECONDS = 86400

function isValidEvent(event) {
  return (
    event !== null && typeof event === 'object' &&
    typeof event.findId === 'string' && event.findId.length > 0 &&
    Number.isFinite(event.watchedAt) && event.watchedAt > 0 &&
    Number.isInteger(event.seconds) && event.seconds > 0 && event.seconds <= MAX_EVENT_SECONDS
  )
}

// Id do usuário como texto (pode chegar número ou string); `null` sem login.
function ownerOf(usuarioId) {
  return usuarioId === null || usuarioId === undefined || usuarioId === '' ? null : String(usuarioId)
}

function loadHistory(owner) {
  if (owner === null) return { owner, events: [], storageError: '' }
  try {
    const saved = localStorage.getItem(storageKeyFor(owner))
    if (saved === null) return { owner, events: [], storageError: '' }

    const events = JSON.parse(saved)
    // Uma entrada por (find, dia): o formato antigo, uma por find, também passa.
    if (
      !Array.isArray(events) ||
      events.length > maxEvents ||
      !events.every(isValidEvent) ||
      new Set(events.map(eventKey)).size !== events.length
    ) {
      throw new Error('Invalid saved history')
    }

    return { owner, events, storageError: '' }
  } catch {
    return {
      owner,
      events: [],
      storageError: 'Não foi possível carregar seu histórico. A atividade nova continuará disponível nesta sessão.',
    }
  }
}

// Uma entrada por find e dia local, mais recentes primeiro, teto de 100 entradas.
// O tempo ACUMULA no mesmo dia: revisitar um find soma os segundos à entrada do
// dia e avança watchedAt para o instante mais recente. Outro dia vira outra
// entrada, para "Meu tempo" contar os minutos no dia em que foram assistidos.
export function mergeEvent(events, event) {
  const key = eventKey(event)
  const existing = events.find((item) => eventKey(item) === key) ?? null
  const others = events.filter((item) => eventKey(item) !== key)

  const merged = existing === null
    ? event
    : {
        findId: event.findId,
        watchedAt: Math.max(existing.watchedAt, event.watchedAt),
        seconds: Math.min(existing.seconds + event.seconds, MAX_EVENT_SECONDS),
      }

  return [merged, ...others]
    .sort((a, b) => b.watchedAt - a.watchedAt)
    .slice(0, maxEvents)
}

// `usuarioId`: id do usuário logado (`null` sem login). Com a API no ar, o servidor
// é a fonte; o localStorage do usuário vira cópia local.
export default function useHistory(usuarioId) {
  const owner = ownerOf(usuarioId)
  const [state, setState] = useState(() => loadHistory(owner))
  const usarApi = apiAtiva && owner !== null

  // Troca de conta ou logout: recarrega da chave do novo usuário já neste render,
  // sem mostrar nada do anterior.
  let current = state
  if (state.owner !== owner) {
    current = loadHistory(owner)
    setState(current)
  }

  useEffect(() => {
    try { localStorage.removeItem(legacyKey) } catch { /* chave antiga, só limpeza */ }
  }, [])

  useEffect(() => {
    if (!usarApi) return undefined
    let ativo = true
    carregarVisualizacoes(maxEvents)
      .then((events) => {
        if (!ativo) return
        setState({ owner, events, storageError: '' })
        try { localStorage.setItem(storageKeyFor(owner), JSON.stringify(events)) } catch { /* cópia local opcional */ }
      })
      .catch(() => {
        if (ativo) setState((s) => (s.owner === owner ? { ...s, storageError: erroApi } : s))
      })
    return () => { ativo = false }
  }, [usarApi, owner])

  const avisarErroApi = () => setState((s) => (s.owner === owner ? { ...s, storageError: erroApi } : s))

  // `opcoes.keepalive`: envio no `pagehide`, que precisa sobreviver ao fechamento da aba.
  function recordView(findId, seconds, watchedAt = Date.now(), opcoes = {}) {
    // Sem usuário não há de quem guardar: nada em memória nem no armazenamento.
    if (owner === null) return
    if (usarApi) registrarOuEnfileirar({ findId, seconds, watchedAt }, opcoes).catch(avisarErroApi)
    setState((s) => {
      if (s.owner !== owner) return s
      const events = mergeEvent(s.events, { findId, watchedAt, seconds })
      let storageError = ''
      try {
        localStorage.setItem(storageKeyFor(owner), JSON.stringify(events))
      } catch {
        storageError = 'Seu navegador não conseguiu salvar esta atividade. Ela continuará disponível nesta sessão.'
      }
      return { owner, events, storageError }
    })
  }

  function clearHistory() {
    if (usarApi) limparHistorico(owner).catch(avisarErroApi)
    if (owner === null) {
      setState({ owner, events: [], storageError: '' })
      return
    }
    try {
      localStorage.removeItem(storageKeyFor(owner))
      setState({ owner, events: [], storageError: '' })
    } catch {
      setState({
        owner,
        events: [],
        storageError: 'Seu navegador não conseguiu apagar o histórico salvo. Ele está vazio nesta sessão.',
      })
    }
  }

  return { events: current.events, storageError: current.storageError, recordView, clearHistory }
}
