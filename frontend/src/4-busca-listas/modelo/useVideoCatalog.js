import { useEffect, useState } from 'react'
import { apiAtiva, buscarVideos } from '../servico'
import { presentVideo, videoCatalog } from './videoCatalog'

// Catálogo usado por Busca e Listas. Com o back, começa vazio e recebe o do
// Serviço de Busca: os exemplos locais não existem no Finds e não abririam.
// Sem back (testes), usa a cópia local.
export default function useVideoCatalog() {
  const [videos, setVideos] = useState(() => (apiAtiva ? [] : videoCatalog))
  const [fromApi, setFromApi] = useState(false)

  useEffect(() => {
    if (!apiAtiva) return
    let ativo = true
    buscarVideos()
      .then((resultado) => {
        if (!ativo) return
        setVideos(resultado.map(presentVideo))
        setFromApi(true)
      })
      .catch(() => { /* back fora do ar: segue vazio, sem exemplos falsos */ })
    return () => { ativo = false }
  }, [])

  return { videos, fromApi }
}
