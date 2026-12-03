// Imagens do catálogo vindo da API.
//
// O backend guarda caminhos como `/src/assets/finds/posts/sports-1.png`, que só
// existem no servidor de desenvolvimento do Vite. Aqui cada caminho vira o
// asset importado de verdade (funciona também no build). Vídeo sem imagem e
// autor sem foto ganham um desenho gerado (SVG), para nenhuma tela mostrar
// imagem quebrada.
const assets = import.meta.glob('../assets/finds/**/*.{png,jpg,jpeg,webp}', {
  eager: true,
  import: 'default',
})

const assetsPorCaminho = new Map(
  Object.entries(assets).map(([caminho, url]) => [caminho.replace(/^\.\.\/assets\//, ''), url]),
)

const CORES = ['#e8b758', '#8cb9f0', '#8cc9ac', '#d4a27e', '#bea5e6', '#e4a0b4', '#7ccbc0']

function corPara(texto) {
  let soma = 0
  for (const letra of texto) soma = (soma * 31 + letra.charCodeAt(0)) >>> 0
  return CORES[soma % CORES.length]
}

function escaparXml(texto) {
  return texto.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

function svgParaUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

// Caminho do backend → URL utilizável. URLs absolutas (http, data:) passam direto.
export function resolverImagem(caminho) {
  if (typeof caminho !== 'string' || caminho === '') return null
  const marcador = '/assets/'
  const posicao = caminho.indexOf(marcador)
  if (caminho.startsWith('/src/') && posicao >= 0) {
    return assetsPorCaminho.get(caminho.slice(posicao + marcador.length)) ?? null
  }
  return caminho
}

// Capa vertical com o título, para vídeo sem imagem: degradê da cor do vídeo
// sobre o azul da marca, anéis decorativos, título embaixo e os dois pontos do
// logotipo no canto.
export function capaGerada(titulo) {
  const cor = corPara(titulo)
  const texto = escaparXml(titulo.length > 60 ? `${titulo.slice(0, 57)}…` : titulo)
  return svgParaUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960" viewBox="0 0 540 960">` +
      `<defs><linearGradient id="g" x1="0" y1="0" x2="0.6" y2="1">` +
      `<stop offset="0" stop-color="${cor}"/><stop offset="1" stop-color="#2b3f5a"/></linearGradient></defs>` +
      `<rect width="540" height="960" fill="url(#g)"/>` +
      `<g fill="none" stroke="#fff" stroke-opacity="0.16" stroke-width="3">` +
      `<circle cx="470" cy="150" r="190"/><circle cx="470" cy="150" r="120"/><circle cx="60" cy="560" r="150"/></g>` +
      // As miniaturas recortam a capa em 4:5 (faixa y≈142–817): logotipo e título ficam nessa faixa.
      `<circle cx="76" cy="200" r="16" fill="none" stroke="#fff" stroke-width="7"/>` +
      `<circle cx="140" cy="200" r="19.5" fill="#fff"/>` +
      `<rect x="56" y="572" width="64" height="8" rx="4" fill="#f2b844"/>` +
      `<foreignObject x="56" y="600" width="430" height="200">` +
      `<div xmlns="http://www.w3.org/1999/xhtml" style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;font:700 46px/1.15 Inter,'Segoe UI',sans-serif;letter-spacing:-1px;color:#fff">${texto}</div>` +
      `</foreignObject></svg>`,
  )
}

// Avatar redondo com a inicial, para autor sem foto.
export function avatarGerado(nome) {
  const inicial = escaparXml((nome.trim()[0] ?? '?').toUpperCase())
  return svgParaUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">` +
      `<circle cx="32" cy="32" r="32" fill="${corPara(nome)}"/>` +
      `<text x="32" y="42" text-anchor="middle" font-family="sans-serif" font-size="28" font-weight="600" fill="#fff">${inicial}</text>` +
      `</svg>`,
  )
}
