// Downloads off-line (F5) no IndexedDB, com chave por usuário: `<usuarioId>:<videoId>`.
// `criarArmazem(idb)` aceita outro IndexedDB nos testes; as telas usam `armazem`.

const BANCO = 'choosen-downloads'
const LOJA = 'videos'

function pedir(requisicao) {
  return new Promise((resolve, reject) => {
    requisicao.onsuccess = () => resolve(requisicao.result)
    requisicao.onerror = () => reject(requisicao.error)
  })
}

export const chaveDownload = (usuarioId, videoId) => `${usuarioId}:${videoId}`

export function criarArmazem(idb = globalThis.indexedDB) {
  let aberto = null
  function abrir() {
    if (!idb) return Promise.reject(new Error('Este navegador não guarda vídeos para assistir off-line.'))
    aberto ??= new Promise((resolve, reject) => {
      const r = idb.open(BANCO, 1)
      r.onupgradeneeded = () => r.result.createObjectStore(LOJA, { keyPath: 'chave' })
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => { aberto = null; reject(r.error) }
    })
    return aberto
  }
  async function loja(modo) {
    return (await abrir()).transaction(LOJA, modo).objectStore(LOJA)
  }
  return {
    async salvar(registro) {
      await pedir((await loja('readwrite')).put({ ...registro, chave: chaveDownload(registro.usuarioId, registro.videoId) }))
    },
    async listar(usuarioId) {
      const todos = await pedir((await loja('readonly')).getAll())
      return todos.filter((r) => r.usuarioId === usuarioId).sort((a, b) => b.salvoEm - a.salvoEm)
    },
    async obter(usuarioId, videoId) {
      return (await pedir((await loja('readonly')).get(chaveDownload(usuarioId, videoId)))) ?? null
    },
    async limparUsuario(usuarioId) {
      for (const r of await this.listar(usuarioId)) await this.remover(usuarioId, r.videoId)
    },
    async remover(usuarioId, videoId) {
      await pedir((await loja('readwrite')).delete(chaveDownload(usuarioId, videoId)))
    },
  }
}

export const armazem = criarArmazem()

// Baixa a qualidade pedida (360p por padrão) e guarda; confere a cota antes e pede persistência.
export async function baixarVideo(find, usuarioId, { q = 360, destino = armazem, rede = fetch, storage = navigator.storage } = {}) {
  const midia = find.midias?.find((m) => m.q === q) ?? find.midias?.[0]
  if (!usuarioId || !midia) throw new Error('Este vídeo não tem arquivo para baixar.')
  const estimado = (midia.kbps * 1000 / 8) * (find.duration || 0)
  const cota = await storage?.estimate?.().catch(() => null)
  if (cota && Number.isFinite(cota.quota) && cota.quota - (cota.usage ?? 0) < estimado) {
    throw new Error('Sem espaço no navegador para guardar este vídeo.')
  }
  await storage?.persist?.().catch(() => false)
  const resposta = await rede(midia.url)
  if (!resposta.ok) throw new Error(`O download falhou (HTTP ${resposta.status}).`)
  const blob = await resposta.blob()
  const registro = { usuarioId, videoId: find.id, titulo: find.title, duracao: find.duration, q: midia.q, bytes: blob.size, salvoEm: Date.now(), blob }
  await destino.salvar(registro)
  return registro
}
