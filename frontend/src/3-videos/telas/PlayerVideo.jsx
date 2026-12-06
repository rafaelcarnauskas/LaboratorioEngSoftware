import { useEffect, useRef, useState } from 'react'
import { medirBanda } from '../servico'
import { armazem, baixarVideo } from '../modelo/downloads'
import { getSession } from '../../1-autenticacao/modelo/session.js'
import {
  CHAVE_QUALIDADE, acumularReproducao, deveOferecerRetomada, escolherQualidade, fonteDoVideo, formatarTempo,
} from '../modelo/reproducao'
import { apiAtiva, carregarPosicao, salvarPosicao } from '../../5-historico/servico'

const SALVAR_A_CADA_MS = 10_000
const AVISO_RETORNO_MS = 8_000

// Toca; se o navegador barrar o som (sem clique antes na página), toca mudo.
// Resolve quando começou a tocar (ou desistiu).
function tocar(video) {
  return Promise.resolve(video.play()).catch(() => {
    video.muted = true
    return Promise.resolve(video.play()).catch(() => {})
  })
}

function lerPreferencia() {
  try {
    return localStorage.getItem(CHAVE_QUALIDADE) ?? 'auto'
  } catch {
    return 'auto'
  }
}

function gravarPreferencia(valor) {
  try {
    localStorage.setItem(CHAVE_QUALIDADE, valor)
  } catch {
    // Sem armazenamento: a escolha vale só nesta tela.
  }
}

// Player do Finds: qualidade pela banda (ou manual), tempo reproduzido e "continuar de onde parou".
export default function PlayerVideo({ find, ativo, onReproduzido }) {
  const videoRef = useRef(null)
  const disponiveis = find.midias.map((m) => m.q)
  const [manual, setManual] = useState(lerPreferencia)
  const [medicao, setMedicao] = useState({ pronta: false, mbps: null })
  // "Continuar de…": posição salva × duração atual (a duração pode chegar depois, com o catálogo).
  const [posicaoSalva, setPosicaoSalva] = useState(null)
  // O autoplay espera a consulta da posição salva (para já começar de onde parou).
  const [posicaoPronta, setPosicaoPronta] = useState(!apiAtiva)
  const [ofertaFechada, setOfertaFechada] = useState(false)
  // Aviso de retorno: o autoplay já continuou deste ponto (segundos); some sozinho.
  const [retomadoDe, setRetomadoDe] = useState(null)
  const oferta = !ofertaFechada && posicaoSalva !== null && deveOferecerRetomada(posicaoSalva, find.duration)
    ? posicaoSalva : null
  const reproducao = useRef({ ultimo: null, total: 0 })
  // Troca de qualidade (manual ou Auto depois da medição) recarrega o arquivo: volta ao mesmo ponto.
  const estado = useRef({ src: null, tempo: 0, tocando: false })
  const tocou = useRef(false)
  const ultimoSalvo = useRef(0)
  const posicaoBuscada = useRef(false)
  const [download, setDownload] = useState({ estado: 'livre', mensagem: '' }) // livre | baixando | baixado | erro

  const downlinkMbps = navigator.connection?.downlink ?? null
  const q = escolherQualidade({ manual, downlinkMbps, medidoMbps: medicao.mbps, disponiveis })
  const url360 = fonteDoVideo(find, 360)
  // No Auto, sem src até a medição terminar (senão carrega 360p e logo troca para 720p).
  const medindo = manual === 'auto' && Boolean(url360) && !medicao.pronta
  const src = medindo ? undefined : fonteDoVideo(find, q)

  // Medição de banda só no modo automático (uma vez por sessão, em servico.js).
  useEffect(() => {
    if (manual !== 'auto' || !url360) return
    let vivo = true
    medirBanda(url360).then((mbps) => { if (vivo) setMedicao({ pronta: true, mbps }) })
    return () => { vivo = false }
  }, [manual, url360])

  // Ao ficar em foco pela 1ª vez: busca a posição salva.
  useEffect(() => {
    if (!ativo || !apiAtiva || posicaoBuscada.current) return
    posicaoBuscada.current = true
    let vivo = true
    let concluida = false
    carregarPosicao(find.id).then((p) => {
      concluida = true
      if (vivo && p) setPosicaoSalva(p.segundos)
      if (vivo) setPosicaoPronta(true)
    }, () => {
      concluida = true
      if (vivo) setPosicaoPronta(true)
    })
    // Cancelada antes da resposta (ex.: efeito repetido no StrictMode): a próxima execução busca de novo.
    return () => {
      vivo = false
      if (!concluida) posicaoBuscada.current = false
    }
  }, [ativo, find.id])

  // Em foco: já está baixado?
  useEffect(() => {
    const usuarioId = getSession()?.user?.id
    if (!ativo || !usuarioId) return
    let vivo = true
    armazem.obter(usuarioId, find.id).then((r) => {
      if (vivo && r) setDownload({ estado: 'baixado', mensagem: '' })
    }, () => {})
    return () => { vivo = false }
  }, [ativo, find.id])

  async function baixar() {
    setDownload({ estado: 'baixando', mensagem: '' })
    try {
      await baixarVideo(find, getSession()?.user?.id)
      setDownload({ estado: 'baixado', mensagem: '' })
    } catch (erro) {
      setDownload({ estado: 'erro', mensagem: erro.message || 'O download falhou.' })
    }
  }

  function salvar(keepalive = false) {
    if (!apiAtiva || !tocou.current) return
    // Ao desmontar o ref já foi solto: vale o último ponto visto no timeupdate.
    const tempo = videoRef.current?.currentTime ?? estado.current.tempo
    ultimoSalvo.current = Date.now()
    salvarPosicao(find.id, tempo, { keepalive })
  }
  const salvarRef = useRef(salvar)
  useEffect(() => { salvarRef.current = salvar })

  // Autoplay: cada vez que o vídeo entra em foco (aberto ou rolado até ele), toca sozinho
  // assim que tiver arquivo (no Auto, depois da medição de banda). Na 1ª vez espera a
  // posição salva: se houver uma, já começa dela. Pausar com o vídeo em foco vale até ele
  // sair e voltar. Se o navegador barrar o som (link aberto direto, sem clique), toca mudo.
  const tocarAoAtivar = useRef(false)
  useEffect(() => {
    tocarAoAtivar.current = ativo
  }, [ativo])
  useEffect(() => {
    const video = videoRef.current
    if (!ativo || !src || !video || !posicaoPronta || !tocarAoAtivar.current) return
    tocarAoAtivar.current = false
    const inicio = oferta
    if (inicio !== null) {
      video.currentTime = inicio
      reproducao.current.ultimo = inicio
    }
    // Já começou de onde parou: no lugar da pergunta, o aviso "Continuando de…".
    tocar(video).then(() => {
      setOfertaFechada(true)
      if (inicio !== null) setRetomadoDe(inicio)
    })
  }, [ativo, src, posicaoPronta, oferta])

  useEffect(() => {
    if (retomadoDe === null) return
    const prazo = setTimeout(() => setRetomadoDe(null), AVISO_RETORNO_MS)
    return () => clearTimeout(prazo)
  }, [retomadoDe])

  function doInicio() {
    const video = videoRef.current
    if (video) {
      video.currentTime = 0
      reproducao.current.ultimo = 0
    }
    setRetomadoDe(null)
  }

  // Fora de foco: pausa (o pause salva). Sair da tela/página: salva com keepalive.
  useEffect(() => {
    if (!ativo) videoRef.current?.pause()
  }, [ativo])
  useEffect(() => {
    const aoSair = () => salvarRef.current(true)
    window.addEventListener('pagehide', aoSair)
    return () => {
      window.removeEventListener('pagehide', aoSair)
      aoSair()
    }
  }, [])

  function trocarQualidade(event) {
    setManual(event.target.value)
    gravarPreferencia(event.target.value)
  }

  function aoCarregar() {
    const video = videoRef.current
    const anterior = estado.current
    if (!video) return
    if (anterior.src !== null && anterior.src !== video.currentSrc && anterior.tempo > 0) {
      video.currentTime = anterior.tempo
      reproducao.current.ultimo = anterior.tempo
      if (anterior.tocando) video.play()?.catch?.(() => {})
    }
    estado.current = { ...anterior, src: video.currentSrc }
  }

  function aoAtualizar() {
    const video = videoRef.current
    if (!video || video.readyState === 0) return // arquivo novo carregando: guarda o ponto anterior
    estado.current = { ...estado.current, tempo: video.currentTime, tocando: !video.paused }
    if (video.paused) return
    const antes = reproducao.current.total
    reproducao.current = acumularReproducao(reproducao.current, video.currentTime, find.duration)
    const delta = reproducao.current.total - antes
    if (delta > 0) onReproduzido(find.id, delta)
    if (Date.now() - ultimoSalvo.current >= SALVAR_A_CADA_MS) salvar()
  }

  function aoTocar() {
    tocou.current = true
    setOfertaFechada(true)
    reproducao.current.ultimo = videoRef.current?.currentTime ?? null
    if (ultimoSalvo.current === 0) ultimoSalvo.current = Date.now()
  }

  function continuar() {
    const video = videoRef.current
    if (video) {
      video.currentTime = oferta
      reproducao.current.ultimo = oferta
      video.play()?.catch?.(() => {})
    }
    setOfertaFechada(true)
  }

  return (
    <div className="finds-player">
      <video
        ref={videoRef}
        className="finds-player-video"
        src={src}
        controls
        preload={ativo ? 'metadata' : 'none'} // fora de foco não baixa nada
        poster={find.image}
        aria-label={`Vídeo: ${find.title}`}
        data-testid="player"
        data-qualidade={q}
        onLoadedMetadata={aoCarregar}
        onTimeUpdate={aoAtualizar}
        onPlay={aoTocar}
        onPause={() => {
          estado.current = { ...estado.current, tocando: false }
          salvar()
        }}
      />
      {oferta !== null && (
        <div className="finds-player-retomar" role="dialog" aria-label="Continuar de onde parou">
          <p>Continuar de {formatarTempo(oferta)}?</p>
          <button type="button" onClick={continuar}>Continuar</button>
          <button type="button" onClick={() => setOfertaFechada(true)}>Do início</button>
        </div>
      )}
      {retomadoDe !== null && (
        <div className="finds-player-retomado" role="status" aria-label="Continuando de onde parou">
          <span>Continuando de {formatarTempo(retomadoDe)}</span>
          <button type="button" onClick={doInicio}>Do início</button>
        </div>
      )}
      <div className="finds-player-download">
        <button type="button" onClick={baixar} disabled={download.estado === 'baixando' || download.estado === 'baixado'}>
          {download.estado === 'baixando' ? 'Baixando…' : download.estado === 'baixado' ? 'Baixado ✓' : 'Baixar (360p)'}
        </button>
        {download.estado === 'erro' && <span role="alert">{download.mensagem}</span>}
      </div>
      <label className="finds-player-qualidade">
        Qualidade
        <select value={manual} onChange={trocarQualidade}>
          <option value="auto">Auto ({q}p)</option>
          {disponiveis.map((d) => <option key={d} value={String(d)}>{d}p</option>)}
        </select>
      </label>
    </div>
  )
}
