// Regras puras do player (F5): qualidade pela banda, fonte do vídeo, tempo reproduzido e retomada.

export const QUALIDADES = [360, 720]
// Abaixo disto (medido ou pista do navegador) o Auto cai para 360p. A medição inclui a
// latência até o servidor (EUA), então sai mais baixa que a banda real: o limiar é folgado.
export const LIMIAR_720_MBPS = 1.5
// Delta de `timeupdate` acima disto é pulo (seek), não reprodução.
export const MAX_DELTA_S = 1.5
export const CHAVE_QUALIDADE = 'choosen.qualidade' // 'auto' | '360' | '720'

// manual vence; senão a medição; o `downlink` do navegador só serve de pista quando não há medição.
// Sem nenhuma das duas, a melhor qualidade disponível (720p).
export function escolherQualidade({ manual = 'auto', downlinkMbps = null, medidoMbps = null, disponiveis = QUALIDADES } = {}) {
  const lista = [...disponiveis].sort((a, b) => a - b)
  if (lista.length === 0) return null
  const pedida = Number(manual)
  if (lista.includes(pedida)) return pedida
  const banda = Number.isFinite(medidoMbps) ? medidoMbps : Number.isFinite(downlinkMbps) ? downlinkMbps : null
  const alvo = banda !== null && banda < LIMIAR_720_MBPS ? 360 : 720
  return [...lista].reverse().find((q) => q <= alvo) ?? lista[0]
}

// `midias` (arquivos do backend) têm precedência sobre `mediaUrl` (link externo da F2).
export function fonteDoVideo(find, q) {
  const midias = find?.midias ?? []
  if (midias.length > 0) return (midias.find((m) => m.q === q) ?? midias[0]).url
  return find?.mediaUrl ?? null
}

// Soma só os avanços normais de `timeupdate` (0 < delta ≤ 1,5 s) com o vídeo tocando; teto na duração.
export function acumularReproducao({ ultimo = null, total = 0 }, tempoAtual, duracao) {
  const delta = ultimo === null ? 0 : tempoAtual - ultimo
  const soma = delta > 0 && delta <= MAX_DELTA_S ? total + delta : total
  const teto = Number.isFinite(duracao) && duracao > 0 ? duracao : Infinity
  return { ultimo: tempoAtual, total: Math.min(soma, teto) }
}

export function deveOferecerRetomada(posicao, duracao) {
  return Number.isFinite(posicao) && Number.isFinite(duracao) && posicao >= 5 && posicao <= duracao - 10
}

export function formatarTempo(segundos) {
  const s = Math.max(0, Math.floor(segundos))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
