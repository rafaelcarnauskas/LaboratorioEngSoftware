// F4: tela de faturas (prévia, fechamento, boleto/PIX simulados, e-mail) e a entrada no Profile.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Faturas from './Faturas'
import Profile from '../../1-autenticacao/telas/Profile'
import { installLocalStorageStub } from '../../tests/helpers/localStorageStub'
import { perfilPadrao, semearSessao } from '../../tests/helpers/sessaoValida'
import { chamadasDe, mockarRotas } from '../../tests/helpers/fetchRotas'

const ITENS = [
  { videoId: 'v1', titulo: 'Gol de placa', segundos: 300, duracao: 300, classe: 'completo', valorCentavos: 30 },
  { videoId: 'v2', titulo: 'Atalhos', segundos: 60, duracao: 300, classe: 'parcial', valorCentavos: 10 },
]
const CONSUMO = { itens: ITENS, minutos: 6, servicoCentavos: 6, totalCentavos: 46 }
const FATURA = {
  id: 'f-1', competencia: '2026-11', status: 'pendente', totalCentavos: 46, emitidaEm: '2026-11-29T12:00:00Z',
  vencimento: '2026-12-06', pagaEm: null, forma: null, ...CONSUMO,
  boleto: { codigoBarras: '9'.repeat(44), linhaDigitavel: '99990.00001 00000.000000 00000.000000 1 00000000000046', vencimento: '2026-12-06' },
  pix: { payload: '000201PIXDETESTE6304ABCD' },
}
const PAGA = { ...FATURA, status: 'paga', forma: 'pix', pagaEm: '2026-11-29T12:05:00Z' }
const BASE = '/api/v1/cobranca'
const svg = () => new Response('<svg/>', { status: 200, headers: { 'Content-Type': 'image/svg+xml' } })

let restore = () => {}
beforeEach(() => {
  const instalado = installLocalStorageStub()
  semearSessao(instalado.storage)
  restore = instalado.restore
  URL.createObjectURL = vi.fn(() => 'blob:qr-1')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => {
  cleanup()
  restore()
  vi.unstubAllGlobals()
})

describe('Faturas', () => {
  it('mostra a prévia, fecha a fatura e exibe itens, boleto e QR buscado com Bearer', async () => {
    let faturas = []
    const fetchMock = mockarRotas({
      [`GET ${BASE}/consumo`]: () => [200, faturas.length ? { itens: [], minutos: 0, servicoCentavos: 0, totalCentavos: 0 } : CONSUMO],
      [`GET ${BASE}/faturas`]: () => [200, faturas],
      [`POST ${BASE}/faturas`]: () => { faturas = [FATURA]; return [201, FATURA] },
      [`GET ${BASE}/faturas/f-1/pix.svg`]: svg,
    })
    const user = userEvent.setup()
    const { unmount } = render(<Faturas onBack={() => {}} />)

    const previa = await screen.findByRole('region', { name: 'Consumo em aberto' })
    expect(previa.textContent).toContain('Gol de placa')
    expect(previa.textContent).toContain('Total: R$ 0,46')

    await user.click(screen.getByRole('button', { name: 'Fechar fatura' }))
    const detalhe = await screen.findByRole('region', { name: 'Fatura 2026-11' })
    for (const trecho of ['Pendente', '2026-12-06', 'Gol de placa', '300 s', 'completo', 'R$ 0,30', 'Tempo de serviço: 6 min = R$ 0,06',
      FATURA.boleto.linhaDigitavel, FATURA.pix.payload]) {
      expect(detalhe.textContent).toContain(trecho)
    }
    expect((await screen.findByRole('img', { name: 'QR code PIX' })).getAttribute('src')).toBe('blob:qr-1')
    const [qr] = chamadasDe(fetchMock, `GET ${BASE}/faturas/f-1/pix.svg`)
    expect(qr.headers.Authorization).toBe('Bearer token-de-teste')
    expect(await screen.findByRole('list', { name: 'Minhas faturas' })).toBeTruthy()
    expect(await screen.findByText('Nenhum consumo desde a última fatura.')).toBeTruthy()

    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:qr-1')
  })

  it('422 do fechamento mostra a mensagem do back; sem itens, o botão fica desabilitado', async () => {
    const soCliques = { itens: [{ ...ITENS[1], segundos: 10, classe: 'clicado', valorCentavos: 0 }], minutos: 0,
      servicoCentavos: 0, totalCentavos: 0 }
    let consumo = soCliques
    mockarRotas({
      [`GET ${BASE}/consumo`]: () => [200, consumo],
      [`GET ${BASE}/faturas`]: () => [200, []],
      [`POST ${BASE}/faturas`]: () => [422, { detail: 'Nada a cobrar: o consumo aberto não tem valor.' }],
    })
    const user = userEvent.setup()
    render(<Faturas onBack={() => {}} />)
    await user.click(await screen.findByRole('button', { name: 'Fechar fatura' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Nada a cobrar: o consumo aberto não tem valor.')

    cleanup()
    consumo = { itens: [], minutos: 0, servicoCentavos: 0, totalCentavos: 0 }
    render(<Faturas onBack={() => {}} />)
    await screen.findByText('Nenhum consumo desde a última fatura.')
    expect(screen.getByRole('button', { name: 'Fechar fatura' }).disabled).toBe(true)
  })

  it('trocar de fatura troca o QR e revoga o anterior; erro do QR aponta o copia e cola', async () => {
    const B = { ...FATURA, id: 'f-2', competencia: '2026-10', totalCentavos: 12 }
    mockarRotas({
      [`GET ${BASE}/consumo`]: () => [200, { itens: [], minutos: 0, servicoCentavos: 0, totalCentavos: 0 }],
      [`GET ${BASE}/faturas`]: () => [200, [FATURA, B]],
      [`GET ${BASE}/faturas/f-1`]: () => [200, FATURA],
      [`GET ${BASE}/faturas/f-2`]: () => [200, B],
      [`GET ${BASE}/faturas/f-1/pix.svg`]: svg,
      [`GET ${BASE}/faturas/f-2/pix.svg`]: () => [500, { detail: 'falhou' }],
    })
    URL.createObjectURL = vi.fn().mockReturnValueOnce('blob:qr-1').mockReturnValueOnce('blob:qr-3')
    const user = userEvent.setup()
    render(<Faturas onBack={() => {}} />)

    await user.click(await screen.findByRole('button', { name: 'Ver fatura 2026-11 de R$ 0,46' }))
    expect((await screen.findByRole('img', { name: 'QR code PIX' })).getAttribute('src')).toBe('blob:qr-1')

    await user.click(screen.getByRole('button', { name: 'Ver fatura 2026-10 de R$ 0,12' }))
    expect(await screen.findByText('Não foi possível carregar o QR code; use o copia e cola.')).toBeTruthy()
    expect(screen.queryByRole('img', { name: 'QR code PIX' })).toBeNull()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:qr-1')

    await user.click(screen.getByRole('button', { name: 'Ver fatura 2026-11 de R$ 0,46' }))
    expect((await screen.findByRole('img', { name: 'QR code PIX' })).getAttribute('src')).toBe('blob:qr-3')
  })

  it('abre da lista, copia, envia por e-mail, paga por PIX e trata o 409', async () => {
    let pagamento = () => [200, PAGA]
    const fetchMock = mockarRotas({
      [`GET ${BASE}/consumo`]: () => [200, { itens: [], minutos: 0, servicoCentavos: 0, totalCentavos: 0 }],
      [`GET ${BASE}/faturas`]: () => [200, [FATURA]],
      [`GET ${BASE}/faturas/f-1`]: () => [200, FATURA],
      [`GET ${BASE}/faturas/f-1/pix.svg`]: svg,
      [`POST ${BASE}/faturas/f-1/email`]: () => [200, { para: 'victor@email.com', smtp: false }],
      [`POST ${BASE}/faturas/f-1/pagamento`]: () => pagamento(),
    })
    const user = userEvent.setup()  // instala o clipboard simulado do user-event
    const writeText = vi.spyOn(navigator.clipboard, 'writeText')
    render(<Faturas onBack={() => {}} />)

    await user.click(await screen.findByRole('button', { name: 'Ver fatura 2026-11 de R$ 0,46' }))
    await user.click(await screen.findByRole('button', { name: 'Copiar linha digitável' }))
    expect(writeText).toHaveBeenCalledWith(FATURA.boleto.linhaDigitavel)
    writeText.mockRejectedValueOnce(new Error('sem permissão'))
    await user.click(screen.getByRole('button', { name: 'Copiar PIX copia e cola' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Não foi possível copiar; selecione o texto.')

    await user.click(screen.getByRole('button', { name: 'Enviar por e-mail' }))
    expect((await screen.findByRole('status')).textContent)
      .toBe('E-mail para victor@email.com guardado na caixa de saída (SMTP não configurado).')

    await user.click(screen.getByRole('button', { name: 'Simular pagamento (PIX)' }))
    const detalhe = await screen.findByRole('region', { name: 'Fatura 2026-11' })
    await waitFor(() => expect(detalhe.textContent).toContain('Paga por PIX'))
    expect(chamadasDe(fetchMock, `POST ${BASE}/faturas/f-1/pagamento`)[0].body).toEqual({ forma: 'pix' })
    expect(screen.queryByRole('button', { name: 'Simular pagamento (PIX)' })).toBeNull()

    // Outra aba pagou antes: 409 com a mensagem do back.
    pagamento = () => [409, { detail: 'Esta fatura já está paga.' }]
    cleanup()
    render(<Faturas onBack={() => {}} />)
    await user.click(await screen.findByRole('button', { name: 'Ver fatura 2026-11 de R$ 0,46' }))
    await user.click(await screen.findByRole('button', { name: 'Simular pagamento (boleto)' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Esta fatura já está paga.')
  })
})

describe('Profile: entrada de Faturas', () => {
  it('mostra "Faturas" no grupo PLANO e abre a tela', async () => {
    mockarRotas({ 'GET /api/v1/usuarios/me': () => [200, perfilPadrao] })
    const onNavigate = vi.fn()
    const user = userEvent.setup()
    render(<Profile path="/profile" onNavigate={onNavigate} />)
    await user.click(await screen.findByRole('button', { name: /Faturas/ }))
    expect(onNavigate).toHaveBeenCalledWith('/profile/faturas')
  })
})
