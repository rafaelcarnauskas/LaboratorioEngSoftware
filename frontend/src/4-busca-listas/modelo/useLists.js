import { useEffect, useRef, useState } from 'react'
import { apiAtiva, carregarListas, enviarOperacoes, erroApi } from '../servico'
import { diffLists } from './listsSync'
import { legacyVideoIds } from './videoCatalog'

// Uma chave por usuário: `choosen.lists.v1.<usuarioId>`. A chave antiga, sem
// sufixo, é apagada: não dá para saber de quem era.
const legacyKey = 'choosen.lists.v1'
const keyFor = (dono) => `${legacyKey}.${dono}`
const tones = ['gold', 'blue', 'green', 'purple']

const donoDe = (usuarioId) => (usuarioId === undefined || usuarioId === null || usuarioId === '' ? null : String(usuarioId))

// Sem listas de exemplo: quem nunca salvou nada começa vazio (a tela convida a salvar).
function createInitialLists() {
  return []
}

// Listas salvas antes de o catálogo vir do back guardavam ids numéricos (1 a 9).
const migrateVideoId = (id) => (Number.isInteger(id) ? legacyVideoIds[id] ?? id : id)

function isValidList(list) {
  return (
    list && typeof list.id === 'string' && list.id.length > 0 &&
    typeof list.name === 'string' && list.name.trim().length > 0 && list.name.length <= 60 &&
    typeof list.description === 'string' && list.description.length <= 180 &&
    tones.includes(list.tone) && Number.isFinite(list.updatedAt) &&
    Array.isArray(list.videoIds) &&
    list.videoIds.every((id) => typeof id === 'string' && id.length > 0) &&
    new Set(list.videoIds).size === list.videoIds.length
  )
}

// `daChave`: listas lidas da chave do próprio usuário. Só elas podem subir para
// a conta dele quando o servidor ainda não tem nenhuma.
function loadLists(dono) {
  const vazio = { dono, lists: createInitialLists(), daChave: [], storageError: '' }
  if (dono === null) return vazio
  try {
    const saved = localStorage.getItem(keyFor(dono))
    if (saved === null) return vazio

    const parsed = JSON.parse(saved)
    if (!Array.isArray(parsed)) throw new Error('Invalid saved lists')
    const lists = parsed.map((list) =>
      list && Array.isArray(list.videoIds) ? { ...list, videoIds: list.videoIds.map(migrateVideoId) } : list,
    )
    if (!lists.every(isValidList) || new Set(lists.map((list) => list.id)).size !== lists.length) {
      throw new Error('Invalid saved lists')
    }

    return { ...vazio, lists, daChave: lists }
  } catch {
    return {
      ...vazio,
      storageError: 'Não foi possível carregar suas listas salvas. Suas alterações continuarão disponíveis nesta sessão.',
    }
  }
}

// Sem usuário nada é gravado.
function saveCopy(dono, lists) {
  if (dono === null) return ''
  try {
    localStorage.setItem(keyFor(dono), JSON.stringify(lists))
    return ''
  } catch {
    return 'Seu navegador não conseguiu salvar estas alterações. Elas continuarão disponíveis nesta sessão.'
  }
}

// Com `usuario` e a API no ar, o Serviço de Listas é a fonte; o localStorage vira cópia local.
// As telas continuam entregando o array inteiro; o hook envia ao back só o que mudou.
export default function useLists(usuario) {
  const dono = donoDe(usuario)
  const [saved, setState] = useState(() => loadLists(dono))

  // Troca de usuário (ou logout): recarrega da chave do novo dono já neste render.
  let state = saved
  if (saved.dono !== dono) {
    state = loadLists(dono)
    setState(state)
  }

  const listsRef = useRef(state.lists)
  const queue = useRef(Promise.resolve())
  const usarApi = apiAtiva && dono !== null

  // Mantém o ref com as listas do dono atual depois de cada troca de usuário.
  const donoDoRef = useRef(dono)
  useEffect(() => {
    if (donoDoRef.current === dono) return
    donoDoRef.current = dono
    listsRef.current = state.lists
    queue.current = Promise.resolve()
  })

  useEffect(() => {
    try {
      localStorage.removeItem(legacyKey)
    } catch {
      // Sem acesso ao armazenamento: nada a apagar.
    }
  }, [])

  // Envia em ordem: cada sincronização espera a anterior terminar.
  function sync(operations) {
    if (!usarApi || operations.length === 0) return
    queue.current = queue.current
      .then(() => enviarOperacoes(usuario, operations))
      .catch(() => setState((current) => ({ ...current, storageError: erroApi })))
  }

  // Ids das listas lidas da chave deste usuário (fixos até a próxima troca).
  const idsDaChave = state.daChave.map((list) => list.id).join('\n')

  useEffect(() => {
    if (!usarApi) return
    let ativo = true
    const daChave = new Set(idsDaChave ? idsDaChave.split('\n') : [])
    carregarListas(usuario)
      .then((serverLists) => {
        if (!ativo) return
        // Primeiro acesso deste usuário no back: leva para lá só as listas que
        // estavam na chave dele neste navegador (nunca as de outra conta).
        // As criadas nesta sessão já foram enviadas por `updateLists`.
        if (serverLists.length === 0 && listsRef.current.length > 0) {
          const proprias = listsRef.current.filter((list) => daChave.has(list.id))
          if (proprias.length > 0) {
            queue.current = queue.current
              .then(() => enviarOperacoes(usuario, diffLists([], proprias)))
              .catch(() => setState((current) => ({ ...current, storageError: erroApi })))
          }
          return
        }
        listsRef.current = serverLists
        setState((current) => ({ ...current, lists: serverLists, storageError: saveCopy(dono, serverLists) }))
      })
      .catch(() => { if (ativo) setState((current) => ({ ...current, storageError: erroApi })) })
    return () => { ativo = false }
  }, [usarApi, usuario, dono, idsDaChave])

  function updateLists(lists) {
    const operations = diffLists(listsRef.current, lists)
    listsRef.current = lists
    setState({ ...state, lists, storageError: saveCopy(dono, lists) })
    sync(operations)
  }

  return { lists: state.lists, storageError: state.storageError, updateLists }
}
