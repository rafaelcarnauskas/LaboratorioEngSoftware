import { useState } from 'react'
import { countByCommunity } from '../../3-videos/orquestrador'
import { communityCatalog as communities } from '../orquestrador'
import { criarComunidade, editarComunidade, paraComunidade } from '../servico'

const NOVA = '__nova__'

function CommunityIcon({ community }) {
  return <span className={`manage-community-icon manage-community-icon--${community.tone}`} aria-hidden="true">{community.icon}</span>
}

const formDe = (community) => ({
  name: community?.name ?? '',
  description: community?.description ?? '',
  niches: (community?.niches ?? []).map((niche) => niche.label).join(', '),
})

// "Basquete, Atletismo , " -> ['Basquete', 'Atletismo']
const nichosDoTexto = (texto) => texto.split(',').map((parte) => parte.trim()).filter(Boolean)

// Administração das comunidades: criar, renomear, descrever e trocar os nichos.
// Tudo é gravado no Serviço de Comunidades (POST/PUT /comunidades) e o catálogo
// do app é recarregado em seguida.
export default function ManageCommunities({ onBack, onOpenSystemAdmin, onCatalogoMudou, initialCommunityId = null }) {
  const [lista, setLista] = useState(() => [...communities])
  const [selectedId, setSelectedId] = useState(() => (
    lista.some((community) => community.id === initialCommunityId)
      ? initialCommunityId
      : lista[0]?.id ?? NOVA
  ))
  const [form, setForm] = useState(() => formDe(lista.find((community) => community.id === selectedId)))
  const [estado, setEstado] = useState({ salvando: false, erro: '', aviso: '' })
  const criando = selectedId === NOVA
  const selectedCommunity = criando ? null : lista.find((community) => community.id === selectedId)

  function selecionar(id) {
    setSelectedId(id)
    setForm(formDe(id === NOVA ? null : lista.find((community) => community.id === id)))
    setEstado({ salvando: false, erro: '', aviso: '' })
  }

  function mudar(campo, valor) {
    setForm((atual) => ({ ...atual, [campo]: valor }))
    setEstado((atual) => ({ ...atual, erro: '', aviso: '' }))
  }

  async function salvar(event) {
    event.preventDefault()
    if (form.name.trim().length < 2) {
      setEstado({ salvando: false, erro: 'Dê um nome com pelo menos 2 letras à comunidade.', aviso: '' })
      return
    }
    setEstado({ salvando: true, erro: '', aviso: '' })
    const dados = { nome: form.name.trim(), descricao: form.description.trim(), nichos: nichosDoTexto(form.niches) }
    try {
      const resposta = criando ? await criarComunidade(dados) : await editarComunidade(selectedId, dados)
      const salva = paraComunidade(resposta, selectedCommunity)
      setLista((atual) => (criando ? [...atual, salva] : atual.map((c) => (c.id === salva.id ? salva : c))))
      setSelectedId(salva.id)
      setForm(formDe(salva))
      setEstado({ salvando: false, erro: '', aviso: criando ? `Comunidade ${salva.name} criada.` : `Alterações de ${salva.name} salvas.` })
      onCatalogoMudou?.()
    } catch (erro) {
      setEstado({ salvando: false, erro: erro.message, aviso: '' })
    }
  }

  return (
    <div className="profile-subpage manage-communities-page">
      <button className="profile-back-button" type="button" onClick={onBack}>← Voltar ao perfil</button>

      <header className="manage-communities-heading">
        <div>
          <p className="profile-eyebrow">ADMINISTRAÇÃO</p>
          <h1>Administrar comunidades</h1>
          <p>Crie comunidades e ajuste nome, descrição e nichos. As mudanças valem para todos na hora.</p>
        </div>
        <div className="manage-communities-heading-actions">
          <span className="manage-communities-count">{lista.length} {lista.length === 1 ? 'comunidade' : 'comunidades'}</span>
          {onOpenSystemAdmin && (
            <button className="manage-system-button" type="button" onClick={onOpenSystemAdmin}>Administração do sistema ↗</button>
          )}
        </div>
      </header>

      <div className="manage-communities-layout">
        <aside className="manage-community-list" aria-label="Comunidades">
          <div className="manage-community-list-heading">
            <span>COMUNIDADES</span>
            <small>{lista.length}</small>
          </div>
          <button
            className={`manage-community-item manage-community-item--nova${criando ? ' is-selected' : ''}`}
            type="button"
            aria-pressed={criando}
            onClick={() => selecionar(NOVA)}
          >
            <span className="manage-community-icon manage-community-icon--nova" aria-hidden="true">+</span>
            <span><strong>Nova comunidade</strong><small>Criar do zero</small></span>
          </button>
          {lista.map((community) => {
            const isSelected = selectedId === community.id
            return (
              <button
                className={`manage-community-item${isSelected ? ' is-selected' : ''}`}
                type="button"
                key={community.id}
                aria-pressed={isSelected}
                onClick={() => selecionar(community.id)}
              >
                <CommunityIcon community={community} />
                <span>
                  <strong>{community.name}</strong>
                  <small>{community.memberCount.toLocaleString('pt-BR')} membros</small>
                </span>
                <span className="manage-community-arrow" aria-hidden="true">›</span>
              </button>
            )
          })}
        </aside>

        <main className="manage-community-content">
          {selectedCommunity && (
            <>
              <section className="manage-community-hero">
                <CommunityIcon community={selectedCommunity} />
                <div>
                  <span className="manage-community-kicker">COMUNIDADE</span>
                  <h2>{selectedCommunity.name}</h2>
                  <p>{selectedCommunity.description}</p>
                </div>
              </section>

              <section className="manage-community-stats" aria-label="Resumo da comunidade">
                <div><strong>{selectedCommunity.memberCount.toLocaleString('pt-BR')}</strong><span>membros</span></div>
                <div><strong>{countByCommunity(selectedCommunity.id)}</strong><span>vídeos publicados</span></div>
                <div><strong>{selectedCommunity.niches.length}</strong><span>nichos</span></div>
              </section>
            </>
          )}

          <form className="manage-community-panel" aria-labelledby="manage-community-info-title" onSubmit={salvar} noValidate>
            <div className="manage-panel-heading">
              <div>
                <span className="manage-community-kicker">{criando ? 'NOVA COMUNIDADE' : 'IDENTIDADE'}</span>
                <h3 id="manage-community-info-title">{criando ? 'Criar comunidade' : 'Informações da comunidade'}</h3>
              </div>
              <button className="manage-save-button" type="submit" disabled={estado.salvando}>
                {estado.salvando ? 'Salvando…' : criando ? 'Criar comunidade' : 'Salvar alterações'}
              </button>
            </div>
            <label className="manage-field">
              <span>Nome da comunidade</span>
              <input type="text" value={form.name} maxLength={80} placeholder="ex.: Música da Poli" onChange={(event) => mudar('name', event.target.value)} />
            </label>
            <label className="manage-field">
              <span>Descrição</span>
              <textarea value={form.description} maxLength={500} rows={3} placeholder="Sobre o que é esta comunidade?" onChange={(event) => mudar('description', event.target.value)} />
            </label>
            <label className="manage-field">
              <span>Nichos <small>(separados por vírgula)</small></span>
              <input type="text" value={form.niches} placeholder="ex.: Coral, Bandas, Instrumentos" onChange={(event) => mudar('niches', event.target.value)} />
            </label>
            {nichosDoTexto(form.niches).length > 0 && (
              <ul className="manage-niche-chips" aria-label="Nichos que serão salvos">
                {nichosDoTexto(form.niches).map((nicho) => <li key={nicho}>{nicho}</li>)}
              </ul>
            )}
            {!criando && (
              <p className="manage-access-description">
                Nichos que você mantiver (mesmo nome) continuam com os vídeos que já têm.
              </p>
            )}
          </form>

          {estado.erro && <p className="manage-community-error" role="alert">{estado.erro}</p>}
          {estado.aviso && <p className="manage-community-notice" role="status">{estado.aviso}</p>}
        </main>
      </div>
    </div>
  )
}
