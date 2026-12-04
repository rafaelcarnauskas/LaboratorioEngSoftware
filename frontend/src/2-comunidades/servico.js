import { getToken } from '../1-autenticacao/modelo/session.js'

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

// O backend grátis do Render pode levar ~50 s para acordar; 8 s fazia o catálogo cair nos dados de exemplo.
const TEMPO_LIMITE_MS = 30_000

// Nos testes as participações ficam só no navegador (sem rede).
const emTeste = () => import.meta.env.MODE === 'test'

// Chamada de participação com prazo. O usuário vem do token, nunca do corpo.
async function chamarParticipacao(caminho, method, mensagemPadrao) {
  const token = getToken()
  const controle = new AbortController()
  const prazo = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS)
  try {
    let response
    try {
      response = await fetch(`${API_URL}/api/v1${caminho}`, {
        method,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: controle.signal,
      })
    } catch {
      throw new Error('Sem conexão com o servidor. Tente de novo em instantes.')
    }
    const body = await response.json().catch(() => null)
    if (!response.ok) {
      // `detail` do back já é uma frase para a pessoa (ex.: "Comunidade não encontrada.").
      throw new Error(response.status < 500 && typeof body?.detail === 'string' ? body.detail : mensagemPadrao)
    }
    return body
  } finally {
    clearTimeout(prazo)
  }
}

// `POST /comunidades/{id}/participar`: devolve `quantidade_membros` atualizada.
export async function participarNaComunidade(comunidadeId) {
  if (emTeste()) return { comunidade_id: comunidadeId, participou_agora: true }
  return chamarParticipacao(`/comunidades/${encodeURIComponent(comunidadeId)}/participar`, 'POST',
    'Não foi possível entrar na comunidade. Tente de novo.')
}

// `DELETE /comunidades/{id}/participar`: devolve `quantidade_membros` atualizada.
export async function sairDaComunidade(comunidadeId) {
  if (emTeste()) return { comunidade_id: comunidadeId, participou_agora: false }
  return chamarParticipacao(`/comunidades/${encodeURIComponent(comunidadeId)}/participar`, 'DELETE',
    'Não foi possível sair da comunidade. Tente de novo.')
}

// `GET /comunidades/minhas`: `[{ comunidade_id, entrou_em }]` de quem está logado.
export async function minhasComunidades() {
  if (emTeste()) return []
  return chamarParticipacao('/comunidades/minhas', 'GET', 'Não foi possível carregar suas comunidades.')
}

// Catálogo de comunidades em `GET /api/v1/comunidades` (exige sessão).
export async function buscarComunidades() {
  const token = getToken()
  const controle = new AbortController()
  const prazo = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS)
  try {
    const response = await fetch(`${API_URL}/api/v1/comunidades`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: controle.signal,
    })
    if (!response.ok) throw new Error(`GET /comunidades respondeu ${response.status}`)
    return await response.json()
  } finally {
    clearTimeout(prazo)
  }
}

// Comunidade da API → formato usado pelas telas. Ícone, cor e categoria da Home
// são de apresentação e não existem no banco: vêm da comunidade de exemplo com o
// mesmo id ou, se não houver, de `padrao`.
export function paraComunidade(comunidade, local = null, padrao = {}) {
  return {
    id: comunidade.id,
    name: comunidade.nome,
    description: comunidade.descricao,
    icon: local?.icon ?? padrao.icon ?? '👥',
    tone: local?.tone ?? padrao.tone ?? 'teal',
    category: local?.category ?? padrao.category ?? null,
    memberCount: comunidade.quantidade_membros,
    niches: (comunidade.nichos ?? []).map((nicho) => ({ id: nicho.id, label: nicho.nome })),
  }
}

// Criação e edição de comunidades (só o administrador do sistema).
// `nichos` é a lista de nomes; o backend gera os ids e mantém os que já existiam.
async function enviarComunidade(caminho, method, { nome, descricao, nichos }) {
  const token = getToken()
  let response
  try {
    response = await fetch(`${API_URL}/api/v1${caminho}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ nome, descricao, nichos }),
    })
  } catch {
    throw new Error('Não foi possível conectar ao servidor. Tente novamente.')
  }
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    const detalhe = typeof body?.detail === 'string' ? body.detail : body?.error?.fields?.[0]?.message ?? body?.error?.message
    throw new Error(detalhe ?? 'Não foi possível salvar a comunidade.')
  }
  return body
}

export const criarComunidade = (dados) => enviarComunidade('/comunidades', 'POST', dados)
export const editarComunidade = (id, dados) => enviarComunidade(`/comunidades/${encodeURIComponent(id)}`, 'PUT', dados)

// Saúde da API para a Administração do sistema: responde? em quantos ms?
export async function medirSaude() {
  const inicio = performance.now()
  try {
    const response = await fetch(`${API_URL}/api/v1/health`, { cache: 'no-store' })
    return { ok: response.ok, ms: Math.round(performance.now() - inicio) }
  } catch {
    return { ok: false, ms: null }
  }
}
