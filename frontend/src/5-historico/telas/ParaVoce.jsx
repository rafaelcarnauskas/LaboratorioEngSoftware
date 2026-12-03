import { useEffect, useState } from 'react'
import { paraFind } from '../../3-videos/servico'
import { findsById } from '../../3-videos/modelo/findsIndex'
import { carregarRecomendados } from '../servico'

// Seção "Para você" da Home: vídeos não vistos das categorias preferidas.
// O Histórico só conhece video_publico (sem legenda, mídia nem avaliação): os campos
// que ele traz valem; o que falta (e a capa, se vier nula) sai do catálogo do front.
function comoFind(video) {
  const local = findsById.get(video.id)
  const find = paraFind(video, local)
  if (!local) return find
  const { caption, mediaUrl, midias, mediaAvaliacao, totalAvaliacoes, minhaAvaliacao, meuComentario, likes, commentCount, minhaCurtida } = local
  return { ...find, caption, mediaUrl, midias, mediaAvaliacao, totalAvaliacoes, minhaAvaliacao, meuComentario, likes, commentCount, minhaCurtida }
}

export default function ParaVoce({ onOpenFind }) {
  const [carga, setCarga] = useState({ status: 'carregando', videos: [] })

  useEffect(() => {
    let ativo = true
    carregarRecomendados(10).then(
      (videos) => { if (ativo) setCarga({ status: 'pronto', videos: (videos ?? []).map(comoFind) }) },
      () => { if (ativo) setCarga({ status: 'erro', videos: [] }) },
    )
    return () => { ativo = false }
  }, [])

  return (
    <section className="home-section" aria-labelledby="home-for-you-title" aria-busy={carga.status === 'carregando'}>
      <h2 id="home-for-you-title">Para você</h2>
      {carga.status === 'carregando' && <p className="empty-state" role="status">Carregando recomendações…</p>}
      {carga.status === 'erro' && <p className="empty-state" role="alert">Não foi possível carregar as recomendações.</p>}
      {carga.status === 'pronto' && carga.videos.length === 0 && (
        <p className="empty-state">Assista a alguns vídeos para receber recomendações.</p>
      )}
      {carga.videos.length > 0 && (
        <div className="home-recent-grid">
          {carga.videos.map((find) => (
            <button
              className="home-recent-card"
              key={find.id}
              type="button"
              onClick={() => onOpenFind(find.communityId, find.id)}
            >
              <img className="home-recent-thumb" src={find.image} alt="" />
              <span className="home-recent-copy">
                <strong>{find.title}</strong>
                <small>@{find.author}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
