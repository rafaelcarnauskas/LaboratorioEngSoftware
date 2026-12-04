import { useRef, useState } from 'react'
import { avaliarVideo, removerAvaliacao } from '../servico'
import { linkWhatsApp } from '../orquestrador'

const NOTAS = [1, 2, 3, 4, 5]

function formatarMedia(media) {
  return media.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

const doServidor = (video) => ({
  media: video?.mediaAvaliacao ?? null,
  total: video?.totalAvaliacoes ?? 0,
  minha: video?.minhaAvaliacao ?? null,
  comentario: video?.meuComentario ?? null,
})

// Soma e total das notas dos outros (sem a minha); null quando não dá para saber.
function semMinha({ media, total, minha }) {
  if (total > 0 && media === null) return null
  if (minha === null) return { soma: (media ?? 0) * total, total }
  if (total < 1) return null
  return { soma: media * total - minha, total: total - 1 }
}

// Previsão local da nota escolhida (null = remover). Sem como recalcular a média,
// mantém média e total até a resposta.
function prever(atual, nota) {
  const outros = semMinha(atual)
  if (!outros) return { ...atual, minha: nota }
  const total = outros.total + (nota === null ? 0 : 1)
  const soma = outros.soma + (nota ?? 0)
  return { ...atual, minha: nota, total, media: total > 0 ? soma / total : null }
}

// Nota 1–5 do vídeo (radiogroup: setas mudam, Enter/Espaço confirmam). Fica compacta
// sobre o vídeo: conversa sobre o vídeo é no painel de comentários. Um comentário de
// avaliação já salvo é mantido quando a nota muda.
// Otimista: a escolha aparece na hora e o servidor confirma depois. Um envio por vez;
// clique durante o envio fica na fila e a última escolha vence.
export default function AvaliacaoEstrelas({
  videoId, media = null, total = 0, minha = null, comentario = null, titulo = '', urlCompartilhar = '',
  onAvaliado = () => {},
}) {
  const [estado, setEstado] = useState({ media, total, minha, comentario })
  const [foco, setFoco] = useState(minha ?? 1)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState('')
  const botoesRef = useRef([])
  // Último estado confirmado pelo servidor (para onde volta em caso de erro).
  const confirmadoRef = useRef({ media, total, minha, comentario })
  const enviandoRef = useRef(false)
  // Escolha feita durante um envio: sai assim que ele termina.
  const filaRef = useRef(null)

  async function processar(acao) {
    enviandoRef.current = true
    setEnviando(true)
    let falhou = false
    for (let atual = acao; atual; atual = filaRef.current) {
      filaRef.current = null
      try {
        const video = await atual()
        confirmadoRef.current = doServidor(video)
        if (video) onAvaliado(video)
        falhou = false
      } catch {
        falhou = true
      }
    }
    enviandoRef.current = false
    setEnviando(false)
    // Só a resposta da última escolha chega à tela.
    setEstado(confirmadoRef.current)
    if (falhou) setErro('Não foi possível salvar sua avaliação.')
  }

  function escolher(nota, acao) {
    setErro('')
    setEstado((atual) => prever(atual, nota))
    if (enviandoRef.current) filaRef.current = acao
    else processar(acao)
  }

  const avaliar = (nota) => {
    setFoco(nota)
    // Trocar a nota mantém o comentário já salvo (o PUT substitui a avaliação inteira).
    escolher(nota, () => avaliarVideo(videoId, nota, confirmadoRef.current.comentario))
  }

  const remover = () => escolher(null, () => removerAvaliacao(videoId))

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
          onClick={remover}
        >
          Remover avaliação
        </button>
      )}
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
