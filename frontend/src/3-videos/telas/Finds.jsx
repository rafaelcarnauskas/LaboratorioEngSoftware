import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { findCommunity } from '../../2-comunidades/orquestrador'
import { findShareUrl, linkComentarioWhatsApp, relatedCommunities as relatedTo, selectFinds } from '../orquestrador'
import { aplicarAvaliacao, aplicarInteracao } from '../modelo/findsIndex'
import AvaliacaoEstrelas from './AvaliacaoEstrelas'
import PlayerVideo from './PlayerVideo'
import { resolveCategory, SaveVideoDialog } from '../../4-busca-listas/orquestrador'
import Icone from '../../app/Icone'
import { getSession } from '../../1-autenticacao/modelo/session.js'
import { comentarVideo, comentariosNaApi, curtirVideo, descurtirVideo, listarComentarios } from '../servico'
import logoMark from '../../assets/finds/icons/logo-mark.svg'
import './Finds.css'

// Quem está logado (o autor dos comentários publicados agora).
const meuUsername = () => getSession()?.user?.username || 'você'

const EMOJIS = ['😀', '😂', '😍', '🥰', '😮', '😢', '👏', '🙌', '🔥', '❤️', '💪', '🏀', '🥋', '🐶', '🐱', '🎉']

// Identificador dos comentários que ainda esperam o servidor.
let proximoPendente = 0

function formatCount(count) {
  return count.toLocaleString('pt-BR')
}

function ChoosenLikeMark({ liked }) {
  return (
    <span className={`finds-like-mark${liked ? ' finds-like-mark--liked' : ''}`} aria-hidden="true">
      <span />
    </span>
  )
}

function FindPost({
  find,
  community,
  isJoined,
  onJoinCommunity,
  onLeaveCommunity,
  isSaved,
  onSave,
  onShare,
  ativo = false,
  onReproduzido = () => {},
}) {
  const commentInputId = `comentario-${find.id}`
  const feedbackId = `feedback-${find.id}`
  const commentsPanelId = `comentarios-${find.id}`

  const captionRef = useRef(null)
  const [isCaptionTruncated, setIsCaptionTruncated] = useState(false)
  const [isCaptionExpanded, setIsCaptionExpanded] = useState(false)

  const [isCommentsOpen, setIsCommentsOpen] = useState(false)
  const [commentText, setCommentText] = useState('')
  // `comments`: publicados agora (no topo, `pendente` enquanto o servidor não
  // responde); `anteriores`: os que já estavam no servidor.
  const [comments, setComments] = useState([])
  const [anteriores, setAnteriores] = useState({ status: 'fechado', lista: [] })
  const [emojisAbertos, setEmojisAbertos] = useState(false)
  const [feedback, setFeedback] = useState({ status: '', message: '' })
  // Números do servidor; mudam com a resposta de curtir/comentar.
  const [contagem, setContagem] = useState(() => ({
    likes: find.likes ?? 0, comentarios: find.commentCount ?? 0, curti: Boolean(find.minhaCurtida),
  }))
  const [curtindo, setCurtindo] = useState(false)
  const commentListRef = useRef(null)
  const commentsToggleRef = useRef(null)

  // Só mostra "more" quando a legenda realmente não cabe em uma linha.
  useLayoutEffect(() => {
    function checkTruncation() {
      const caption = captionRef.current
      if (caption) setIsCaptionTruncated(caption.scrollWidth > caption.clientWidth)
    }

    checkTruncation()
    document.fonts?.ready.then(checkTruncation)
    window.addEventListener('resize', checkTruncation)
    return () => window.removeEventListener('resize', checkTruncation)
  }, [])

  // Ao abrir o painel, o cursor já vai para o campo de comentário.
  useEffect(() => {
    if (isCommentsOpen) document.getElementById(commentInputId)?.focus()
  }, [isCommentsOpen, commentInputId])

  // Abrir o painel pela 1ª vez (ou "Tentar de novo") busca os comentários que já existem.
  function carregarAnteriores() {
    if (!comentariosNaApi) return
    setAnteriores({ status: 'carregando', lista: [] })
    listarComentarios(find.id).then(
      (lista) => setAnteriores({ status: 'pronto', lista: lista ?? [] }),
      () => setAnteriores({ status: 'erro', lista: [] }),
    )
  }

  function alternarComentarios() {
    if (!isCommentsOpen && anteriores.status === 'fechado') carregarAnteriores()
    setIsCommentsOpen(!isCommentsOpen)
  }

  // Ao publicar, a lista rola até o topo, onde o comentário novo foi inserido.
  useEffect(() => {
    const list = commentListRef.current
    if (comments.length > 0 && list) list.scrollTop = 0
  }, [comments])

  function handleCommentChange(event) {
    setCommentText(event.target.value)
    setFeedback({ status: '', message: '' })
  }

  async function handleCommentSubmit(event) {
    event.preventDefault()
    const text = commentText.trim()
    setEmojisAbertos(false)

    if (!text) {
      setFeedback({ status: 'erro', message: 'Escreva um comentário antes de publicar.' })
      return
    }

    // Otimista: entra no topo e o campo limpa na hora; dá para publicar outro em seguida.
    const id = `novo-${++proximoPendente}`
    setComments((atuais) => [{ id, author: meuUsername(), text, pendente: comentariosNaApi }, ...atuais])
    setCommentText('')

    if (!comentariosNaApi) {
      setContagem((atual) => ({ ...atual, comentarios: atual.comentarios + 1 }))
      setFeedback({ status: 'sucesso', message: 'Comentário publicado.' })
      return
    }

    setFeedback({ status: '', message: '' })
    try {
      aplicarDoServidor(await comentarVideo(find.id, text))
      setComments((atuais) => atuais.map((comment) => (comment.id === id ? { ...comment, pendente: false } : comment)))
      setFeedback({ status: 'sucesso', message: 'Comentário publicado.' })
    } catch (erro) {
      // Desfaz: tira o pendente e devolve o texto ao campo (sem apagar o que já foi digitado).
      setComments((atuais) => atuais.filter((comment) => comment.id !== id))
      setCommentText((atual) => (atual.trim() ? `${text} ${atual}` : text))
      setFeedback({ status: 'erro', message: erro?.message || 'Não foi possível publicar o comentário.' })
    }
  }

  function aplicarDoServidor(video) {
    if (!video) return
    aplicarInteracao(video)
    setContagem({ likes: video.likes ?? 0, comentarios: video.commentCount ?? 0, curti: Boolean(video.minhaCurtida) })
  }

  // Curtida otimista: muda na hora e volta atrás se o servidor recusar.
  async function alternarCurtida() {
    if (curtindo) return
    const antes = contagem
    const curtir = !antes.curti
    setContagem({ ...antes, curti: curtir, likes: Math.max(0, antes.likes + (curtir ? 1 : -1)) })
    if (!comentariosNaApi) return
    setCurtindo(true)
    try {
      aplicarDoServidor(await (curtir ? curtirVideo(find.id) : descurtirVideo(find.id)))
    } catch {
      setContagem(antes)
    } finally {
      setCurtindo(false)
    }
  }

  function inserirEmoji(emoji) {
    setCommentText((atual) => `${atual}${emoji}`)
    setFeedback({ status: '', message: '' })
    setEmojisAbertos(false)
    document.getElementById(commentInputId)?.focus()
  }

  // Ao fechar, o foco volta para o botão que abriu o painel.
  function closeComments() {
    setIsCommentsOpen(false)
    commentsToggleRef.current?.focus()
  }

  function handlePanelKeyDown(event) {
    if (event.key !== 'Escape') return
    if (emojisAbertos) setEmojisAbertos(false)
    else closeComments()
  }

  const hasError = feedback.status === 'erro'
  const commentCount = contagem.comentarios
  const likeCount = contagem.likes
  const isLiked = contagem.curti

  return (
    <article
      className="finds-post"
      aria-label={`Vídeo de @${find.author}`}
      data-testid="find"
      data-find-id={find.id}
    >
      <div className={`finds-video${find.midias?.length > 0 ? ' finds-video--player' : ''}`}>
        {find.midias?.length > 0 ? (
          <PlayerVideo find={find} ativo={ativo} onReproduzido={onReproduzido} />
        ) : (
          // Sem arquivo de vídeo: só a capa, sem ação (a legenda logo abaixo a descreve).
          <div className="finds-video-media">
            {/* Fundo desfocado preenche o quadro vertical sem cortar a imagem. */}
            <img className="finds-video-backdrop" src={find.image} alt="" />
            <img className="finds-video-image" src={find.image} alt="" />
          </div>
        )}

        <div className="finds-video-overlay">
          <div className="finds-video-author">
            <span className="finds-author">
              <img className="finds-avatar" src={find.avatar} alt="" width="32" height="32" />
              <span className="finds-post-author">@{find.author}</span>
            </span>
            {community && (
              // Sem role="status"/"alert" aqui: os testes do Finds procuram
              // essas live regions dentro do post para ler o feedback de
              // comentário. O próprio botão comunica o estado via aria-pressed.
              <button
                className={`finds-community${isJoined ? ' finds-community--joined' : ''}`}
                type="button"
                onClick={() => (isJoined ? onLeaveCommunity(community.id) : onJoinCommunity(community.id))}
                aria-pressed={isJoined}
                aria-label={
                  isJoined
                    ? `Sair da comunidade ${community.name}`
                    : `Entrar na comunidade ${community.name}`
                }
                data-testid="acao-comunidade"
                data-community-id={community.id}
              >
                <span aria-hidden="true">{community.icon}</span>
                {isJoined ? `Participando de ${community.name}` : `Entrar em ${community.name}`}
              </button>
            )}
          </div>

          <div className={`finds-caption${isCaptionExpanded ? ' finds-caption--expanded' : ''}`}>
            <p className="finds-caption-text" ref={captionRef}>{find.caption}</p>
            {isCaptionTruncated && !isCaptionExpanded && (
              <button
                className="finds-caption-more"
                type="button"
                onClick={() => setIsCaptionExpanded(true)}
                aria-label="Ver legenda completa"
              >
                mais
              </button>
            )}
          </div>
          <p className="finds-time">{find.postedAt}</p>
          <AvaliacaoEstrelas
            videoId={find.id}
            media={find.mediaAvaliacao ?? null}
            total={find.totalAvaliacoes ?? 0}
            minha={find.minhaAvaliacao ?? null}
            comentario={find.meuComentario ?? null}
            titulo={find.title}
            urlCompartilhar={findShareUrl(find)}
            onAvaliado={aplicarAvaliacao}
          />
        </div>
      </div>

      <div className="finds-actions">
        <button
          className={`finds-action finds-like-action${isLiked ? ' finds-like-action--liked' : ''}`}
          type="button"
          onClick={alternarCurtida}
          aria-label={isLiked ? 'Remover curtida' : 'Curtir'}
          aria-pressed={isLiked}
          data-testid="acao-curtir"
        >
          <ChoosenLikeMark liked={isLiked} />
          <span>{formatCount(likeCount)}</span>
        </button>
        <button
          className={`finds-action${isCommentsOpen ? ' finds-action--active' : ''}`}
          ref={commentsToggleRef}
          type="button"
          onClick={alternarComentarios}
          aria-label="Comentários"
          aria-expanded={isCommentsOpen}
          aria-controls={commentsPanelId}
          data-testid="abrir-comentarios"
        >
          <Icone nome="comentario" tamanho={22} />
          <span>{formatCount(commentCount)}</span>
        </button>
        <button
          className="finds-action"
          type="button"
          onClick={() => onShare(find)}
          aria-label="Compartilhar"
          data-testid="acao-compartilhar"
        >
          <Icone nome="compartilhar" tamanho={22} />
        </button>
        {/* Abre o "Salvar em listas"; marcado quando o vídeo está em alguma lista. */}
        <button
          className={`finds-action${isSaved ? ' finds-action--saved' : ''}`}
          type="button"
          onClick={() => onSave(find)}
          aria-label="Salvar em listas"
          aria-pressed={isSaved}
          aria-haspopup="dialog"
          data-testid="acao-salvar"
        >
          <Icone nome="marcador" tamanho={22} />
        </button>
      </div>

      {isCommentsOpen && (
        <section
          className="finds-comments-panel"
          id={commentsPanelId}
          aria-label="Comentários"
          onKeyDown={handlePanelKeyDown}
        >
          <header className="finds-comments-header">
            <h2>Comentários</h2>
            <button
              className="finds-comments-close"
              type="button"
              onClick={closeComments}
              aria-label="Fechar comentários"
            >
              ✕
            </button>
          </header>

          {/* Só a lista rola; o campo e o botão Post ficam sempre no rodapé do painel. */}
          <div className="finds-comments-body" ref={commentListRef}>
            {anteriores.status === 'carregando' && <p className="finds-comments-estado">Carregando comentários…</p>}
            {anteriores.status === 'erro' && (
              <p className="finds-comments-estado">
                Não foi possível carregar os comentários.{' '}
                <button className="finds-text-button" type="button" onClick={carregarAnteriores}>Tentar de novo</button>
              </p>
            )}
            {anteriores.status === 'pronto' && anteriores.lista.length === 0 && comments.length === 0 && (
              <p className="finds-comments-estado">Ninguém comentou ainda. Seja a primeira pessoa!</p>
            )}
            {comments.length + anteriores.lista.length > 0 && (
              <ul className="finds-comments" data-testid="lista-comentarios">
                {[...comments, ...anteriores.lista].map((comment) => (
                  <li key={comment.id} className={comment.pendente ? 'finds-comment--pendente' : undefined} aria-busy={comment.pendente || undefined}>
                    <span className="finds-comment-author">{comment.author}</span> {comment.text}
                    {comment.postedAt && <small className="finds-comment-time">{comment.postedAt}</small>}
                    {/* Sem role="status": o feedback do post é a única live region dele. */}
                    {comment.pendente && <small className="finds-comment-pendente" data-testid="comentario-pendente">Enviando…</small>}
                    {!comment.pendente && (
                      <a
                        className="finds-comment-whatsapp"
                        href={linkComentarioWhatsApp({
                          autor: comment.author, texto: comment.text, titulo: find.title || find.caption, url: findShareUrl(find),
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Compartilhar no WhatsApp o comentário de ${comment.author}`}
                      >
                        Compartilhar no WhatsApp
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="finds-comments-footer">
            {feedback.message && (
              <p
                id={feedbackId}
                className={`finds-feedback finds-feedback--${feedback.status}`}
                role={hasError ? 'alert' : 'status'}
              >
                {feedback.message}
              </p>
            )}
            {emojisAbertos && (
              <div className="finds-emoji-picker" id={`emojis-${find.id}`} role="group" aria-label="Emojis">
                {EMOJIS.map((emoji) => (
                  <button key={emoji} type="button" onClick={() => inserirEmoji(emoji)} aria-label={`Inserir ${emoji}`}>{emoji}</button>
                ))}
              </div>
            )}
            <form className="finds-comment-form" noValidate onSubmit={handleCommentSubmit}>
              <button
                className="finds-icon-button"
                type="button"
                onClick={() => setEmojisAbertos((aberto) => !aberto)}
                aria-label="Inserir emoji"
                aria-expanded={emojisAbertos}
                aria-controls={`emojis-${find.id}`}
              >
                <Icone nome="emoji" tamanho={22} />
              </button>
              <label className="finds-visually-hidden" htmlFor={commentInputId}>Comentário</label>
              <input
                id={commentInputId}
                name="comentario"
                type="text"
                placeholder="Escreva um comentário..."
                value={commentText}
                onChange={handleCommentChange}
                aria-invalid={hasError}
                aria-describedby={hasError ? feedbackId : undefined}
              />
              <button
                className={`finds-comment-submit${commentText.trim() ? '' : ' finds-comment-submit--idle'}`}
                type="submit"
                data-testid="acao-principal"
              >
                Publicar
              </button>
            </form>
          </div>
        </section>
      )}
    </article>
  )
}

const scrollKeys = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 }

// Permanência mínima para o find contar como visto.
export const MIN_DWELL_MS = 3000

// Teto por visualização individual quando a duração do vídeo não é conhecida
// (finds de exemplo). NÃO é teto do total acumulado por find: o histórico soma
// as visualizações. Com a duração conhecida, o teto é a própria duração, para
// um vídeo assistido inteiro chegar a "assistido" (>= 90%) numa visualização.
export const MAX_ATTRIBUTED_SECONDS = 90

// Função pura exportada daqui porque é parte do contrato do rastreio desta
// tela; o custo é perder fast refresh neste arquivo durante o dev.
// eslint-disable-next-line react-refresh/only-export-components
export function attributedSeconds(dwellMs, durationSeconds) {
  if (!Number.isFinite(dwellMs) || dwellMs < MIN_DWELL_MS) return 0
  const teto = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : MAX_ATTRIBUTED_SECONDS
  return Math.min(Math.round(dwellMs / 1000), teto)
}

// Qual find ocupa a maior parte da viewport. A rolagem nativa continua sendo o
// mecanismo de navegação: o observer apenas observa.
function useFocusedFind(pageRef, findIds) {
  const [focusedId, setFocusedId] = useState(findIds[0] ?? null)

  useEffect(() => {
    // Sem IntersectionObserver o rastreio é desligado em silêncio: a tela
    // continua funcionando, só não registra visualização.
    if (!('IntersectionObserver' in window)) return
    const posts = pageRef.current?.querySelectorAll('[data-find-id]')
    if (!posts || posts.length === 0) return

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
        if (visible) setFocusedId(visible.target.dataset.findId)
      },
      { threshold: [0.25, 0.5, 0.75] },
    )

    posts.forEach((post) => observer.observe(post))
    return () => observer.disconnect()
  }, [pageRef, findIds])

  return focusedId
}

// Na troca de foco, o find anterior é contabilizado se ficou tempo suficiente.
// `reproduzidos` (F5): para find com mídia, conta o tempo reproduzido no player, não a permanência.
function useWatchTracking(focusedId, onFindWatched, durations, reproduzidos, comMidia) {
  const startedAt = useRef(null)
  const previousId = useRef(null)
  // Ref: trocar o mapa de durações não pode refazer os efeitos (contaria a visualização duas vezes).
  const durationsRef = useRef(durations)
  useEffect(() => {
    durationsRef.current = durations
  }, [durations])

  function segundosDe(id, dwellMs) {
    const duracao = durationsRef.current.get(id)
    if (!comMidia.has(id)) return attributedSeconds(dwellMs, duracao)
    const tocados = reproduzidos.current.get(id) ?? 0
    reproduzidos.current.delete(id)
    return Math.floor(Number.isFinite(duracao) && duracao > 0 ? Math.min(tocados, duracao) : tocados)
  }
  const segundosRef = useRef(segundosDe)
  useEffect(() => { segundosRef.current = segundosDe })

  useEffect(() => {
    const now = Date.now()
    const previous = previousId.current

    if (previous !== null && startedAt.current !== null) {
      const seconds = segundosRef.current(previous, now - startedAt.current)
      if (seconds > 0) onFindWatched(previous, seconds)
    }

    previousId.current = focusedId
    startedAt.current = focusedId === null ? null : now
  }, [focusedId, onFindWatched])

  // Fechar a aba (`pagehide`): envia o pendente com keepalive e zera, para o desmontar não repetir.
  useEffect(() => {
    function aoFecharPagina() {
      const id = previousId.current
      if (id === null || startedAt.current === null) return
      const seconds = segundosRef.current(id, Date.now() - startedAt.current)
      startedAt.current = Date.now()
      if (seconds > 0) onFindWatched(id, seconds, { keepalive: true })
    }
    window.addEventListener('pagehide', aoFecharPagina)
    return () => window.removeEventListener('pagehide', aoFecharPagina)
  }, [onFindWatched])

  // Sair da tela de finds também fecha a visualização em andamento.
  useEffect(() => () => {
    if (previousId.current !== null && startedAt.current !== null) {
      const seconds = segundosRef.current(previousId.current, Date.now() - startedAt.current)
      if (seconds > 0) onFindWatched(previousId.current, seconds)
    }
  }, [onFindWatched])
}

function Finds({
  category = null,
  communityId = null,
  niches = [],
  initialFindId = null,
  onFindWatched = () => {},
  onGoHome,
  memberships = [],
  onJoinCommunity = () => {},
  onLeaveCommunity = () => {},
  onOpenCommunity = () => {},
  // Falha ao entrar/sair de uma comunidade (a mudança otimista já foi desfeita).
  communityError = '',
  // Listas do usuário (mesmo contrato do SearchView): o "Salvar" grava nelas.
  lists = [],
  onListsChange = () => {},
}) {
  // Seletor único: categoria, comunidade e nichos em conjunção.
  // `niches` vazio significa "todos" os nichos da comunidade.
  const nicheKey = niches.join('|')
  const visibleFinds = useMemo(
    () => selectFinds({ category, communityId, niches }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [category, communityId, nicheKey],
  )

  const community = communityId === null ? null : findCommunity(communityId)

  const contextTitle = community
    ? community.name
    : category
      ? resolveCategory(category)?.label ?? category
      : 'Todos os vídeos'

  const feedLabel = community
    ? `Vídeos da comunidade ${community.name}`
    : category
      ? `Vídeos da categoria ${category}`
      : 'Vídeos'

  // Com nichos ativos, o vazio é consequência do filtro, não da comunidade.
  const emptyMessage = niches.length > 0
    ? 'Nenhum vídeo encontrado para os nichos selecionados.'
    : community
      ? `Nenhum vídeo encontrado na comunidade ${community.name}.`
      : category
        ? `Nenhum vídeo encontrado na categoria "${category}".`
        : 'Nenhum vídeo encontrado.'

  const joinedIds = new Set(memberships.map((membership) => membership.id))
  const saved = new Set(lists.flatMap((list) => list.videoIds))
  // Vídeo com o diálogo "Salvar em listas" aberto ({ id, title }).
  const [savingVideo, setSavingVideo] = useState(null)
  const relatedCommunities = useMemo(
    () => relatedTo(visibleFinds, { community, category }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [category, community?.category, visibleFinds],
  )

  // Aviso de rodapé do feed (ex.: link copiado). Fica fora dos posts: os testes
  // do Finds procuram as live regions de comentário dentro de cada post.
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3000)
    return () => clearTimeout(timer)
  }, [notice])

  async function handleShare(find) {
    const url = findShareUrl(find)
    try {
      await navigator.clipboard.writeText(url)
      setNotice('Link do vídeo copiado.')
    } catch {
      // Sem permissão de área de transferência: mostra o link para copiar à mão.
      setNotice(`Copie o link do vídeo: ${url}`)
    }
  }
  const pageRef = useRef(null)

  // Identidade estável enquanto o feed não muda, para o observer não ser
  // recriado a cada pintura.
  const findIds = useMemo(() => visibleFinds.map((find) => find.id), [visibleFinds])
  const durations = useMemo(() => new Map(visibleFinds.map((find) => [find.id, find.duration])), [visibleFinds])
  const focusedId = useFocusedFind(pageRef, findIds)
  // Segundos reproduzidos por find com mídia, desde a última visualização registrada.
  const reproduzidos = useRef(new Map())
  const comMidia = useMemo(() => new Set(visibleFinds.filter((f) => f.midias?.length > 0).map((f) => f.id)), [visibleFinds])
  const somarReproduzido = useCallback((id, delta) => {
    reproduzidos.current.set(id, (reproduzidos.current.get(id) ?? 0) + delta)
  }, [])
  useWatchTracking(focusedId, onFindWatched, durations, reproduzidos, comMidia)

  // Abertura por find específico: o feed já nasce posicionado nele, antes da
  // primeira pintura, para não aparecer um salto de rolagem.
  useLayoutEffect(() => {
    if (!initialFindId) return

    const selector = `[data-find-id="${CSS?.escape ? CSS.escape(initialFindId) : initialFindId}"]`
    const target = pageRef.current?.querySelector(selector)
    target?.scrollIntoView({ block: 'start' })
  }, [initialFindId, visibleFinds])

  // Sem onGoHome (tela aberta isolada), o link "/" recarrega a página inicial.
  function handleGoHome(event) {
    if (!onGoHome) return
    event.preventDefault()
    onGoHome()
  }

  // Setas/PageUp/PageDown passam de vídeo, como no Shorts e no TikTok.
  useEffect(() => {
    function handleKeyDown(event) {
      const direction = scrollKeys[event.key]
      const isTyping = event.target.matches?.('input, textarea')
      const post = pageRef.current?.querySelector('.finds-post')
      if (!direction || isTyping || !post) return

      event.preventDefault()
      pageRef.current.scrollBy({ top: direction * post.offsetHeight, behavior: 'smooth' })
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  return (
    <div className="finds-page" ref={pageRef}>
      <div className="finds-rail">
        <a
          className="finds-brand"
          href="/"
          onClick={handleGoHome}
          aria-label="Choosen - voltar para a página inicial"
        >
          <img src={logoMark} alt="" width="40" height="40" />
          <span className="finds-brand-copy">
            <span className="finds-brand-name">Choosen</span>
            <span className="finds-brand-back" aria-hidden="true">
              <Icone nome="voltar" tamanho={13} /> Voltar ao início
            </span>
          </span>
        </a>

        {/* Contexto do feed: o que está sendo assistido e como navegar. */}
        <section className="finds-context" aria-label="Sobre este feed">
          <p className="finds-context-eyebrow">Você está assistindo</p>
          <p className="finds-context-title">
            {community && <span aria-hidden="true">{community.icon}</span>}
            {contextTitle}
          </p>
          {community?.description && <p className="finds-context-description">{community.description}</p>}
          <p className="finds-context-count">
            {visibleFinds.length} {visibleFinds.length === 1 ? 'vídeo' : 'vídeos'}
            {niches.length > 0 && ' nos nichos escolhidos'}
          </p>
        </section>

        <p className="finds-hint">
          <Icone nome="teclado" tamanho={18} />
          <span>Use <kbd>↑</kbd> <kbd>↓</kbd> para trocar de vídeo.</span>
        </p>
      </div>

      <main className="finds-feed" aria-label={feedLabel}>
        {visibleFinds.length === 0 ? (
          <p className="finds-empty" role="status">
            {emptyMessage}
          </p>
        ) : (
          visibleFinds.map((find) => (
            <FindPost
              key={find.id}
              find={find}
              community={findCommunity(find.communityId)}
              isJoined={joinedIds.has(find.communityId)}
              onJoinCommunity={onJoinCommunity}
              onLeaveCommunity={onLeaveCommunity}
              isSaved={saved.has(find.id)}
              onSave={() => setSavingVideo({ id: find.id, title: find.title || find.caption })}
              onShare={handleShare}
              ativo={focusedId === find.id}
              onReproduzido={somarReproduzido}
            />
          ))
        )}
      </main>

      <p className="finds-notice" role="status" data-testid="aviso-finds">{communityError || notice}</p>

      {savingVideo && (
        <SaveVideoDialog
          video={savingVideo}
          lists={lists}
          onListsChange={onListsChange}
          onSaved={(aviso) => { setNotice(aviso); setSavingVideo(null) }}
          onClose={() => setSavingVideo(null)}
        />
      )}

      <aside className="finds-side">
        <section className="finds-community-suggestions" aria-labelledby="related-communities-title">
          <p className="finds-side-eyebrow">EXPLORE TAMBÉM</p>
          <h2 id="related-communities-title">Comunidades relacionadas</h2>
          <p className="finds-side-intro">Descubra outras comunidades de vídeos curtos escolhidas para você.</p>

          {relatedCommunities.length > 0 ? (
            <ul>
              {relatedCommunities.map((candidate) => {
                const isJoined = joinedIds.has(candidate.id)

                return (
                <li key={candidate.id}>
                  <article className={`finds-community-card finds-community-card--${candidate.tone}`}>
                  {/* O card abre a comunidade; participar é o botão separado abaixo. */}
                  <button
                    className="finds-community-card-main"
                    type="button"
                    onClick={() => onOpenCommunity(candidate.id)}
                    aria-label={`Abrir a comunidade ${candidate.name}`}
                  >
                    <span className="finds-community-card-icon" aria-hidden="true">{candidate.icon}</span>
                    <span className="finds-community-card-copy">
                      <strong>{candidate.name}</strong>
                      <small>{candidate.description}</small>
                      <small>{candidate.memberCount.toLocaleString('pt-BR')} membros</small>
                    </span>
                  </button>
                  <button
                    className={`finds-community-membership${isJoined ? ' finds-community-membership--joined' : ''}`}
                    type="button"
                    onClick={() => (isJoined ? onLeaveCommunity(candidate.id) : onJoinCommunity(candidate.id))}
                    aria-pressed={isJoined}
                    aria-label={`Participar de ${candidate.name}`}
                  >
                    {isJoined ? 'Participando' : 'Participar'}
                  </button>
                  </article>
                </li>
                )
              })}
            </ul>
          ) : (
            <p className="finds-side-empty">Você já está explorando todas as comunidades disponíveis.</p>
          )}
        </section>
      </aside>
    </div>
  )
}

export default Finds
