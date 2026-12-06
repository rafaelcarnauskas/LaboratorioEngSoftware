// Serviço de Vídeos no frontend: lê o catálogo em `GET /api/v1/videos`.
import { avatarGerado, capaGerada, resolverImagem } from '../app/imagensCatalogo'
import { getToken } from '../1-autenticacao/modelo/session.js'

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'
const TEMPO_LIMITE_MS = 8000
// Catálogo: o backend grátis do Render pode levar ~50 s para acordar; com 8 s a Home e o Finds caíam nos dados de exemplo.
export const PRAZO_CATALOGO_MS = 30_000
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
export const buscarVideos = () => chamar('/videos', { prazoMs: PRAZO_CATALOGO_MS })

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

// Comentários do vídeo: lista (mais recentes primeiro) e publicação.
export const listarComentarios = (id) => chamar(`${caminhoVideo(id)}/comentarios`)
export const comentarVideo = (id, texto) => chamar(`${caminhoVideo(id)}/comentarios`, { method: 'POST', body: { text: texto }, prazoMs: PRAZO_CATALOGO_MS })

// Curtida do usuário logado; as duas devolvem o vídeo com `likes` e `minhaCurtida` atuais.
export const curtirVideo = (id) => chamar(`${caminhoVideo(id)}/curtida`, { method: 'PUT', prazoMs: PRAZO_CATALOGO_MS })
export const descurtirVideo = (id) => chamar(`${caminhoVideo(id)}/curtida`, { method: 'DELETE', prazoMs: PRAZO_CATALOGO_MS })

// Nos testes de unidade não há back: o painel de comentários funciona só na memória.
export const comentariosNaApi = import.meta.env.MODE !== 'test'

// Gestão do banco de vídeos (administrador; editar/remover também pelo autor do vídeo).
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

// Envio de vídeo por qualquer usuário logado. XHR (e não fetch) para ter o progresso do upload;
// `aoProgredir(fracao)` vai de 0 a 1 e, no 1, o servidor ainda converte o vídeo.
// O servidor responde assim que recebe o arquivo (202, envio "processando") e converte numa fila:
// 5 min de vídeo levam bem mais que um pedido HTTP aguenta no plano grátis. Aqui a promessa só
// resolve com o vídeo publicado, consultando o envio a cada `intervaloMs` (isso também mantém o
// servidor acordado). `sinal` (AbortSignal) para de consultar, ex.: ao sair da tela.
export const INTERVALO_ENVIO_MS = 4000
const FALHAS_SEGUIDAS_MAX = 15 // ~1 min sem resposta (rede caiu, servidor acordando) antes de desistir

export const consultarEnvio = (id) => chamar(`/videos/envios/${encodeURIComponent(id)}`, { prazoMs: PRAZO_CATALOGO_MS })

export async function enviarVideo(arquivo, campos, aoProgredir = () => {}, { intervaloMs = INTERVALO_ENVIO_MS, sinal } = {}) {
  const envio = await subirArquivo(arquivo, campos, aoProgredir)
  if (!envio || !('status' in envio)) return envio // servidor antigo: já devolvia o vídeo pronto
  return aguardarConversao(envio, intervaloMs, sinal)
}

function subirArquivo(arquivo, campos, aoProgredir) {
  const form = new FormData()
  Object.entries(campos).forEach(([nome, valor]) => { if (valor) form.append(nome, valor) })
  form.append('arquivo', arquivo)
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${API_URL}/api/v1/videos/enviar`)
    Object.entries(cabecalhos()).forEach(([nome, valor]) => xhr.setRequestHeader(nome, valor))
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) aoProgredir(e.loaded / e.total) }
    xhr.onload = () => {
      let body = null
      try { body = JSON.parse(xhr.responseText) } catch { /* corpo vazio */ }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body)
      const erro = new Error(mensagemDoErro(body) ?? `Envio respondeu ${xhr.status}`)
      erro.status = xhr.status
      reject(erro)
    }
    xhr.onerror = () => reject(new Error('Sem conexão com o servidor.'))
    xhr.send(form)
  })
}

function esperar(ms, sinal) {
  return new Promise((resolve, reject) => {
    if (sinal?.aborted) return reject(new DOMException('Envio deixado de lado', 'AbortError'))
    const timer = setTimeout(resolve, ms)
    sinal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(new DOMException('Envio deixado de lado', 'AbortError'))
    }, { once: true })
  })
}

async function aguardarConversao(envio, intervaloMs, sinal) {
  let atual = envio
  let falhas = 0
  while (atual.status === 'processando') {
    await esperar(intervaloMs, sinal)
    try {
      atual = await consultarEnvio(envio.id)
      falhas = 0
    } catch (erro) {
      if (erro.status === 404) throw new Error('O servidor reiniciou durante a conversão e o envio se perdeu. Envie o vídeo de novo.', { cause: erro })
      if (erro.status || ++falhas >= FALHAS_SEGUIDAS_MAX) throw erro
    }
  }
  if (atual.status === 'falhou') throw new Error(atual.erro || 'Não foi possível converter o vídeo.')
  return atual.video
}

export const meusVideos = () => chamar('/videos/meus')

// Caminho do backend (`/api/...`, ex.: capa do vídeo enviado) vira URL absoluta da API.
const daApi = (caminho) => (typeof caminho === 'string' && caminho.startsWith('/api/') ? `${API_URL}${caminho}` : caminho)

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
    image: resolverImagem(daApi(video.image)) ?? local?.image ?? capaGerada(video.title),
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
    minhaCurtida: video.minhaCurtida ?? false,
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
