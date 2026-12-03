import { findsById } from '../../3-videos/modelo/findsIndex'

// Capa real do vídeo: a do catálogo carregado (Finds) ou a que a Busca mandou.
// Capas geradas (data:) ficam de fora: para esses vídeos o cartão usa a ilustração.
export function fotoDoVideo(videoId, reserva = null) {
  for (const imagem of [findsById.get(videoId)?.image, reserva]) {
    if (typeof imagem === 'string' && imagem !== '' && !imagem.startsWith('data:')) return imagem
  }
  return null
}
