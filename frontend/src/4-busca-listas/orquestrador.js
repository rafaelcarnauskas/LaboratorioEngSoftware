// Orquestrador de Busca e Listas: liga as telas Buscar e Listas aos Serviços de
// Busca e de Listas do back (servico.js), com o Model local como reserva.
import { categoryDefinitions, categoryKey, resolveCategory } from './modelo/categories'
import { presentCatalogVideo, presentVideo, videoCatalog } from './modelo/videoCatalog'
import { searchVideos } from './modelo/search'
import useLists from './modelo/useLists'
import useVideoCatalog from './modelo/useVideoCatalog'
import { apiAtiva, buscarVideos } from './servico'
// Diálogo "Salvar em listas", compartilhado pela Busca e pelo Finds.
import SaveVideoDialog from './telas/SalvarEmListas'

// buscar(termo, categoria, duração, ordem, comunidade, autor) do Serviço de Busca. Devolve null
// quando não há back, e a tela fica com o resultado local. A nota mínima filtra a resposta.
export async function searchOnServer({ query, category, duration, sort, minRating = 0, community = null, author = null }) {
  if (!apiAtiva) return null
  try {
    const resultado = await buscarVideos({
      termo: query, categoria: category, duracao: duration, ordem: sort, comunidade: community, autor: author?.id,
    })
    return resultado.map(presentVideo).filter((v) => !minRating || (v.mediaAvaliacao ?? 0) >= minRating)
  } catch {
    return null
  }
}

export {
  presentCatalogVideo, SaveVideoDialog,
  categoryDefinitions, categoryKey, resolveCategory, searchVideos, useLists, useVideoCatalog, videoCatalog,
}
