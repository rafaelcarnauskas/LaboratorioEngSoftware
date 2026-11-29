// Fila de visualizações feitas sem rede (F5), uma por usuário no localStorage.
// Ao voltar a rede, só a fila do usuário logado é enviada, e cada item sai só depois de um 2xx.
// Limitação: se o 2xx se perder no caminho, o item é reenviado (duplica a visualização).

const prefixo = 'choosen.fila-offline.v1.'

const chave = (usuarioId) => `${prefixo}${usuarioId}`

export function pendentes(usuarioId) {
  if (!usuarioId) return []
  try {
    const itens = JSON.parse(localStorage.getItem(chave(usuarioId)) ?? '[]')
    return Array.isArray(itens) ? itens : []
  } catch {
    return []
  }
}

function gravar(usuarioId, itens) {
  try {
    if (itens.length === 0) localStorage.removeItem(chave(usuarioId))
    else localStorage.setItem(chave(usuarioId), JSON.stringify(itens))
    return true
  } catch {
    return false
  }
}

export function enfileirar(usuarioId, { findId, seconds, watchedAt }) {
  if (!usuarioId) return false
  const item = { id: `${watchedAt}-${findId}-${Math.random().toString(36).slice(2, 8)}`, findId, seconds, watchedAt }
  return gravar(usuarioId, [...pendentes(usuarioId), item])
}

// `enviar(item)` resolve no 2xx e rejeita no erro; para na primeira falha. Devolve quantos saíram.
export async function enviarFila(usuarioId, enviar) {
  let enviados = 0
  for (const item of pendentes(usuarioId)) {
    try {
      await enviar(item)
    } catch {
      break
    }
    gravar(usuarioId, pendentes(usuarioId).filter((outro) => outro.id !== item.id))
    enviados += 1
  }
  return enviados
}

// Falha de rede (fetch rejeita com TypeError) vai para a fila; erro HTTP não.
export const ehFalhaDeRede = (erro) => erro instanceof TypeError
