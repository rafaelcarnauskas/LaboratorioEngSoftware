// Ícones de traço do Choosen (24×24, traço de 1,8 px, cantos arredondados).
// Substituem os caracteres Unicode (⌂, ♙, ♧…) que mudavam de forma a cada fonte
// e sistema. São sempre decorativos: o nome acessível fica no texto ou no
// aria-label do botão que os contém.
const caminhos = {
  inicio: (
    <>
      <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />
    </>
  ),
  buscar: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </>
  ),
  comunidades: (
    <>
      <circle cx="9" cy="9" r="3.2" />
      <path d="M3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8" />
      <circle cx="16.5" cy="8" r="2.6" />
      <path d="M15.6 13.4c2.6-.4 4.5 1.2 5 4.1" />
    </>
  ),
  listas: (
    <>
      <path d="M9 6.5h11M9 12h11M9 17.5h11" />
      <circle cx="4.8" cy="6.5" r="1" />
      <circle cx="4.8" cy="12" r="1" />
      <circle cx="4.8" cy="17.5" r="1" />
    </>
  ),
  historico: (
    <>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
      <path d="M4 4.5v3.2h3.2" />
      <path d="M12 8v4.2l2.8 1.8" />
    </>
  ),
  perfil: (
    <>
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.5 20c.9-3.6 3.9-5.6 7.5-5.6s6.6 2 7.5 5.6" />
    </>
  ),
  sino: (
    <>
      <path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </>
  ),
  voltar: <path d="M19 12H5m6-6-6 6 6 6" />,
  seta: <path d="m9.5 6 6 6-6 6" />,
  externo: <path d="M8 16 16 8m-6.5 0H16v6.5" />,
  mais: <path d="M12 5v14M5 12h14" />,
  publicar: (
    <>
      <path d="M12 15.5V5m-4 4 4-4 4 4" />
      <path d="M5 14.5V18a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18v-3.5" />
    </>
  ),
  escudo: <path d="M12 3.5 19 6v5.5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6z" />,
  engrenagem: (
    <>
      <circle cx="12" cy="12" r="2.8" />
      <path d="M12 3.5v2.2m0 12.6v2.2M3.5 12h2.2m12.6 0h2.2M6 6l1.6 1.6m8.8 8.8L18 18M6 18l1.6-1.6m8.8-8.8L18 6" />
    </>
  ),
  filme: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <path d="m10.5 9.3 4.2 2.7-4.2 2.7z" />
    </>
  ),
  envelope: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2.2" />
      <path d="m4.5 7 7.5 6 7.5-6" />
    </>
  ),
  lapis: <path d="M14.5 5.5 18.5 9.5M4.5 19.5l1-4.5L15.8 4.7a1.6 1.6 0 0 1 2.3 0l1.2 1.2a1.6 1.6 0 0 1 0 2.3L9 18.5z" />,
  cadeado: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>
  ),
  sair: (
    <>
      <path d="M14 4.5h3.5A1.5 1.5 0 0 1 19 6v12a1.5 1.5 0 0 1-1.5 1.5H14" />
      <path d="M10 8 6 12l4 4M6 12h9" />
    </>
  ),
  relogio: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  estrela: <path d="m12 4.5 2.3 4.7 5.2.8-3.8 3.6.9 5.1L12 16.3l-4.6 2.4.9-5.1L4.5 10l5.2-.8z" />,
  baixar: (
    <>
      <path d="M12 4.5V15m-4-4 4 4 4-4" />
      <path d="M5 19.5h14" />
    </>
  ),
  painel: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.6" />
      <rect x="13" y="4" width="7" height="4.5" rx="1.6" />
      <rect x="13" y="10.5" width="7" height="9.5" rx="1.6" />
      <rect x="4" y="13" width="7" height="7" rx="1.6" />
    </>
  ),
  plano: (
    <>
      <rect x="3.5" y="6" width="17" height="12" rx="2.2" />
      <path d="M3.5 10h17M7 14.5h4" />
    </>
  ),
  fatura: (
    <>
      <path d="M6.5 3.5h11v17l-2.2-1.4-2 1.4-1.8-1.4-1.8 1.4-2-1.4-1.2 1.4z" />
      <path d="M9.5 8h5M9.5 11.5h5" />
    </>
  ),
  grupo: (
    <>
      <circle cx="12" cy="8" r="3" />
      <circle cx="5.5" cy="10" r="2.2" />
      <circle cx="18.5" cy="10" r="2.2" />
      <path d="M7.5 19c.5-3 2.3-4.6 4.5-4.6s4 1.6 4.5 4.6M2.8 17.5c.3-1.8 1.3-3 2.9-3.2m15.5 3.2c-.3-1.8-1.3-3-2.9-3.2" />
    </>
  ),
  mensagem: (
    <>
      <path d="M5 18.5 6 15a7 7 0 1 1 3 3z" />
      <path d="M9.5 10.5c.3 1.6 1.9 3.2 3.5 3.5l1.2-1.1 1.6.8" />
    </>
  ),
  comentario: <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4A1.5 1.5 0 0 1 5 14.5z" />,
  compartilhar: (
    <>
      <circle cx="17" cy="6" r="2.4" />
      <circle cx="7" cy="12" r="2.4" />
      <circle cx="17" cy="18" r="2.4" />
      <path d="m9.1 10.9 5.8-3.6m-5.8 5.8 5.8 3.6" />
    </>
  ),
  marcador: <path d="M7 4.5h10a1 1 0 0 1 1 1v14l-6-3.8-6 3.8v-14a1 1 0 0 1 1-1z" />,
  emoji: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M8.8 14.2a4 4 0 0 0 6.4 0" />
      <path d="M9.3 9.8h.01M14.7 9.8h.01" strokeWidth="2.6" />
    </>
  ),
  teclado: (
    <>
      <rect x="3" y="6.5" width="18" height="11" rx="2.2" />
      <path d="M7 10.5h.01M10.3 10.5h.01M13.7 10.5h.01M17 10.5h.01M8 14h8" strokeWidth="2" />
    </>
  ),
}

export default function Icone({ nome, tamanho = 20, className }) {
  return (
    <svg
      className={className}
      width={tamanho}
      height={tamanho}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {caminhos[nome]}
    </svg>
  )
}
