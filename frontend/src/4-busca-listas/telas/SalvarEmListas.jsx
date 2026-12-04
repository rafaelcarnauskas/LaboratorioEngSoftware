import { useLayoutEffect, useRef, useState } from 'react'
import './SearchView.css'

function DialogIcon({ name, size = 20 }) {
  const paths = {
    close: <path d="m6 6 12 12M6 18 18 6" />,
    bookmark: <path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4Z" />,
    plus: <path d="M12 5v14M5 12h14" />,
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  )
}

// Aplica a seleção do diálogo às listas: põe/tira o vídeo e cria a lista nova no topo.
function aplicarSelecao(lists, video, selectedIds, newName) {
  const now = Date.now()
  const nextLists = lists.map((list) => {
    const hasVideo = list.videoIds.includes(video.id)
    const shouldInclude = selectedIds.includes(list.id)
    if (hasVideo === shouldInclude) return list
    return {
      ...list,
      videoIds: shouldInclude ? [...list.videoIds, video.id] : list.videoIds.filter((id) => id !== video.id),
      updatedAt: now,
    }
  })
  if (newName) nextLists.unshift({ id: crypto.randomUUID(), name: newName, description: '', tone: 'gold', videoIds: [video.id], updatedAt: now })
  const count = selectedIds.length + (newName ? 1 : 0)
  const aviso = count
    ? `“${video.title}” salvo em ${count} ${count === 1 ? 'lista' : 'listas'}.`
    : `“${video.title}” removido das suas listas.`
  return { nextLists, aviso }
}

// "Salvar em listas", usado pela Busca e pelo Finds. `video` precisa de `id` e `title`.
// Ao salvar, entrega as listas novas em `onListsChange` e o aviso em `onSaved`.
export default function SaveVideoDialog({ video, lists, onListsChange, onSaved = () => {}, onClose }) {
  const dialogRef = useRef(null)
  const nameRef = useRef(null)
  const [selectedIds, setSelectedIds] = useState(() => lists.filter((list) => list.videoIds.includes(video.id)).map((list) => list.id))
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(lists.length === 0)
  const [error, setError] = useState('')

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    dialog.showModal()
    return () => dialog.close()
  }, [])

  useLayoutEffect(() => {
    if (creating) nameRef.current?.focus()
  }, [creating])

  function submit(event) {
    event.preventDefault()
    if (creating && !newName.trim()) {
      setError('Dê um nome à sua nova lista.')
      nameRef.current?.focus()
      return
    }
    const { nextLists, aviso } = aplicarSelecao(lists, video, selectedIds, creating ? newName.trim() : '')
    onListsChange(nextLists)
    onSaved(aviso)
  }

  return (
    <dialog ref={dialogRef} className="search-save-dialog" aria-labelledby="search-save-title" aria-describedby="search-save-description" onCancel={(event) => { event.preventDefault(); onClose() }}>
      <header className="search-dialog-heading">
        <h2 id="search-save-title">Salvar em listas</h2>
        <button className="search-icon-button" type="button" onClick={onClose} aria-label="Fechar o diálogo de salvar"><DialogIcon name="close" /></button>
      </header>
      <p id="search-save-description">Escolha onde guardar <strong>{video.title}</strong>.</p>
      <form onSubmit={submit}>
        <div className="search-list-options">
          {lists.map((list) => (
            <label className="search-list-option" key={list.id}>
              <input type="checkbox" checked={selectedIds.includes(list.id)} onChange={(event) => setSelectedIds((current) => event.target.checked ? [...current, list.id] : current.filter((id) => id !== list.id))} />
              <span><strong>{list.name}</strong><small>{list.videoIds.length} {list.videoIds.length === 1 ? 'vídeo' : 'vídeos'}</small></span>
              <DialogIcon name="bookmark" size={18} />
            </label>
          ))}
        </div>
        {creating ? (
          <label className="search-new-list-field">
            <span>Nome da nova lista</span>
            <input ref={nameRef} value={newName} onChange={(event) => { setNewName(event.target.value); setError('') }} placeholder="ex.: Descobertas de fim de semana" maxLength={60} required aria-invalid={!!error} aria-describedby={error ? 'search-list-error' : undefined} />
          </label>
        ) : (
          <button className="search-new-list-button" type="button" onClick={() => setCreating(true)}><DialogIcon name="plus" size={18} /> Criar uma nova lista</button>
        )}
        {creating && lists.length > 0 && <button className="search-text-button" type="button" onClick={() => { setCreating(false); setError('') }}>Cancelar nova lista</button>}
        {error && <p className="search-error" id="search-list-error" role="alert">{error}</p>}
        <footer className="search-dialog-actions">
          <button className="search-secondary-button" type="button" onClick={onClose}>Cancelar</button>
          <button className="search-primary-button" type="submit">Salvar alterações</button>
        </footer>
      </form>
    </dialog>
  )
}
