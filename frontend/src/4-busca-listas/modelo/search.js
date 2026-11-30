// Regras da busca no cliente: as mesmas do Serviço de Busca do back
// (backend/app/busca_listas/servico.py). Usadas na hora, enquanto a resposta do
// back não chega, e quando a API está fora do ar.
import { categoryKey } from './categories'

export const durationSeconds = (duration) =>
  String(duration).split(':').reduce((total, part) => total * 60 + Number(part), 0)

export const normalize = (value) =>
  String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

const SHORT_LIMIT = 60

const rating = (video) => video.mediaAvaliacao ?? 0

// filtros: { query, category ('All' = todas), duration ('any'|'short'|'long'),
// sort ('featured'|'title'|'shortest'|'rating'), minRating (0 = sem filtro),
// community (id ou null), author ({ id, nome } ou null) }
const doAutor = (video, author) =>
  !author || (video.authorId ? video.authorId === author.id : video.creator === `@${author.nome}`)

export function searchVideos(videos, { query = '', category = 'All', duration = 'any', sort = 'featured', minRating = 0, community = null, author = null } = {}) {
  const terms = normalize(query).split(/\s+/).filter(Boolean)
  const results = videos.filter((video) => {
    const text = normalize(`${video.title} ${video.creator} ${video.category} ${video.summary ?? ''}`)
    const seconds = durationSeconds(video.duration)
    return terms.every((term) => text.includes(term)) &&
      (category === 'All' || categoryKey(video.category) === categoryKey(category)) &&
      (duration === 'any' || (duration === 'short' ? seconds <= SHORT_LIMIT : seconds > SHORT_LIMIT)) &&
      (!minRating || rating(video) >= minRating) &&
      (!community || video.communityId === community) &&
      doAutor(video, author)
  })
  if (sort === 'title') return [...results].sort((a, b) => a.title.localeCompare(b.title))
  if (sort === 'rating') return [...results].sort((a, b) => rating(b) - rating(a))
  if (sort === 'shortest') return [...results].sort((a, b) => durationSeconds(a.duration) - durationSeconds(b.duration))
  return results
}
