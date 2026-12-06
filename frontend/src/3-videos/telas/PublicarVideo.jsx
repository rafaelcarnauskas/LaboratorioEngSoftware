import { useEffect, useRef, useState } from 'react'
import { enviarVideo, meusVideos, removerVideo } from '../servico'
import { buscarComunidades } from '../../2-comunidades/servico'
import { categoryDefinitions } from '../../4-busca-listas/modelo/categories'
import './GestaoVideos.css'

const vazio = { title: '', caption: '', category: '', communityId: '', nicheId: '' }
const minutos = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

// "Publicar vídeo": qualquer usuário arrasta ou escolhe um arquivo; o servidor converte
// (360p/720p + capa) numa fila, lê a duração e publica com ele como autor. Abaixo, os vídeos dele.
export default function PublicarVideo({ onBack, onCatalogoMudou = () => {} }) {
  const [arquivo, setArquivo] = useState(null)
  const [campos, setCampos] = useState(vazio)
  const [comunidades, setComunidades] = useState([])
  const [arrastando, setArrastando] = useState(false)
  // envio: null | {fase: 'enviando', fracao} | {fase: 'processando'}
  const [envio, setEnvio] = useState(null)
  const [aviso, setAviso] = useState('')
  const [erro, setErro] = useState('')
  const [meus, setMeus] = useState({ status: 'carregando', itens: [] })
  const [confirmarId, setConfirmarId] = useState(null)
  const seletor = useRef(null)
  const saida = useRef(null) // AbortController: sair da tela para de consultar a conversão

  useEffect(() => () => saida.current?.abort(), [])

  useEffect(() => {
    let vivo = true
    buscarComunidades().then((lista) => { if (vivo) setComunidades(lista) }, () => {})
    meusVideos().then(
      (itens) => { if (vivo) setMeus({ status: 'pronto', itens }) },
      () => { if (vivo) setMeus({ status: 'erro', itens: [] }) },
    )
    return () => { vivo = false }
  }, [])

  const nichos = comunidades.find((c) => c.id === campos.communityId)?.nichos ?? []
  const atualizar = (nome) => (e) => setCampos((atual) => ({
    ...atual, [nome]: e.target.value, ...(nome === 'communityId' ? { nicheId: '' } : {}),
  }))

  function escolher(lista) {
    const novo = lista?.[0]
    if (!novo) return
    if (!novo.type.startsWith('video/')) {
      setErro('Escolha um arquivo de vídeo.')
      return
    }
    setErro('')
    setAviso('')
    setArquivo(novo)
    if (!campos.title) setCampos((atual) => ({ ...atual, title: novo.name.replace(/\.[^.]+$/, '').slice(0, 120) }))
  }

  async function publicar(e) {
    e.preventDefault()
    setErro('')
    setAviso('')
    setEnvio({ fase: 'enviando', fracao: 0 })
    saida.current = new AbortController()
    try {
      const video = await enviarVideo(arquivo, campos, (fracao) => (
        setEnvio(fracao < 1 ? { fase: 'enviando', fracao } : { fase: 'processando' })
      ), { sinal: saida.current.signal })
      setMeus((atual) => ({ status: 'pronto', itens: [video, ...atual.itens] }))
      setArquivo(null)
      setCampos(vazio)
      setAviso(`“${video.title}” publicado (${minutos(video.duration)}).`)
      onCatalogoMudou()
    } catch (falha) {
      if (falha?.name === 'AbortError') return // saiu da tela; o servidor termina e publica mesmo assim
      setErro(falha.message)
    } finally {
      setEnvio(null)
    }
  }

  async function remover(id) {
    setErro('')
    try {
      await removerVideo(id)
      setMeus((atual) => ({ ...atual, itens: atual.itens.filter((v) => v.id !== id) }))
      onCatalogoMudou()
    } catch (falha) {
      setErro(falha.message)
    } finally {
      setConfirmarId(null)
    }
  }

  const ocupado = envio !== null
  const pronto = arquivo && campos.title.trim() && campos.category && campos.communityId

  return (
    <div className="profile-subpage videos-page">
      <button className="profile-back-button" type="button" onClick={onBack}>← Voltar ao perfil</button>
      <p className="profile-eyebrow">CONTEÚDO</p>
      <h1>Publicar vídeo</h1>

      <form className="videos-form" onSubmit={publicar} aria-label="Publicar vídeo">
        <div
          className={`videos-drop${arrastando ? ' is-over' : ''}`}
          role="button"
          tabIndex={0}
          aria-label="Arraste o vídeo aqui ou clique para escolher"
          onClick={() => !ocupado && seletor.current?.click()}
          onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !ocupado) seletor.current?.click() }}
          onDragOver={(e) => { e.preventDefault(); setArrastando(true) }}
          onDragLeave={() => setArrastando(false)}
          onDrop={(e) => { e.preventDefault(); setArrastando(false); if (!ocupado) escolher(e.dataTransfer.files) }}
        >
          {arquivo
            ? <><strong>{arquivo.name}</strong><small>{(arquivo.size / 1e6).toFixed(1).replace('.', ',')} MB · clique para trocar</small></>
            : <><strong>Arraste o vídeo aqui</strong><small>ou clique para escolher no computador</small></>}
        </div>
        <input
          ref={seletor}
          className="videos-file"
          type="file"
          accept="video/*"
          aria-label="Arquivo de vídeo"
          data-testid="arquivo-video"
          onChange={(e) => { escolher(e.target.files); e.target.value = '' }}
        />

        <label>Título<input value={campos.title} maxLength={120} required onChange={atualizar('title')} /></label>
        <label>Legenda<textarea value={campos.caption} onChange={atualizar('caption')} /></label>
        <label>Categoria
          <select value={campos.category} required onChange={atualizar('category')}>
            <option value="">Escolha…</option>
            {categoryDefinitions.map((c) => <option key={c.name} value={c.name.toLowerCase()}>{c.label}</option>)}
          </select>
        </label>
        <label>Comunidade
          <select value={campos.communityId} required onChange={atualizar('communityId')}>
            <option value="">Escolha…</option>
            {comunidades.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </label>
        {nichos.length > 0 && (
          <label>Nicho (opcional)
            <select value={campos.nicheId} onChange={atualizar('nicheId')}>
              <option value="">Nenhum</option>
              {nichos.map((n) => <option key={n.id} value={n.id}>{n.nome}</option>)}
            </select>
          </label>
        )}

        {envio?.fase === 'enviando' && (
          <p role="status">Enviando… {Math.round(envio.fracao * 100)}%
            <progress max="1" value={envio.fracao} aria-label="Progresso do envio" />
          </p>
        )}
        {envio?.fase === 'processando' && (
          <p role="status">Convertendo o vídeo no servidor… vídeos longos levam vários minutos. Deixe esta página aberta.</p>
        )}
        {erro && <p className="videos-error" role="alert">{erro}</p>}
        {aviso && <p className="videos-notice" role="status">{aviso}</p>}

        <div className="videos-form-actions">
          <button className="videos-primary" type="submit" disabled={!pronto || ocupado}>Publicar</button>
        </div>
      </form>

      <h2>Seus vídeos</h2>
      {meus.status === 'carregando' && <p className="profile-loading" role="status">Carregando seus vídeos…</p>}
      {meus.status === 'erro' && <p className="videos-error" role="alert">Não foi possível carregar seus vídeos.</p>}
      {meus.status === 'pronto' && meus.itens.length === 0 && <p className="videos-empty">Você ainda não publicou vídeos.</p>}
      {meus.itens.length > 0 && (
        <ul className="videos-list" aria-label="Seus vídeos">
          {meus.itens.map((v) => (
            <li className="videos-row" key={v.id}>
              <span className="videos-row-copy">
                <strong>{v.title}</strong>
                <small>{minutos(v.duration)} · {(v.midias ?? []).map((m) => `${m.q}p`).join(' / ') || 'sem arquivo'}</small>
              </span>
              <span className="videos-row-actions">
                {confirmarId === v.id ? (
                  <>
                    <button className="videos-danger" type="button" onClick={() => remover(v.id)}>Confirmar remoção</button>
                    <button type="button" onClick={() => setConfirmarId(null)}>Cancelar</button>
                  </>
                ) : (
                  <button type="button" onClick={() => setConfirmarId(v.id)} aria-label={`Remover ${v.title}`}>Remover</button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
