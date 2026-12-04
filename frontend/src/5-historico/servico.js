// Comunicação com o Serviço de Histórico e o Serviço de Tempo de Uso (backend/app/historico).
import { getSession, getToken } from '../1-autenticacao/modelo/session.js'
import { ehFalhaDeRede, enfileirar, enviarFila } from './modelo/filaOffline'

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

// Nos testes os hooks ficam só no localStorage.
export const apiAtiva = import.meta.env.MODE !== 'test'

export const erroApi = 'Não foi possível falar com o servidor. Sua atividade fica salva só neste navegador.'

async function chamar(usuario, caminho, opcoes = {}) {
  const token = getToken()
  const response = await fetch(`${API_URL}/api/v1${caminho}`, {
    ...opcoes,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...opcoes.headers,
    },
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.status === 204 ? null : response.json()
}

export const carregarHistorico = (usuario) => chamar(usuario, '/historico/recentes?limite=100')

// Todas as entradas (uma por vídeo e dia): `/historico/recentes` traz um item por
// vídeo e perderia o tempo dos outros dias.
export const carregarVisualizacoes = (limite = 100) => chamar(null, `/historico/visualizacoes?limite=${limite}`)

export const registrarVisualizacao = (usuario, { findId, seconds, watchedAt }, { keepalive = false } = {}) =>
  chamar(usuario, '/historico/visualizacoes', { method: 'POST', keepalive, body: JSON.stringify({ findId, seconds, watchedAt }) })

export const limparHistorico = (usuario) => chamar(usuario, '/historico', { method: 'DELETE' })

export const carregarPreferencias = (usuario) => chamar(usuario, '/tempo/preferencias')

export const salvarPreferencias = (usuario, settings) =>
  chamar(usuario, '/tempo/preferencias', { method: 'PUT', body: JSON.stringify(settings) })

export const carregarCategoriasPreferidas = () => chamar(null, '/historico/preferencias/categorias')

export const carregarResumoTempo = () => chamar(null, '/tempo/resumo')

export const carregarRecomendados = (limite = 10) => chamar(null, `/historico/recomendados?limite=${limite}`)

// Posição de reprodução (F5). GET: 404 = sem posição (null). PUT: 200 ou 204 (passou de 90 %, apagada).
export async function carregarPosicao(videoId) {
  const token = getToken()
  const response = await fetch(`${API_URL}/api/v1/historico/posicoes/${encodeURIComponent(videoId)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

// `keepalive`: o PUT sobrevive à saída da tela/página.
export function salvarPosicao(videoId, segundos, { keepalive = false } = {}) {
  const token = getToken()
  if (!token) return Promise.resolve(false)
  return fetch(`${API_URL}/api/v1/historico/posicoes/${encodeURIComponent(videoId)}`, {
    method: 'PUT',
    keepalive,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ segundos: Math.floor(segundos) }),
  }).then((r) => r.ok, () => false)
}

// Sem rede (ou com o fetch falhando por rede), a visualização vai para a fila do usuário logado.
export async function registrarOuEnfileirar(item, opcoes = {}) {
  const usuarioId = getSession()?.user?.id
  if (navigator.onLine === false && enfileirar(usuarioId, item)) return 'fila'
  try {
    await registrarVisualizacao(usuarioId, item, opcoes)
    return 'enviada'
  } catch (erro) {
    if (ehFalhaDeRede(erro) && enfileirar(usuarioId, item)) return 'fila'
    throw erro
  }
}

// Envia só a fila do usuário logado; devolve quantas visualizações saíram.
// Trava de módulo: montagens repetidas da faixa e o evento `online` reaproveitam o mesmo envio
// (sem ela, o mesmo item saía duas vezes).
let enviando = null
export function enviarFilaDoLogado() {
  const usuarioId = getSession()?.user?.id
  enviando ??= enviarFila(usuarioId, (item) => registrarVisualizacao(usuarioId, item)).finally(() => {
    enviando = null
  })
  return enviando
}
