import { useId, useRef, useState } from 'react'
import { avaliarVideo, removerAvaliacao } from '../servico'
import { linkWhatsApp } from '../orquestrador'

const NOTAS = [1, 2, 3, 4, 5]
const MAX_COMENTARIO = 500

function formatarMedia(media) {
  return media.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

// Nota 1–5 do vídeo (radiogroup: setas mudam, Enter/Espaço confirmam).
export default function AvaliacaoEstrelas({
  videoId, media = null, total = 0, minha = null, comentario = null, titulo = '', urlCompartilhar = '',
  onAvaliado = () => {},
}) {
  // `comentario` é o salvo no back; `rascunho` é o que está no campo.
  const [estado, setEstado] = useState({ media, total, minha, comentario })
  const [rascunho, setRascunho] = useState(comentario ?? '')
  const idComentario = useId()
  const [foco, setFoco] = useState(minha ?? 1)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')
  const botoesRef = useRef([])

  async function enviar(acao, { doCampo = false } = {}) {
    setEnviando(true)
    setErro('')
    try {
      const video = await acao()
      setEstado({
        media: video?.mediaAvaliacao ?? null,
        total: video?.totalAvaliacoes ?? 0,
        minha: video?.minhaAvaliacao ?? null,
        comentario: video?.meuComentario ?? null,
      })
      // Rascunho não confirmado sobrevive à troca de nota.
      if (doCampo || rascunho.trim() === (estado.comentario ?? '')) setRascunho(video?.meuComentario ?? '')
      if (video) onAvaliado(video)
    } catch {
      setErro('Não foi possível salvar sua avaliação.')
    } finally {
      setEnviando(false)
    }
  }

  const avaliar = (nota) => {
    setFoco(nota)
    // Trocar a nota mantém o comentário já salvo (o PUT substitui a avaliação inteira).
    // Na 1ª nota o campo ainda não tem como ser salvo: o texto digitado vai junto.
    const texto = estado.minha === null ? rascunho.trim() || estado.comentario : estado.comentario
    if (!enviando) enviar(() => avaliarVideo(videoId, nota, texto), { doCampo: estado.minha === null })
  }

  // Campo vazio remove o comentário: avaliarVideo omite o texto vazio e o back grava null.
  const salvarComentario = () =>
    enviar(() => avaliarVideo(videoId, estado.minha, rascunho.trim()), { doCampo: true })
  const comentarioMudou = rascunho.trim() !== (estado.comentario ?? '')

  function handleKeyDown(event, nota) {
    const passo = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key]
    if (passo) {
      event.preventDefault()
      event.stopPropagation()
      const proxima = Math.min(5, Math.max(1, nota + passo))
      setFoco(proxima)
      botoesRef.current[proxima - 1]?.focus()
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      avaliar(nota)
    }
  }

  const resumo = estado.total > 0 && estado.media !== null
    ? `${formatarMedia(estado.media)} · ${estado.total} ${estado.total === 1 ? 'avaliação' : 'avaliações'}`
    : 'Sem avaliações'

  return (
    <div className="finds-rating" data-testid="avaliacao">
      <div className="finds-rating-stars" role="radiogroup" aria-label="Sua avaliação do vídeo" aria-busy={enviando}>
        {NOTAS.map((nota) => (
          <button
            key={nota}
            ref={(el) => { botoesRef.current[nota - 1] = el }}
            type="button"
            role="radio"
            aria-checked={estado.minha === nota}
            aria-label={`${nota} ${nota === 1 ? 'estrela' : 'estrelas'}`}
            tabIndex={nota === foco ? 0 : -1}
            className={`finds-star${estado.minha !== null && nota <= estado.minha ? ' finds-star--on' : ''}`}
            onClick={() => avaliar(nota)}
            onKeyDown={(event) => handleKeyDown(event, nota)}
          >
            ★
          </button>
        ))}
      </div>
      <span className="finds-rating-summary" data-testid="avaliacao-resumo">{resumo}</span>
      {estado.minha !== null && (
        <button
          className="finds-rating-clear"
          type="button"
          onClick={() => enviar(() => removerAvaliacao(videoId))}
          disabled={enviando}
        >
          Remover avaliação
        </button>
      )}
      <div className="finds-rating-comment">
        {/* Na tela aparece só "Comentário"; o complemento oculto distingue este campo do
            campo "Comentário" do painel de comentários do Finds para leitores de tela. */}
        <label htmlFor={idComentario}>Comentário<span className="finds-visually-hidden"> da avaliação</span></label>
        <textarea
          id={idComentario}
          maxLength={MAX_COMENTARIO}
          rows={2}
          value={rascunho}
          onChange={(event) => setRascunho(event.target.value)}
        />
        <button
          type="button"
          onClick={salvarComentario}
          disabled={enviando || estado.minha === null || !comentarioMudou}
        >
          Salvar comentário
        </button>
      </div>
      {estado.minha !== null && titulo && (
        <a
          className="finds-rating-share"
          href={linkWhatsApp({ titulo, nota: estado.minha, comentario: estado.comentario, url: urlCompartilhar })}
          target="_blank"
          rel="noopener noreferrer"
        >
          Compartilhar no WhatsApp
        </a>
      )}
      {/* Sempre montado: leitores de tela só anunciam mudança em região que já existia. */}
      <span className="finds-rating-error" aria-live="polite" data-testid="avaliacao-erro">{erro}</span>
    </div>
  )
}
