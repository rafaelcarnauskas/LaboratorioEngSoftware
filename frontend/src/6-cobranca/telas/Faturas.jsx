import { useCallback, useEffect, useState } from 'react'
import {
  carregarConsumo, carregarFatura, carregarQrPix, enviarFaturaPorEmail, fecharFatura, listarFaturas, pagarFatura, reais,
} from '../servico'
import '../../3-videos/telas/GestaoVideos.css'
import './Faturas.css'

function Itens({ itens, minutos, servicoCentavos, totalCentavos }) {
  return (
    <>
      <table className="faturas-tabela">
        <thead><tr><th>Vídeo</th><th>Assistido</th><th>Classe</th><th>Valor</th></tr></thead>
        <tbody>
          {itens.map((i) => (
            <tr key={i.videoId}><td>{i.titulo}</td><td>{i.segundos} s</td><td>{i.classe}</td><td>{reais(i.valorCentavos)}</td></tr>
          ))}
        </tbody>
      </table>
      <p>Tempo de serviço: {minutos} min = {reais(servicoCentavos)}</p>
      <p><strong>Total: {reais(totalCentavos)}</strong></p>
    </>
  )
}

// QR do PIX: buscado com Bearer, exibido por objectURL e revogado ao trocar/desmontar.
// Montado com key = id da fatura: trocar de fatura recomeça do zero.
function QrPix({ faturaId }) {
  const [qr, setQr] = useState({ url: null, erro: false })
  useEffect(() => {
    let ativo = true
    let criada = null
    carregarQrPix(faturaId).then((blob) => {
      if (!ativo) return
      criada = URL.createObjectURL(blob)
      setQr({ url: criada, erro: false })
    }, () => { if (ativo) setQr({ url: null, erro: true }) })
    return () => {
      ativo = false
      if (criada) URL.revokeObjectURL(criada)
    }
  }, [faturaId])
  if (qr.erro) return <p className="videos-error">Não foi possível carregar o QR code; use o copia e cola.</p>
  return qr.url ? <img className="faturas-qr" src={qr.url} alt="QR code PIX" /> : <p>Carregando QR code…</p>
}

function Detalhe({ fatura, ocupado, onPagar, onEmail, onCopiar }) {
  const paga = fatura.status === 'paga'
  return (
    <section className="faturas-detalhe" aria-label={`Fatura ${fatura.competencia}`}>
      <h2>Fatura {fatura.competencia}</h2>
      <p>Status: <strong>{paga ? `Paga por ${fatura.forma?.toUpperCase()}` : 'Pendente'}</strong> · vencimento {fatura.vencimento}</p>
      <Itens {...fatura} />
      {!paga && (
        <>
          <h3>Boleto</h3>
          <p className="faturas-codigo">{fatura.boleto.linhaDigitavel}</p>
          <button type="button" onClick={() => onCopiar(fatura.boleto.linhaDigitavel)}>Copiar linha digitável</button>
          <h3>PIX</h3>
          <QrPix key={fatura.id} faturaId={fatura.id} />
          <p className="faturas-codigo">{fatura.pix.payload}</p>
          <button type="button" onClick={() => onCopiar(fatura.pix.payload)}>Copiar PIX copia e cola</button>
          <div className="videos-toolbar">
            <button className="videos-primary" type="button" disabled={ocupado} onClick={() => onPagar('boleto')}>Simular pagamento (boleto)</button>
            <button className="videos-primary" type="button" disabled={ocupado} onClick={() => onPagar('pix')}>Simular pagamento (PIX)</button>
          </div>
        </>
      )}
      <button type="button" disabled={ocupado} onClick={onEmail}>Enviar por e-mail</button>
    </section>
  )
}

// Faturas do usuário: consumo ainda aberto, fechamento, boleto/PIX simulados e e-mail.
export default function Faturas({ onBack }) {
  const [consumo, setConsumo] = useState(null)
  const [faturas, setFaturas] = useState([])
  const [fatura, setFatura] = useState(null)
  const [erroCarga, setErroCarga] = useState(false)
  const [aviso, setAviso] = useState({ tipo: '', texto: '' })
  const [ocupado, setOcupado] = useState(false)

  const recarregar = useCallback(() => Promise.all([carregarConsumo(), listarFaturas()]).then(
    ([c, f]) => { setConsumo(c); setFaturas(f ?? []); setErroCarga(false) },
    () => setErroCarga(true),
  ), [])

  useEffect(() => { recarregar() }, [recarregar])

  async function executar(acao, sucesso) {
    setOcupado(true)
    setAviso({ tipo: '', texto: '' })
    try {
      const resultado = await acao()
      const texto = typeof sucesso === 'function' ? sucesso(resultado) : sucesso
      if (texto) setAviso({ tipo: 'ok', texto })
      return resultado
    } catch (erro) {
      setAviso({ tipo: 'erro', texto: erro.message || 'A operação falhou.' })
      return undefined
    } finally {
      setOcupado(false)
    }
  }

  async function fechar() {
    const nova = await executar(fecharFatura, 'Fatura fechada.')
    if (nova) { setFatura(nova); recarregar() }
  }

  async function abrir(id) {
    const detalhe = await executar(() => carregarFatura(id))
    if (detalhe) setFatura(detalhe)
  }

  async function pagar(forma) {
    const paga = await executar(() => pagarFatura(fatura.id, forma), 'Pagamento simulado. O recibo foi enviado por e-mail.')
    if (paga) { setFatura(paga); recarregar() }
  }

  const email = () => executar(() => enviarFaturaPorEmail(fatura.id), ({ para, smtp }) => (
    smtp ? `E-mail enviado para ${para}.` : `E-mail para ${para} guardado na caixa de saída (SMTP não configurado).`))

  const copiar = (texto) => executar(async () => {
    try {
      await navigator.clipboard.writeText(texto)
    } catch {
      throw new Error('Não foi possível copiar; selecione o texto.')
    }
  }, 'Copiado.')

  return (
    <div className="profile-subpage videos-page">
      <button className="profile-back-button" type="button" onClick={onBack}>← Voltar ao perfil</button>
      <p className="profile-eyebrow">PLANO</p>
      <h1>Faturas</h1>
      <p><small>Pagamento simulado: boleto e PIX não são cobrados de verdade.</small></p>

      {aviso.texto && (
        <p className={aviso.tipo === 'erro' ? 'videos-error' : 'videos-notice'} role={aviso.tipo === 'erro' ? 'alert' : 'status'}>
          {aviso.texto}
        </p>
      )}
      {erroCarga && <p className="videos-error" role="alert">Não foi possível carregar as faturas.</p>}
      {!erroCarga && consumo === null && <p className="profile-loading" role="status">Carregando consumo…</p>}

      {consumo && (
        <section aria-label="Consumo em aberto">
          <h2>Consumo em aberto</h2>
          {consumo.itens.length === 0
            ? <p className="videos-empty">Nenhum consumo desde a última fatura.</p>
            : <Itens {...consumo} />}
          <button className="videos-primary" type="button" disabled={ocupado || consumo.itens.length === 0} onClick={fechar}>Fechar fatura</button>
        </section>
      )}

      {fatura && <Detalhe fatura={fatura} ocupado={ocupado} onPagar={pagar} onEmail={email} onCopiar={copiar} />}

      {faturas.length > 0 && (
        <ul className="videos-list" aria-label="Minhas faturas">
          {faturas.map((f) => (
            <li className="videos-row" key={f.id}>
              <span className="videos-row-copy">
                <strong>{f.competencia} · {reais(f.totalCentavos)}</strong>
                <small>{f.status === 'paga' ? 'Paga' : `Pendente · vence ${f.vencimento}`}</small>
              </span>
              <button type="button" disabled={ocupado} onClick={() => abrir(f.id)} aria-label={`Ver fatura ${f.competencia} de ${reais(f.totalCentavos)}`}>Ver</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
