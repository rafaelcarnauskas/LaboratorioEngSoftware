import { useEffect, useState } from 'react'
import { carregarCaixaDeSaida } from '../servico'
import '../../3-videos/telas/GestaoVideos.css'
import './Faturas.css'

// Caixa de saída (admin): os e-mails da Cobrança gravados localmente (demonstração da F4).
// O HTML abre num iframe com sandbox vazio: nada do e-mail roda nem acessa a página.
export default function CaixaDeSaida({ onBack }) {
  const [carga, setCarga] = useState({ status: 'carregando', emails: [], erro: '' })
  const [aberto, setAberto] = useState(null)

  useEffect(() => {
    let vivo = true
    carregarCaixaDeSaida().then(
      (emails) => { if (vivo) setCarga({ status: 'pronto', emails: emails ?? [], erro: '' }) },
      (erro) => {
        if (vivo) setCarga({ status: 'erro', emails: [], erro: erro.status === 403 ? 'Só o administrador do sistema vê a caixa de saída.' : 'Não foi possível carregar a caixa de saída.' })
      },
    )
    return () => { vivo = false }
  }, [])

  return (
    <div className="profile-subpage videos-page">
      <button className="profile-back-button" type="button" onClick={onBack}>← Voltar ao perfil</button>
      <p className="profile-eyebrow">ADMINISTRAÇÃO</p>
      <h1>Caixa de saída</h1>
      {carga.status === 'carregando' && <p className="profile-loading" role="status">Carregando e-mails…</p>}
      {carga.status === 'erro' && <p className="videos-error" role="alert">{carga.erro}</p>}
      {carga.status === 'pronto' && carga.emails.length === 0 && <p className="videos-empty">Nenhum e-mail enviado ainda.</p>}
      {carga.emails.length > 0 && (
        <ul className="videos-list" aria-label="E-mails enviados">
          {carga.emails.map((e) => (
            <li className="videos-row" key={e.id}>
              <span className="videos-row-copy">
                <strong>{e.assunto}</strong>
                <small>para {e.para} · {new Date(e.criadoEm).toLocaleString('pt-BR')} · {e.smtp ? 'enviado por SMTP' : 'só local'}</small>
              </span>
              <button type="button" onClick={() => setAberto(e)} aria-label={`Abrir ${e.assunto} para ${e.para}`}>Abrir</button>
            </li>
          ))}
        </ul>
      )}
      {aberto && (
        <section className="faturas-detalhe" aria-label={`E-mail: ${aberto.assunto}`}>
          <h2>{aberto.assunto}</h2>
          <p><small>para {aberto.para}</small></p>
          <iframe title={`Conteúdo de ${aberto.assunto}`} sandbox="" srcDoc={aberto.corpo} className="caixa-email" />
          <button type="button" onClick={() => setAberto(null)}>Fechar</button>
        </section>
      )}
    </div>
  )
}
