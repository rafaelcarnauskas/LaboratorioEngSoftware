import { useEffect, useState } from 'react'

const MENSAGEM_OFFLINE = 'Você está off-line — só os downloads tocam.'
const DURACAO_VOLTOU_MS = 5000

function mensagemVoltou(enviadas) {
  if (!enviadas) return 'Conexão restabelecida.'
  return `Conexão restabelecida — ${enviadas} ${enviadas === 1 ? 'visualização enviada' : 'visualizações enviadas'}.`
}

// Faixa de aviso de rede (F5): aparece ao cair a conexão e, por alguns segundos, quando ela volta.
// `aoVoltar()` envia a fila off-line e resolve com quantas visualizações saíram.
export default function FaixaConexao({ aoVoltar = null }) {
  const [estado, setEstado] = useState(() => (navigator.onLine === false ? 'offline' : 'online'))
  const [enviadas, setEnviadas] = useState(0)

  useEffect(() => {
    let vivo = true
    const enviar = () => aoVoltar?.().then((n) => { if (vivo) setEnviadas(n) }, () => {})
    const aoCair = () => setEstado('offline')
    const aoReconectar = () => {
      setEnviadas(0)
      setEstado('voltou')
      enviar()
    }
    // Ao abrir já on-line, a fila que sobrou de outra sessão sai em silêncio.
    if (navigator.onLine !== false) aoVoltar?.().catch(() => {})
    window.addEventListener('offline', aoCair)
    window.addEventListener('online', aoReconectar)
    return () => {
      vivo = false
      window.removeEventListener('offline', aoCair)
      window.removeEventListener('online', aoReconectar)
    }
  }, [aoVoltar])

  useEffect(() => {
    if (estado !== 'voltou') return
    const timer = setTimeout(() => setEstado('online'), DURACAO_VOLTOU_MS)
    return () => clearTimeout(timer)
  }, [estado, enviadas])

  return (
    <p className={`faixa-conexao faixa-conexao--${estado}`} role="status" data-testid="faixa-conexao">
      {estado === 'offline' ? MENSAGEM_OFFLINE : estado === 'voltou' ? mensagemVoltou(enviadas) : ''}
    </p>
  )
}
