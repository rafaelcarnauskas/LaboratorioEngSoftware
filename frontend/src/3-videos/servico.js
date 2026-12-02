// Serviço de Vídeos no frontend: lê o catálogo em `GET /api/v1/videos`.
import { avatarGerado, capaGerada, resolverImagem } from '../app/imagensCatalogo'
import { getToken } from '../1-autenticacao/modelo/session.js'

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'
const TEMPO_LIMITE_MS = 8000
// Importar/exportar movem arquivos de até 2 MB.
export const PRAZO_ARQUIVO_MS = 60_000

function cabecalhos(extra = {}) {
  const token = getToken()
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra }
}

// Erro com `status` (403 = sem permissão). Mensagem: `detail` das rotas de vídeo ou o
// envelope global `{error: {message, fields}}` (401, 422 de validação).
function mensagemDoErro(body) {
  if (typeof body?.detail === 'string') return body.detail
  return body?.error?.fields?.[0]?.message ?? body?.error?.message ?? null
}

async function falhar(response, rotulo) {
  const body = await response.json().catch(() => null)
  const erro = new Error(mensagemDoErro(body) ?? `${rotulo} respondeu ${response.status}`)
  erro.status = response.status
  erro.campos = Array.isArray(body?.error?.fields) ? body.error.fields : []
  throw erro
}

// O prazo cobre também a leitura do corpo (o abort fica armado até o json/blob terminar).
async function chamar(caminho, { method = 'GET', body, resposta = 'json', prazoMs = TEMPO_LIMITE_MS } = {}) {
  const controle = new AbortController()
  const prazo = setTimeout(() => controle.abort(), prazoMs)
  try {
    const ehForm = body instanceof FormData
    const response = await fetch(`${API_URL}/api/v1${caminho}`, {
      method,
      signal: controle.signal,
      headers: cabecalhos(body === undefined || ehForm ? {} : { 'Content-Type': 'application/json' }),
      ...(body === undefined ? {} : { body: ehForm ? body : JSON.stringify(body) }),
    })
    if (!response.ok) await falhar(response, `${method} ${caminho}`)
    if (response.status === 204) return null
    return resposta === 'blob' ? await response.blob() : await response.json()
  } catch (erro) {
    if (erro?.name === 'AbortError') throw new Error('A operação demorou demais. Tente de novo.', { cause: erro })
    throw erro
  } finally {
    clearTimeout(prazo)
  }
}

// O token vai junto para o back preencher `minhaAvaliacao`.
export const buscarVideos = () => chamar('/videos')

// ordenar: 'avaliacao' | undefined; notaMinima: 1..5 | undefined
export function listarVideos({ ordenar, notaMinima } = {}) {
  const params = new URLSearchParams()
  if (ordenar) params.set('ordenar', ordenar)
  if (notaMinima) params.set('notaMinima', String(notaMinima))
  const query = params.toString()
  return chamar(`/videos${query ? `?${query}` : ''}`)
}

const caminhoVideo = (id) => `/videos/${encodeURIComponent(id)}`

export const avaliarVideo = (id, nota, comentario) =>
  chamar(`${caminhoVideo(id)}/avaliacao`, { method: 'PUT', body: comentario ? { nota, comentario } : { nota } })

export const removerAvaliacao = (id) => chamar(`${caminhoVideo(id)}/avaliacao`, { method: 'DELETE' })

export const minhasAvaliacoes = () => chamar('/videos/avaliacoes/minhas')

// Gestão do banco de vídeos (só administrador; 403 para os demais).
export const criarVideo = (campos) => chamar('/videos', { method: 'POST', body: campos })

export const editarVideo = (id, campos) => chamar(caminhoVideo(id), { method: 'PATCH', body: campos })

export const removerVideo = (id) => chamar(caminhoVideo(id), { method: 'DELETE' })

export const exportarVideos = (formato) =>
  chamar(`/videos/exportar?formato=${formato}`, { resposta: 'blob', prazoMs: PRAZO_ARQUIVO_MS })

export function importarVideos(arquivo) {
  const form = new FormData()
  form.append('arquivo', arquivo)
  return chamar('/videos/importar', { method: 'POST', body: form, prazoMs: PRAZO_ARQUIVO_MS })
}

// Vídeo da API → formato de find usado pelas telas. `local` é o find de
// exemplo com o mesmo id, se existir: dele vêm as imagens importadas quando o
// caminho do backend não resolve.
export function paraFind(video, local = null) {
  const author = video.author || local?.author || 'choosen'
  return {
    id: video.id,
    title: video.title,
    category: video.category,
    communityId: video.communityId,
    nicheId: video.nicheId ?? null,
    author,
    avatar: resolverImagem(video.avatar) ?? local?.avatar ?? avatarGerado(author),
    image: resolverImagem(video.image) ?? local?.image ?? capaGerada(video.title),
    caption: video.caption,
    likes: video.likes,
    commentCount: video.commentCount,
    postedAt: video.postedAt,
    duration: video.duration,
    mediaUrl: video.mediaUrl ?? null,
    // Arquivos do backend (F5): a URL vem relativa à API.
    midias: (video.midias ?? []).map((m) => ({ ...m, url: `${API_URL}${m.url}` })),
    mediaAvaliacao: video.mediaAvaliacao ?? null,
    totalAvaliacoes: video.totalAvaliacoes ?? 0,
    minhaAvaliacao: video.minhaAvaliacao ?? null,
    meuComentario: video.meuComentario ?? null,
  }
}

// Banda medida uma vez por sessão: 256 KB do 360p, sem cache.
let bandaMedida = null
export function medirBanda(url) {
  if (!bandaMedida) {
    const inicio = performance.now()
    bandaMedida = fetch(url, { headers: { Range: 'bytes=0-262143' }, cache: 'no-store' })
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((corpo) => (corpo.byteLength * 8) / 1e6 / Math.max((performance.now() - inicio) / 1000, 0.001))
      .catch(() => null)
  }
  return bandaMedida
}
