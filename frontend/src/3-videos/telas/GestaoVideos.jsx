import { useCallback, useEffect, useRef, useState } from 'react'
import {
  criarVideo, editarVideo, exportarVideos, importarVideos, listarVideos, removerVideo,
} from '../servico'
import { communities } from '../../2-comunidades/modelo/communities'
import './GestaoVideos.css'

const SEM_PERMISSAO = 'Você não tem permissão para gerenciar vídeos.'

const CAMPOS = [
  { nome: 'title', rotulo: 'Título', obrigatorio: true },
  { nome: 'category', rotulo: 'Categoria', obrigatorio: true },
  { nome: 'communityId', rotulo: 'Comunidade', obrigatorio: true, escolha: 'comunidade' },
  { nome: 'nicheId', rotulo: 'Nicho', escolha: 'nicho' },
  { nome: 'duration', rotulo: 'Duração (segundos)', tipo: 'number', obrigatorio: true },
  { nome: 'mediaUrl', rotulo: 'URL da mídia' },
  { nome: 'image', rotulo: 'URL da capa' },
  { nome: 'caption', rotulo: 'Legenda', area: true },
]

const vazio = { id: '', title: '', category: '', communityId: '', nicheId: '', duration: '', mediaUrl: '', image: '', caption: '' }

// 422 do pydantic: o texto vem sem o campo, então o rótulo do formulário vai na frente.
function mensagem(erro, padrao) {
  if (erro?.status === 403) return SEM_PERMISSAO
  const campo = erro?.campos?.[0]
  if (campo?.field) {
    const rotulo = CAMPOS.find(({ nome }) => nome === campo.field)?.rotulo ?? campo.field
    return `${rotulo}: ${campo.message}`
  }
  return erro?.message || padrao
}

// Corpo do POST/PATCH: campos vazios viram null, duração vira número.
function paraCorpo(form, novo) {
  const corpo = {}
  for (const { nome } of CAMPOS) {
    const valor = String(form[nome] ?? '').trim()
    corpo[nome] = nome === 'duration' ? Number(valor) : valor || null
  }
  corpo.caption = corpo.caption ?? ''
  if (novo && form.id.trim()) corpo.id = form.id.trim()
  return corpo
}

// `linha` é o N-ésimo registro de dados (no CSV o cabeçalho não conta).
function descreverErro({ linha, id, mensagem }) {
  return `Registro ${linha}${id ? ` (${id})` : ''}: ${mensagem}`
}

function baixar(blob, nome) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = nome
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

// Opções das listas de escolha. Um id que não está no catálogo (ex.: comunidade
// apagada) continua na lista para o formulário não perder o valor salvo.
function opcoesDe(escolha, form) {
  if (escolha === 'comunidade') {
    const opcoes = communities.map((c) => ({ valor: c.id, rotulo: c.name }))
    return form.communityId && !opcoes.some((o) => o.valor === form.communityId)
      ? [{ valor: form.communityId, rotulo: form.communityId }, ...opcoes] : opcoes
  }
  const nichos = communities.find((c) => c.id === form.communityId)?.niches ?? []
  const opcoes = [{ valor: '', rotulo: 'Sem nicho' }, ...nichos.map((n) => ({ valor: n.id, rotulo: n.label }))]
  return form.nicheId && !opcoes.some((o) => o.valor === form.nicheId)
    ? [...opcoes, { valor: form.nicheId, rotulo: form.nicheId }] : opcoes
}

function FormularioVideo({ inicial, onSalvar, onCancelar, salvando }) {
  const novo = inicial === null
  const [form, setForm] = useState(() => (novo ? vazio : { ...vazio, ...inicial }))
  // Trocar de comunidade limpa o nicho (nichos são de uma comunidade só).
  const atualizar = (nome) => (event) => setForm((atual) => ({
    ...atual, [nome]: event.target.value, ...(nome === 'communityId' ? { nicheId: '' } : {}),
  }))

  return (
    <form
      className="videos-form"
      aria-label={novo ? 'Novo vídeo' : `Editar ${inicial.title}`}
      onSubmit={(event) => { event.preventDefault(); onSalvar(paraCorpo(form, novo)) }}
    >
      <h2>{novo ? 'Novo vídeo' : 'Editar vídeo'}</h2>
      {novo && (
        <label>Id (opcional)<input value={form.id} onChange={atualizar('id')} /></label>
      )}
      {CAMPOS.map(({ nome, rotulo, tipo, obrigatorio, area, escolha }) => (
        <label key={nome}>
          {rotulo}
          {escolha ? (
            <select value={form[nome] ?? ''} onChange={atualizar(nome)} required={obrigatorio}>
              {escolha === 'comunidade' && !form.communityId && <option value="">Escolha a comunidade</option>}
              {opcoesDe(escolha, form).map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
            </select>
          ) : area
            ? <textarea value={form[nome] ?? ''} onChange={atualizar(nome)} />
            : <input type={tipo ?? 'text'} min={tipo === 'number' ? 1 : undefined} value={form[nome] ?? ''} onChange={atualizar(nome)} required={obrigatorio} />}
        </label>
      ))}
      <div className="videos-form-actions">
        <button className="videos-secondary" type="button" onClick={onCancelar}>Cancelar</button>
        <button className="videos-primary" type="submit" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</button>
      </div>
    </form>
  )
}

// Administração do banco de vídeos (administrador do sistema): editar, remover,
// importar e exportar. Vídeo novo entra pelo "Publicar vídeo", que envia o arquivo.
export default function GestaoVideos({ onBack, onCatalogoMudou = () => {} }) {
  const [carga, setCarga] = useState({ status: 'carregando', videos: [], erro: '' })
  const [editando, setEditando] = useState(undefined) // undefined = fechado, null = novo, objeto = edição
  const [confirmarId, setConfirmarId] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState({ tipo: '', texto: '' })
  const [relatorio, setRelatorio] = useState(null)
  const arquivoRef = useRef(null)

  const recarregar = useCallback(() => listarVideos().then(
    (videos) => setCarga({ status: 'pronto', videos: videos ?? [], erro: '' }),
    (erro) => setCarga({ status: 'erro', videos: [], erro: mensagem(erro, 'Não foi possível carregar os vídeos.') }),
  ), [])

  useEffect(() => { recarregar() }, [recarregar])

  async function executar(acao, sucesso) {
    setOcupado(true)
    setAviso({ tipo: '', texto: '' })
    try {
      const resultado = await acao()
      if (sucesso) setAviso({ tipo: 'ok', texto: sucesso })
      return resultado
    } catch (erro) {
      setAviso({ tipo: 'erro', texto: mensagem(erro, 'A operação falhou.') })
      return undefined
    } finally {
      setOcupado(false)
    }
  }

  async function salvar(corpo) {
    const novo = editando === null
    const ok = await executar(
      () => (novo ? criarVideo(corpo) : editarVideo(editando.id, corpo)).then(() => true),
      novo ? 'Vídeo criado.' : 'Vídeo atualizado.',
    )
    if (ok) {
      setEditando(undefined)
      recarregar()
      onCatalogoMudou()
    }
  }

  async function remover(id) {
    setConfirmarId(null)
    const ok = await executar(() => removerVideo(id).then(() => true), 'Vídeo removido.')
    if (ok) {
      recarregar()
      onCatalogoMudou()
    }
  }

  async function importar(event) {
    const arquivo = event.target.files?.[0]
    event.target.value = ''
    if (!arquivo) return
    setRelatorio(null)
    const resultado = await executar(() => importarVideos(arquivo))
    if (resultado) {
      setRelatorio({
        criados: resultado.criados ?? 0,
        atualizados: resultado.atualizados ?? 0,
        restaurados: resultado.restaurados ?? 0,
        erros: resultado.erros ?? [],
      })
      recarregar()
      onCatalogoMudou()
    }
  }

  async function exportar(formato) {
    const blob = await executar(() => exportarVideos(formato))
    if (blob) baixar(blob, `videos.${formato}`)
  }

  return (
    <div className="profile-subpage videos-page">
      <button className="profile-back-button" type="button" onClick={onBack}>← Voltar ao perfil</button>
      <p className="profile-eyebrow">ADMINISTRAÇÃO</p>
      <h1>Administrar vídeos</h1>
      <p className="videos-intro">Edite ou remova qualquer vídeo do Choosen e importe ou exporte o catálogo. Para publicar um vídeo novo, use <strong>Publicar vídeo</strong> no Perfil.</p>

      <div className="videos-toolbar">
        <button className="videos-secondary" type="button" onClick={() => arquivoRef.current?.click()} disabled={ocupado}>Importar JSON/CSV</button>
        <input
          ref={arquivoRef}
          className="videos-file"
          type="file"
          accept=".json,.csv,application/json,text/csv"
          aria-label="Arquivo para importar"
          onChange={importar}
        />
        <button className="videos-secondary" type="button" onClick={() => exportar('json')} disabled={ocupado}>Exportar JSON</button>
        <button className="videos-secondary" type="button" onClick={() => exportar('csv')} disabled={ocupado}>Exportar CSV</button>
      </div>

      {aviso.texto && (
        <p className={aviso.tipo === 'erro' ? 'videos-error' : 'videos-notice'} role={aviso.tipo === 'erro' ? 'alert' : 'status'}>
          {aviso.texto}
        </p>
      )}

      {relatorio && (
        <section className="videos-report" aria-label="Relatório da importação">
          <p>{relatorio.criados} criados · {relatorio.atualizados} atualizados · {relatorio.restaurados} restaurados · {relatorio.erros.length} erros</p>
          {relatorio.erros.length > 0 && (
            <ul>{relatorio.erros.map((erro, i) => <li key={i}>{descreverErro(erro)}</li>)}</ul>
          )}
        </section>
      )}

      {editando !== undefined && (
        <FormularioVideo
          key={editando?.id ?? 'novo'}
          inicial={editando}
          salvando={ocupado}
          onSalvar={salvar}
          onCancelar={() => setEditando(undefined)}
        />
      )}

      {carga.status === 'carregando' && <p className="profile-loading" role="status">Carregando vídeos…</p>}
      {carga.status === 'erro' && <p className="videos-error" role="alert">{carga.erro}</p>}
      {carga.status === 'pronto' && carga.videos.length === 0 && <p className="videos-empty">Nenhum vídeo cadastrado.</p>}

      {carga.videos.length > 0 && (
        <ul className="videos-list" aria-label="Vídeos cadastrados">
          {carga.videos.map((video) => (
            <li className="videos-row" key={video.id}>
              <span className="videos-row-copy">
                <strong>{video.title}</strong>
                <small>{video.category} · {communities.find((c) => c.id === video.communityId)?.name ?? video.communityId} · {video.author ? `@${video.author}` : video.id}</small>
              </span>
              <span className="videos-row-actions">
                <button type="button" onClick={() => setEditando(video)} disabled={ocupado} aria-label={`Editar ${video.title}`}>Editar</button>
                {confirmarId === video.id ? (
                  <>
                    <button className="videos-danger" type="button" onClick={() => remover(video.id)} disabled={ocupado}>Confirmar remoção</button>
                    <button type="button" onClick={() => setConfirmarId(null)}>Cancelar</button>
                  </>
                ) : (
                  <button type="button" onClick={() => setConfirmarId(video.id)} disabled={ocupado} aria-label={`Remover ${video.title}`}>Remover</button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
