import { useEffect, useState } from 'react'
import { resolveCategory } from '../../4-busca-listas/orquestrador'
import { carregarCategoriasPreferidas } from '../servico'

// Categorias preferidas, pela pontuação das visualizações (clicado 1, parcial 2, assistido 3).
export default function CategoriasPreferidas() {
  const [carga, setCarga] = useState({ status: 'carregando', itens: [] })

  useEffect(() => {
    let ativo = true
    carregarCategoriasPreferidas().then(
      (itens) => { if (ativo) setCarga({ status: 'pronto', itens: itens ?? [] }) },
      () => { if (ativo) setCarga({ status: 'erro', itens: [] }) },
    )
    return () => { ativo = false }
  }, [])

  return (
    <section className="time-card preferences-card" aria-labelledby="preferences-title" aria-busy={carga.status === 'carregando'}>
      <h2 id="preferences-title">Suas categorias preferidas</h2>
      {carga.status === 'carregando' && <p role="status">Carregando preferências…</p>}
      {carga.status === 'erro' && <p role="alert">Não foi possível carregar suas preferências.</p>}
      {carga.status === 'pronto' && carga.itens.length === 0 && <p>Assista a alguns vídeos para descobrir suas preferências.</p>}
      {carga.itens.length > 0 && (
        <ol className="preferences-list">
          {carga.itens.map(({ categoria, pontos }) => (
            <li key={categoria}>
              <span>{resolveCategory(categoria)?.label ?? categoria}</span>
              <strong>{pontos} {pontos === 1 ? 'ponto' : 'pontos'}</strong>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
