import { useEffect, useState } from 'react'
import { minhasAvaliacoes } from '../servico'
import { findShareUrl, linkWhatsApp } from '../orquestrador'
import { findsById } from '../modelo/findsIndex'
import './GestaoVideos.css'

function formatarData(iso) {
  const data = new Date(iso)
  return Number.isNaN(data.getTime()) ? '' : data.toLocaleDateString('pt-BR')
}

// Histórico de avaliações do usuário (GET /videos/avaliacoes/minhas).
export default function MinhasAvaliacoes({ onBack }) {
  const [carga, setCarga] = useState({ status: 'carregando', itens: [] })

  useEffect(() => {
    let ativo = true
    minhasAvaliacoes().then(
      (itens) => { if (ativo) setCarga({ status: 'pronto', itens: itens ?? [] }) },
      () => { if (ativo) setCarga({ status: 'erro', itens: [] }) },
    )
    return () => { ativo = false }
  }, [])

  return (
    <div className="profile-subpage videos-page">
      <button className="profile-back-button" type="button" onClick={onBack}>← Voltar ao perfil</button>
      <p className="profile-eyebrow">PERFIL</p>
      <h1>Minhas avaliações</h1>
      {carga.status === 'carregando' && <p className="profile-loading" role="status">Carregando avaliações…</p>}
      {carga.status === 'erro' && <p className="videos-error" role="alert">Não foi possível carregar suas avaliações.</p>}
      {carga.status === 'pronto' && carga.itens.length === 0 && (
        <p className="videos-empty">Você ainda não avaliou nenhum vídeo.</p>
      )}
      {carga.itens.length > 0 && (
        <ul className="videos-list" aria-label="Avaliações feitas">
          {carga.itens.map((item) => (
            <li className="videos-row" key={item.videoId}>
              <span className="videos-row-copy">
                <strong>{item.titulo}</strong>
                {item.comentario && <small>{item.comentario}</small>}
                <small>{formatarData(item.avaliadoEm)}</small>
              </span>
              <span className="videos-stars" aria-label={`Nota ${item.nota} de 5`}>
                {'★'.repeat(item.nota)}{'☆'.repeat(5 - item.nota)}
              </span>
              <a
                href={linkWhatsApp({
                  titulo: item.titulo,
                  nota: item.nota,
                  comentario: item.comentario,
                  url: findsById.has(item.videoId) ? findShareUrl(findsById.get(item.videoId)) : '',
                })}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Compartilhar no WhatsApp: ${item.titulo}`}
              >
                Compartilhar no WhatsApp
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
