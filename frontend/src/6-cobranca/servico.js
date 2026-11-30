// Serviço de Cobrança no frontend (backend/app/cobranca): consumo, faturas e pagamento simulado.
import { getToken } from '../1-autenticacao/modelo/session.js'

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

// Erro com `status`; mensagem = `detail` do back (ou o envelope global `{error: {message}}`).
async function chamar(caminho, { method = 'GET', body, resposta = 'json' } = {}) {
  const token = getToken()
  const response = await fetch(`${API_URL}/api/v1/cobranca${caminho}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const corpo = await response.json().catch(() => null)
    const erro = new Error((typeof corpo?.detail === 'string' && corpo.detail) || corpo?.error?.message
      || `A cobrança respondeu ${response.status}.`)
    erro.status = response.status
    throw erro
  }
  return resposta === 'blob' ? response.blob() : response.json()
}

export const carregarConsumo = () => chamar('/consumo')
export const listarFaturas = () => chamar('/faturas')
// Só administrador do sistema (403 para os demais).
export const carregarCaixaDeSaida = () => chamar('/caixa-de-saida')
export const fecharFatura = () => chamar('/faturas', { method: 'POST' })

const caminhoFatura = (id) => `/faturas/${encodeURIComponent(id)}`

export const carregarFatura = (id) => chamar(caminhoFatura(id))
export const pagarFatura = (id, forma) => chamar(`${caminhoFatura(id)}/pagamento`, { method: 'POST', body: { forma } })
export const enviarFaturaPorEmail = (id) => chamar(`${caminhoFatura(id)}/email`, { method: 'POST' })
// O SVG exige Bearer: vem como blob e a tela mostra por objectURL.
export const carregarQrPix = (id) => chamar(`${caminhoFatura(id)}/pix.svg`, { resposta: 'blob' })

export const reais = (centavos) => `R$ ${Math.floor(centavos / 100)},${String(centavos % 100).padStart(2, '0')}`
