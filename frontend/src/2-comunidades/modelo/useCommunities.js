import { useEffect, useRef, useState } from 'react'
import { findCommunity, isKnownCommunity } from './communities'
import { minhasComunidades, participarNaComunidade, sairDaComunidade } from '../servico'

// Uma chave por usuário: `choosen.communities.v1.<usuarioId>`. A chave antiga,
// sem sufixo, é apagada: não dá para saber de quem era.
const legacyKey = 'choosen.communities.v1'
const keyFor = (dono) => `${legacyKey}.${dono}`

const donoDe = (usuarioId) => (usuarioId === undefined || usuarioId === null || usuarioId === '' ? null : String(usuarioId))

// A pessoa começa sem nenhuma comunidade: ingressar é sempre uma ação dela,
// feita a partir de um vídeo ou da tela Community.
function createInitialMemberships() {
  return []
}

function isValidMemberships(memberships) {
  return Array.isArray(memberships) && memberships.every((membership) =>
    membership && typeof membership.id === 'string' && membership.id.length > 0 &&
    Number.isFinite(membership.joinedAt),
  ) && new Set(memberships.map((membership) => membership.id)).size === memberships.length
}

function loadMemberships(dono) {
  const vazio = { dono, memberships: createInitialMemberships(), storageError: '', syncError: '' }
  if (dono === null) return vazio
  try {
    const saved = localStorage.getItem(keyFor(dono))
    if (saved === null) return vazio

    const memberships = JSON.parse(saved)
    if (!isValidMemberships(memberships)) throw new Error('Invalid saved communities')

    // Comunidade removida do catálogo é descartada em silêncio: o dado salvo
    // é válido, só não existe mais. Não é motivo para avisar a pessoa.
    return { ...vazio, memberships: memberships.filter((m) => isKnownCommunity(m.id)) }
  } catch {
    return {
      ...vazio,
      storageError: 'Não foi possível carregar suas comunidades salvas. Suas alterações continuarão disponíveis nesta sessão.',
    }
  }
}

// Sem usuário nada é gravado.
function saveCopy(dono, memberships) {
  if (dono === null) return ''
  try {
    localStorage.setItem(keyFor(dono), JSON.stringify(memberships))
    return ''
  } catch {
    return 'Seu navegador não conseguiu salvar estas alterações. Elas continuarão disponíveis nesta sessão.'
  }
}

// Ajusta a contagem do catálogo (o objeto é compartilhado, como em findsIndex).
function ajustarMembros(communityId, delta) {
  const community = findCommunity(communityId)
  if (community && Number.isFinite(community.memberCount)) {
    community.memberCount = Math.max(0, community.memberCount + delta)
  }
}

// Participações com consistência eventual. join/leave mudam o estado, o
// localStorage e a contagem na hora; o servidor é chamado em segundo plano e,
// se falhar, a mudança é desfeita. Ao montar com usuário, a lista do servidor
// (`GET /comunidades/minhas`) substitui a local.
//
// `catalogoVersao` (opcional) refaz a convergência quando o catálogo da API
// chega, para não descartar comunidades que só existem nele.
export default function useCommunities(usuarioId, catalogoVersao = 0) {
  const dono = donoDe(usuarioId)
  const [state, setState] = useState(() => loadMemberships(dono))

  // Troca de usuário (ou logout): recarrega da chave do novo dono já neste render.
  let atual = state
  if (state.dono !== dono) {
    atual = loadMemberships(dono)
    setState(atual)
  }

  // Estado mais recente para os retornos assíncronos do servidor.
  const latest = useRef(atual)
  useEffect(() => {
    latest.current = state
  })

  // Operações em andamento por comunidade: `seq` da última (só ela decide),
  // `fila` (uma chamada por vez, em ordem) e `confirmado` (adesão que o
  // servidor já confirmou, ou `null`), usado para desfazer.
  const operacoes = useRef(new Map())
  const contador = useRef(0)

  useEffect(() => {
    try {
      localStorage.removeItem(legacyKey)
    } catch {
      // Sem acesso ao armazenamento: nada a apagar.
    }
  }, [])

  // Pendências do usuário anterior não tocam o estado do próximo.
  useEffect(() => () => {
    operacoes.current = new Map()
  }, [dono])

  function write(memberships, extra = {}) {
    const next = { ...latest.current, ...extra, memberships, storageError: saveCopy(latest.current.dono, memberships) }
    latest.current = next
    setState(next)
  }

  // `anterior`: adesão antes desta ação (ou `null`); vale como confirmada se
  // não havia nada pendente.
  function enviar(communityId, tipo, membershipOtimista, anterior) {
    const seq = ++contador.current
    let entrada = operacoes.current.get(communityId)
    if (!entrada) {
      entrada = { seq, fila: Promise.resolve(), confirmado: anterior }
      operacoes.current.set(communityId, entrada)
    }
    entrada.seq = seq
    const mapa = operacoes.current
    const vigente = () => mapa === operacoes.current && mapa.get(communityId) === entrada && entrada.seq === seq

    const chamada = entrada.fila.then(() =>
      (tipo === 'entrar' ? participarNaComunidade(communityId) : sairDaComunidade(communityId)))
    entrada.fila = chamada.catch(() => {})

    chamada.then(
      (resposta) => {
        entrada.confirmado = tipo === 'entrar' ? membershipOtimista : null
        if (!vigente()) return
        mapa.delete(communityId)
        const quantidade = resposta?.quantidade_membros
        const community = findCommunity(communityId)
        if (Number.isFinite(quantidade) && community) {
          community.memberCount = quantidade
          // Só para redesenhar com a contagem do servidor.
          setState((s) => ({ ...s }))
        }
      },
      () => {
        if (!vigente()) return
        mapa.delete(communityId)
        // Volta ao que o servidor confirmou por último.
        const atuais = latest.current.memberships
        const presente = atuais.some((m) => m.id === communityId)
        const confirmado = entrada.confirmado
        let memberships = atuais
        if (confirmado && !presente) {
          memberships = [...atuais, confirmado]
          ajustarMembros(communityId, +1)
        } else if (!confirmado && presente) {
          memberships = atuais.filter((m) => m.id !== communityId)
          ajustarMembros(communityId, -1)
        }
        const nome = findCommunity(communityId)?.name ?? 'a comunidade'
        write(memberships, {
          syncError: `Não foi possível ${tipo === 'entrar' ? 'entrar em' : 'sair de'} ${nome}. Tente de novo.`,
        })
      },
    )
  }

  function joinCommunity(communityId) {
    if (!isKnownCommunity(communityId)) return
    const memberships = latest.current.memberships
    if (memberships.some((membership) => membership.id === communityId)) return
    const membership = { id: communityId, joinedAt: Date.now() }
    ajustarMembros(communityId, +1)
    write([...memberships, membership], { syncError: '' })
    enviar(communityId, 'entrar', membership, null)
  }

  function leaveCommunity(communityId) {
    const memberships = latest.current.memberships
    const anterior = memberships.find((membership) => membership.id === communityId)
    if (!anterior) return
    ajustarMembros(communityId, -1)
    write(memberships.filter((membership) => membership.id !== communityId), { syncError: '' })
    enviar(communityId, 'sair', null, anterior)
  }

  // Convergência: o servidor é a fonte. Comunidades com operação pendente
  // mantêm o valor local (a operação ainda vai decidir). Falha: fica o local.
  useEffect(() => {
    if (dono === null || import.meta.env.MODE === 'test') return undefined
    let ativo = true
    minhasComunidades()
      .then((lista) => {
        if (!ativo || !Array.isArray(lista) || latest.current.dono !== dono) return
        const pendentes = operacoes.current
        const vistas = new Set()
        const doServidor = []
        for (const item of lista) {
          const id = item?.comunidade_id
          if (typeof id !== 'string' || !isKnownCommunity(id) || pendentes.has(id) || vistas.has(id)) continue
          vistas.add(id)
          const joinedAt = Date.parse(item.entrou_em)
          doServidor.push({ id, joinedAt: Number.isFinite(joinedAt) ? joinedAt : Date.now() })
        }
        const mantidas = latest.current.memberships.filter((m) => pendentes.has(m.id))
        const memberships = [...doServidor, ...mantidas]
        const next = { ...latest.current, memberships, storageError: saveCopy(dono, memberships) }
        latest.current = next
        setState(next)
      })
      .catch(() => {})
    return () => {
      ativo = false
    }
  }, [dono, catalogoVersao])

  return {
    memberships: atual.memberships,
    storageError: atual.storageError,
    syncError: atual.syncError,
    joinCommunity,
    leaveCommunity,
  }
}
