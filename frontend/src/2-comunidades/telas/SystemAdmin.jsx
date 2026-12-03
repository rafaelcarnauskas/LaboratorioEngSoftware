import { useEffect, useState } from 'react'
import { getSession } from '../../1-autenticacao/modelo/session.js'
import { finds } from '../../3-videos/modelo/finds'
import { countByCommunity } from '../../3-videos/orquestrador'
import { communityCatalog as communities } from '../orquestrador'
import { medirSaude } from '../servico'

const numero = (valor) => valor.toLocaleString('pt-BR')

// Visão do administrador do sistema, só com dados reais: o catálogo carregado
// da API e a resposta do servidor medida agora.
export default function SystemAdmin({ onBack, onManageCommunity }) {
  const [activeSection, setActiveSection] = useState('visao-geral')
  const [saude, setSaude] = useState({ status: 'medindo', ms: null })
  const usuario = getSession()?.user
  const nome = usuario?.name ?? 'Administrador'

  function medir() {
    setSaude({ status: 'medindo', ms: null })
    medirSaude().then(({ ok, ms }) => setSaude({ status: ok ? 'ok' : 'fora', ms }))
  }

  useEffect(() => {
    let vivo = true
    medirSaude().then(({ ok, ms }) => { if (vivo) setSaude({ status: ok ? 'ok' : 'fora', ms }) })
    return () => { vivo = false }
  }, [])

  const membros = communities.reduce((soma, community) => soma + community.memberCount, 0)
  const avaliacoes = finds.reduce((soma, find) => soma + (find.totalAvaliacoes ?? 0), 0)
  const comArquivo = finds.filter((find) => (find.midias ?? []).length > 0).length
  const rotuloSaude = saude.status === 'medindo' ? 'Medindo…' : saude.status === 'ok' ? 'No ar' : 'Sem resposta'

  return (
    <div className="system-admin-page">
      <div className="system-admin-topbar">
        <button className="profile-back-button" type="button" onClick={onBack}>← Voltar ao perfil</button>
        <span className="system-admin-badge">ACESSO RESTRITO</span>
      </div>

      <header className="system-admin-header">
        <div>
          <p className="system-admin-eyebrow">CHOOSEN · ADMINISTRAÇÃO</p>
          <h1>Administrador do sistema</h1>
          <p>Números do catálogo e estado do servidor, lidos agora.</p>
        </div>
        <div className="system-admin-user">
          <span className="system-admin-avatar">{nome.trim().charAt(0).toUpperCase() || 'A'}</span>
          <span><strong>{nome}</strong><small>Administrador do sistema</small></span>
        </div>
      </header>

      <div className="system-admin-layout">
        <nav className="system-admin-nav" aria-label="Navegação administrativa">
          <button className={activeSection === 'visao-geral' ? 'is-active' : ''} type="button" onClick={() => setActiveSection('visao-geral')}>▦ <span>Visão geral</span></button>
          <button className={activeSection === 'comunidades' ? 'is-active' : ''} type="button" onClick={() => setActiveSection('comunidades')}>⌂ <span>Comunidades</span></button>
        </nav>

        <main className="system-admin-content">
          {activeSection === 'visao-geral' && (
            <>
              <div className="system-admin-title-row">
                <div><span className="system-admin-kicker">RESUMO DA PLATAFORMA</span><h2>Visão geral</h2></div>
              </div>
              <div className="system-admin-metrics">
                <Metric label="Comunidades" value={numero(communities.length)} detail={`${numero(membros)} participações`} />
                <Metric label="Vídeos publicados" value={numero(finds.length)} detail={`${numero(comArquivo)} com arquivo de vídeo`} />
                <Metric label="Avaliações" value={numero(avaliacoes)} detail="somadas em todos os vídeos" />
                <Metric
                  label="Servidor"
                  value={rotuloSaude}
                  detail={saude.ms === null ? 'Tempo de resposta: —' : `Respondeu em ${numero(saude.ms)} ms`}
                  warning={saude.status === 'fora'}
                />
              </div>
              <section className="system-admin-panel">
                <div className="system-admin-panel-heading">
                  <div><span className="system-admin-kicker">SERVIÇOS</span><h3>Saúde do sistema</h3></div>
                  <button type="button" onClick={medir} disabled={saude.status === 'medindo'}>Medir de novo</button>
                </div>
                <div className="system-services-list">
                  <div className="system-service">
                    <span className={`system-service-indicator${saude.status === 'fora' ? ' is-warning' : ''}`} />
                    <span>
                      <strong>API do Choosen</strong>
                      <small>{saude.ms === null ? 'GET /api/v1/health' : `GET /api/v1/health · ${numero(saude.ms)} ms`}</small>
                    </span>
                    <em className={saude.status === 'fora' ? 'is-warning' : ''}>{rotuloSaude}</em>
                  </div>
                  <p className="system-admin-empty">
                    No plano gratuito do Render o servidor dorme depois de 15 minutos sem acesso; a primeira resposta depois disso leva cerca de 50 s.
                  </p>
                </div>
              </section>
            </>
          )}

          {activeSection === 'comunidades' && (
            <section>
              <div className="system-admin-title-row"><div><span className="system-admin-kicker">ESTRUTURA DA PLATAFORMA</span><h2>Comunidades</h2></div></div>
              <div className="system-admin-community-grid">
                {communities.map((community) => (
                  <div className="system-admin-community-card" key={community.id}>
                    <span>{community.icon}</span>
                    <div>
                      <strong>{community.name}</strong>
                      <small>{numero(community.memberCount)} membros · {numero(countByCommunity(community.id))} vídeos</small>
                    </div>
                    {onManageCommunity && (
                      <button type="button" onClick={() => onManageCommunity(community.id)} aria-label={`Gerenciar ${community.name}`}>Gerenciar</button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  )
}

function Metric({ label, value, detail, warning = false }) {
  return <div className="system-admin-metric"><span>{label}</span><strong>{value}</strong><small className={warning ? 'is-warning' : 'is-positive'}>{detail}</small></div>
}
