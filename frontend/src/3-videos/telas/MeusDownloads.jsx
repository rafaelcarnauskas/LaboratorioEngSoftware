import { useEffect, useRef, useState } from 'react'
import { armazem } from '../modelo/downloads'
import { acumularReproducao } from '../modelo/reproducao'
import { getSession } from '../../1-autenticacao/modelo/session.js'
import { apiAtiva, registrarOuEnfileirar } from '../../5-historico/servico'
import './GestaoVideos.css'

const mb = (bytes) => `${(bytes / 1e6).toFixed(1).replace('.', ',')} MB`

// Vídeo baixado: toca do blob (objectURL revogado ao trocar/sair) e registra o tempo reproduzido
// (sem rede, vai para a fila off-line).
function PlayerBaixado({ registro }) {
  const videoRef = useRef(null)
  const reproducao = useRef({ ultimo: null, total: 0 })

  // O objectURL vai direto no elemento (sem estado) e é revogado ao trocar de vídeo ou sair.
  useEffect(() => {
    const criada = URL.createObjectURL(registro.blob)
    if (videoRef.current) videoRef.current.src = criada
    return () => URL.revokeObjectURL(criada)
  }, [registro])

  function registrar() {
    const segundos = Math.floor(reproducao.current.total)
    reproducao.current = { ultimo: null, total: 0 }
    if (apiAtiva && segundos > 0) {
      registrarOuEnfileirar({ findId: registro.videoId, seconds: segundos, watchedAt: Date.now() }).catch(() => {})
    }
  }
  const registrarRef = useRef(registrar)
  useEffect(() => { registrarRef.current = registrar })
  useEffect(() => () => registrarRef.current(), [])

  function aoAtualizar(event) {
    if (event.currentTarget.paused) return
    reproducao.current = acumularReproducao(reproducao.current, event.currentTarget.currentTime, registro.duracao)
  }

  return (
    <video
      ref={videoRef}
      className="downloads-video"
      controls
      autoPlay
      aria-label={`Vídeo baixado: ${registro.titulo}`}
      data-testid="player-baixado"
      onPlay={(event) => { reproducao.current.ultimo = event.currentTarget.currentTime }}
      onTimeUpdate={aoAtualizar}
      onPause={registrar}
    />
  )
}

// "Meus downloads": vídeos guardados neste navegador para o usuário logado.
export default function MeusDownloads({ onBack }) {
  const usuarioId = getSession()?.user?.id ?? null
  const [carga, setCarga] = useState({ status: 'carregando', itens: [] })
  const [tocando, setTocando] = useState(null)
  const [erro, setErro] = useState('')

  useEffect(() => {
    let vivo = true
    if (!usuarioId) return undefined
    armazem.listar(usuarioId).then(
      (itens) => { if (vivo) setCarga({ status: 'pronto', itens }) },
      () => { if (vivo) setCarga({ status: 'erro', itens: [] }) },
    )
    return () => { vivo = false }
  }, [usuarioId])

  async function remover(videoId) {
    setErro('')
    try {
      await armazem.remover(usuarioId, videoId)
      if (tocando?.videoId === videoId) setTocando(null)
      setCarga((atual) => ({ ...atual, itens: atual.itens.filter((i) => i.videoId !== videoId) }))
    } catch {
      setErro('Não foi possível remover o vídeo.')
    }
  }

  return (
    <div className="profile-subpage downloads-page">
      <button className="profile-back-button" type="button" onClick={onBack}>← Voltar ao perfil</button>
      <p className="profile-eyebrow">USO</p>
      <h1>Meus downloads</h1>
      <p><small>Os vídeos ficam neste navegador e tocam mesmo sem internet.</small></p>
      {erro && <p className="videos-error" role="alert">{erro}</p>}
      {carga.status === 'carregando' && usuarioId && <p className="profile-loading" role="status">Carregando downloads…</p>}
      {carga.status === 'erro' && <p className="videos-error" role="alert">Não foi possível abrir os downloads deste navegador.</p>}
      {carga.status === 'pronto' && carga.itens.length === 0 && <p className="videos-empty">Nenhum vídeo baixado. Use “Baixar” no player.</p>}

      {tocando && <PlayerBaixado key={tocando.chave ?? tocando.videoId} registro={tocando} />}

      {carga.itens.length > 0 && (
        <ul className="videos-list" aria-label="Vídeos baixados">
          {carga.itens.map((item) => (
            <li className="videos-row" key={item.videoId}>
              <span className="videos-row-copy">
                <strong>{item.titulo}</strong>
                <small>{item.q}p · {mb(item.bytes)}</small>
              </span>
              <span className="videos-row-actions">
                <button type="button" onClick={() => setTocando(item)} aria-label={`Assistir ${item.titulo}`}>Assistir</button>
                <button type="button" onClick={() => remover(item.videoId)} aria-label={`Remover ${item.titulo}`}>Remover</button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
