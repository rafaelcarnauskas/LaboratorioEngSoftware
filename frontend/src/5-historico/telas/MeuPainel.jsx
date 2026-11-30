import { useEffect, useState } from 'react'
import { carregarCategoriasPreferidas, carregarHistorico, carregarResumoTempo } from '../servico'
import { minhasAvaliacoes } from '../../3-videos/servico'
import { armazem } from '../../3-videos/modelo/downloads'
import { findsById } from '../../3-videos/modelo/findsIndex'
import { carregarConsumo, listarFaturas, reais } from '../../6-cobranca/servico'
import { loadProfile } from '../../1-autenticacao/orquestrador'
import { getSession } from '../../1-autenticacao/modelo/session.js'
import { OBJETIVOS } from '../../1-autenticacao/modelo/objetivos'
import { resolveCategory } from '../../4-busca-listas/orquestrador'
import './MeuPainel.css'

// Cada cartão busca o próprio dado e mostra carregando/erro sozinho (sem rota agregadora:
// cada número vem do serviço dono dele).
function useCarga(carregar) {
  const [carga, setCarga] = useState({ status: 'carregando', dados: null })
  useEffect(() => {
    let vivo = true
    carregar().then(
      (dados) => { if (vivo) setCarga({ status: 'pronto', dados }) },
      () => { if (vivo) setCarga({ status: 'erro', dados: null }) },
    )
    return () => { vivo = false }
  }, [carregar])
  return carga
}

function Cartao({ titulo, carregar, children }) {
  const carga = useCarga(carregar)
  return (
    <section className="painel-cartao" aria-label={titulo} aria-busy={carga.status === 'carregando'}>
      <h2>{titulo}</h2>
      {carga.status === 'carregando' && <p>Carregando…</p>}
      {carga.status === 'erro' && <p className="painel-erro" role="alert">Não foi possível carregar.</p>}
      {carga.status === 'pronto' && children(carga.dados)}
    </section>
  )
}

// Barras horizontais em CSS: largura proporcional ao maior valor.
function Barras({ itens }) {
  const maior = Math.max(1, ...itens.map((i) => i.valor))
  return (
    <ul className="painel-barras">
      {itens.map((i) => (
        <li key={i.rotulo}>
          <span>{i.rotulo}</span>
          <span className="painel-barra" style={{ '--largura': `${(i.valor / maior) * 100}%` }} aria-hidden="true" />
          <strong>{i.texto ?? i.valor}</strong>
        </li>
      ))}
    </ul>
  )
}

const tituloDoVideo = (id) => findsById.get(id)?.title ?? id

// Funções estáveis (fora do componente) para o efeito de cada cartão rodar uma vez.
const carregarCobranca = () => Promise.all([carregarConsumo(), listarFaturas()])
const carregarDownloads = () => {
  const usuarioId = getSession()?.user?.id
  return usuarioId ? armazem.listar(usuarioId) : Promise.resolve([])
}

// "Meu painel" (F6, item 8): o histórico do cliente num lugar só.
export default function MeuPainel({ onBack }) {
  return (
    <div className="profile-subpage painel-page">
      <button className="profile-back-button" type="button" onClick={onBack}>← Voltar ao perfil</button>
      <p className="profile-eyebrow">USO</p>
      <h1>Meu painel</h1>
      <div className="painel-grade">
        <Cartao titulo="Objetivo" carregar={loadProfile}>
          {(perfil) => <p>{OBJETIVOS.find((o) => o.valor === perfil?.objective)?.rotulo ?? 'Não informado — escolha em Editar perfil.'}</p>}
        </Cartao>

        <Cartao titulo="Tempo de tela" carregar={carregarResumoTempo}>
          {(r) => (
            <>
              <p><strong>{r.todayMinutes} min</strong> hoje · limite {r.dailyLimit} min · média {r.averageMinutes} min/dia</p>
              <Barras itens={r.weekUsage.map((d) => ({ rotulo: d.day, valor: d.minutes, texto: `${d.minutes} min` }))} />
            </>
          )}
        </Cartao>

        <Cartao titulo="Vídeos vistos" carregar={carregarHistorico}>
          {(vistos) => (vistos.length === 0 ? <p>Nenhum vídeo assistido ainda.</p> : (
            <p><strong>{vistos.length}</strong> {vistos.length === 1 ? 'vídeo' : 'vídeos'} · último: {tituloDoVideo(vistos[0].findId)}</p>
          ))}
        </Cartao>

        <Cartao titulo="Categorias preferidas" carregar={carregarCategoriasPreferidas}>
          {(cats) => (cats.length === 0 ? <p>Assista a alguns vídeos para descobrir.</p> : (
            <Barras itens={cats.map((c) => ({ rotulo: resolveCategory(c.categoria)?.label ?? c.categoria, valor: c.pontos, texto: `${c.pontos} pts` }))} />
          ))}
        </Cartao>

        <Cartao titulo="Avaliações" carregar={minhasAvaliacoes}>
          {(avs) => (avs.length === 0 ? <p>Você ainda não avaliou nenhum vídeo.</p> : (
            <p><strong>{avs.length}</strong> {avs.length === 1 ? 'avaliação' : 'avaliações'} · média dada {(avs.reduce((s, a) => s + a.nota, 0) / avs.length).toFixed(1).replace('.', ',')}★</p>
          ))}
        </Cartao>

        <Cartao titulo="Consumo e gastos" carregar={carregarCobranca}>
          {([consumo, faturas]) => {
            const soma = (status) => faturas.filter((f) => f.status === status).reduce((s, f) => s + f.totalCentavos, 0)
            return (
              <p>
                Em aberto: <strong>{reais(consumo.totalCentavos)}</strong> ({consumo.itens.length} {consumo.itens.length === 1 ? 'vídeo' : 'vídeos'}) ·
                pago {reais(soma('paga'))} · pendente {reais(soma('pendente'))}
              </p>
            )
          }}
        </Cartao>

        <Cartao titulo="Downloads neste aparelho" carregar={carregarDownloads}>
          {(itens) => (
            <p><strong>{itens.length}</strong> {itens.length === 1 ? 'vídeo' : 'vídeos'} · {(itens.reduce((s, i) => s + (i.bytes ?? 0), 0) / 1e6).toFixed(1).replace('.', ',')} MB</p>
          )}
        </Cartao>
      </div>
    </div>
  )
}
