// F6: "Meu painel" (cartões independentes) e "Caixa de saída" (admin) com as entradas no Profile.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import MeuPainel from './MeuPainel'
import CaixaDeSaida from '../../6-cobranca/telas/CaixaDeSaida'
import Profile from '../../1-autenticacao/telas/Profile'
import { installLocalStorageStub } from '../../tests/helpers/localStorageStub'
import { perfilPadrao, semearSessao } from '../../tests/helpers/sessaoValida'
import { mockarRotas } from '../../tests/helpers/fetchRotas'

vi.mock('../../3-videos/modelo/downloads', () => ({
  armazem: { listar: vi.fn(async () => [{ videoId: 'v1', bytes: 6_600_000 }, { videoId: 'v2', bytes: 3_400_000 }]) },
}))

let restore = () => {}
beforeEach(() => {
  const instalado = installLocalStorageStub()
  semearSessao(instalado.storage)
  restore = instalado.restore
})
afterEach(() => {
  cleanup()
  restore()
  vi.unstubAllGlobals()
})

const SEMANA = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map((day, i) => ({ day, dayKey: `d${i}`, minutes: i * 5, current: i === 6 }))

const rotasPainel = (extra = {}) => ({
  'GET /api/v1/usuarios/me': () => [200, { ...perfilPadrao, objective: 'aprender' }],
  'GET /api/v1/tempo/resumo': () => [200, { todayMinutes: 30, weekUsage: SEMANA, averageMinutes: 15, dailyLimit: 60 }],
  'GET /api/v1/historico/recentes': () => [200, [{ findId: 'sports-1', seconds: 40, watchedAt: 2 }, { findId: 'x', seconds: 5, watchedAt: 1 }]],
  'GET /api/v1/historico/preferencias/categorias': () => [200, [{ categoria: 'tips', pontos: 6 }, { categoria: 'cute', pontos: 3 }]],
  'GET /api/v1/videos/avaliacoes/minhas': () => [200, [{ videoId: 'a', nota: 5 }, { videoId: 'b', nota: 4 }]],
  'GET /api/v1/cobranca/consumo': () => [200, { itens: [{ videoId: 'a' }], minutos: 2, servicoCentavos: 2, totalCentavos: 32 }],
  'GET /api/v1/cobranca/faturas': () => [200, [{ id: 'f1', status: 'paga', totalCentavos: 46 }, { id: 'f2', status: 'pendente', totalCentavos: 11 }]],
  ...extra,
})

const cartao = (nome) => screen.findByRole('region', { name: nome })
// Espera o cartão sair de "Carregando…" e devolve o texto dele.
async function texto(nome) {
  const el = await cartao(nome)
  await waitFor(() => expect(el.getAttribute('aria-busy')).toBe('false'))
  return el.textContent
}

describe('MeuPainel', () => {
  it('mostra cada cartão com os números do seu serviço', async () => {
    mockarRotas(rotasPainel())
    render(<MeuPainel onBack={() => {}} />)
    expect(await texto('Objetivo')).toContain('Aprender algo rápido')
    expect(await texto('Tempo de tela')).toContain('30 min hoje · limite 60 min · média 15 min/dia')
    expect(within(await cartao('Tempo de tela')).getAllByRole('listitem')).toHaveLength(7)
    expect(await texto('Vídeos vistos')).toMatch(/2 vídeos · último: /)
    await texto('Categorias preferidas')
    expect(within(await cartao('Categorias preferidas')).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Dicas6 pts', 'Fofura3 pts'])
    expect(await texto('Avaliações')).toContain('2 avaliações · média dada 4,5★')
    expect(await texto('Consumo e gastos')).toMatch(/Em aberto: R\$ 0,32 \(1 vídeo\) ·\s*pago R\$ 0,46 · pendente R\$ 0,11/)
    expect(await texto('Downloads neste aparelho')).toContain('2 vídeos · 10,0 MB')
  })

  it('um serviço fora do ar derruba só o próprio cartão', async () => {
    mockarRotas(rotasPainel({ 'GET /api/v1/cobranca/faturas': () => [500, { detail: 'fora' }] }))
    render(<MeuPainel onBack={() => {}} />)
    expect((await within(await cartao('Consumo e gastos')).findByRole('alert')).textContent).toBe('Não foi possível carregar.')
    expect(await texto('Avaliações')).toContain('2 avaliações')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })
})

describe('CaixaDeSaida', () => {
  it('lista e abre o HTML num iframe com sandbox vazio', async () => {
    const corpo = '<h1>Fatura</h1><script>alert(1)</script>'
    mockarRotas({ 'GET /api/v1/cobranca/caixa-de-saida': () => [200, [
      { id: 'e1', usuarioId: 'u', faturaId: 'f', para: 'ana@x.com', assunto: 'Fatura 2026-11 — boleto e PIX', corpo, criadoEm: '2026-11-29T12:00:00Z', smtp: false },
    ]] })
    const user = userEvent.setup()
    render(<CaixaDeSaida onBack={() => {}} />)
    await user.click(await screen.findByRole('button', { name: 'Abrir Fatura 2026-11 — boleto e PIX para ana@x.com' }))
    const iframe = screen.getByTitle('Conteúdo de Fatura 2026-11 — boleto e PIX')
    expect(iframe.getAttribute('sandbox')).toBe('')
    expect(iframe.getAttribute('srcdoc')).toBe(corpo)
  })

  it('403 mostra a mensagem de permissão', async () => {
    mockarRotas({ 'GET /api/v1/cobranca/caixa-de-saida': () => [403, { detail: 'Apenas administradores' }] })
    render(<CaixaDeSaida onBack={() => {}} />)
    expect((await screen.findByRole('alert')).textContent).toBe('Só o administrador do sistema vê a caixa de saída.')
  })
})

describe('Profile: entradas do painel e da caixa de saída', () => {
  it('"Meu painel" para todos; "Caixa de saída" só para admin, inclusive pela URL', async () => {
    mockarRotas({ 'GET /api/v1/usuarios/me': () => [200, perfilPadrao] })
    const onNavigate = vi.fn()
    const user = userEvent.setup()
    render(<Profile path="/profile" onNavigate={onNavigate} />)
    await user.click(await screen.findByRole('button', { name: /Meu painel/ }))
    expect(onNavigate).toHaveBeenCalledWith('/profile/painel')
    expect(screen.queryByRole('button', { name: /Caixa de saída/ })).toBeNull()
    cleanup()

    render(<Profile path="/profile/caixa-de-saida" onNavigate={() => {}} />)
    expect((await screen.findByRole('alert')).textContent).toBe('Só o administrador do sistema vê a caixa de saída.')
    cleanup()

    mockarRotas({ 'GET /api/v1/usuarios/me': () => [200, { ...perfilPadrao, isSystemAdmin: true }] })
    render(<Profile path="/profile" onNavigate={onNavigate} />)
    await user.click(await screen.findByRole('button', { name: /Caixa de saída/ }))
    expect(onNavigate).toHaveBeenCalledWith('/profile/caixa-de-saida')
  })
})
