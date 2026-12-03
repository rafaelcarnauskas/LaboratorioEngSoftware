// Índice e seleção de finds. Módulo puro, sem React: é consumido por
// 5-historico/telas/History.jsx, pela Home e por CommunityDetail.jsx.
// Todas as funções aceitam o catálogo por parâmetro para permitir teste
// sem mock global.
import { finds } from './finds'
import { categoryKey } from '../../4-busca-listas/modelo/categories'

export const findsById = new Map(finds.map((find) => [find.id, find]))

// Troca o catálogo pelo que veio da API (app/catalogo.js). O array `finds` e o
// mapa são alterados no lugar porque vários módulos os importam diretamente.
export function substituirFinds(novos) {
  finds.splice(0, finds.length, ...novos)
  findsById.clear()
  for (const find of finds) findsById.set(find.id, find)
}

// Aplica no catálogo o Video devolvido por PUT/DELETE /avaliacao; o post remontado
// já nasce com a média nova. Null em media/minha é válido (avaliação removida).
export function aplicarAvaliacao(video) {
  const find = findsById.get(video?.id)
  if (!find) return
  Object.assign(find, {
    mediaAvaliacao: video.mediaAvaliacao,
    totalAvaliacoes: video.totalAvaliacoes ?? 0,
    minhaAvaliacao: video.minhaAvaliacao,
    meuComentario: video.meuComentario ?? null,
  })
}

// Aplica no catálogo o Video devolvido por curtir/descurtir/comentar: quem abrir o
// vídeo de novo (sem recarregar a página) vê os números do servidor.
export function aplicarInteracao(video) {
  const find = findsById.get(video?.id)
  if (!find) return
  Object.assign(find, {
    likes: video.likes ?? find.likes,
    commentCount: video.commentCount ?? find.commentCount,
    minhaCurtida: video.minhaCurtida ?? false,
  })
}

// Ao sair: a nota do usuário anterior não pode sobrar no catálogo.
export function limparMinhasAvaliacoes() {
  for (const find of finds) Object.assign(find, { minhaAvaliacao: null, meuComentario: null, minhaCurtida: false })
}

// Eventos cujo find saiu do catálogo são descartados na exibição, mas
// permanecem no storage: o catálogo mock pode mudar entre sessões.
export function hydrate(events) {
  if (!Array.isArray(events)) return []

  return events
    .map((event) => ({ ...event, find: findsById.get(event.findId) ?? null }))
    .filter((item) => item.find !== null)
}

export function countByCommunity(communityId, findList = finds) {
  return findList.filter((find) => find.communityId === communityId).length
}

// Seletor único de Finds e de CommunityDetail.
// Os filtros são aplicados em conjunção; `niches` vazio significa "todos".
// A ordem do catálogo é preservada.
export function selectFinds({ category = null, communityId = null, niches = [] } = {}, findList = finds) {
  const wanted = new Set(niches)

  return findList.filter((find) => {
    if (communityId !== null && find.communityId !== communityId) return false
    if (category !== null && categoryKey(find.category) !== categoryKey(category)) return false
    if (wanted.size > 0 && !wanted.has(find.nicheId)) return false
    return true
  })
}
