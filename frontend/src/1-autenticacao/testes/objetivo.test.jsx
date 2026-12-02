// F6: objetivo do usuário — obrigatório na tela de cadastro; no editar perfil só vai quando muda.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SignUp from '../telas/SignUp'
import EditProfile from '../telas/EditProfile'
import { installLocalStorageStub } from '../../tests/helpers/localStorageStub'
import { perfilPadrao, semearSessao } from '../../tests/helpers/sessaoValida'
import { chamadasDe, mockarRotas } from '../../tests/helpers/fetchRotas'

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

describe('Cadastro: objetivo', () => {
  it('sem objetivo mostra o erro e não envia', async () => {
    const fetchMock = mockarRotas({ 'GET /api/v1/auth/email-em-uso': () => [200, { inUse: false }] })
    const user = userEvent.setup()
    render(<SignUp onSignUp={vi.fn()} onGoToLogin={vi.fn()} />)
    await user.type(screen.getByLabelText('Name'), 'Ana')
    await user.type(screen.getByLabelText('Email'), 'ana@email.com')
    await user.type(screen.getByLabelText('Password'), 'segredo123')
    await user.type(screen.getByLabelText('Confirm password'), 'segredo123')
    await user.click(screen.getByTestId('cadastro-criar'))
    expect((await screen.findByText('Choose what you want from Choosen.')).id).toBe('signup-objective-error')
    expect(chamadasDe(fetchMock, 'POST /api/v1/auth/cadastro')).toHaveLength(0)
    const opcoes = [...screen.getByLabelText('What do you want from Choosen?').options].map((o) => o.value)
    expect(opcoes).toEqual(['', 'aprender', 'entreter', 'foco'])
  })
})

describe('Editar perfil: objetivo', () => {
  const perfil = { ...perfilPadrao, objective: 'aprender' }

  it('não manda objective sem mudança; manda quando muda', async () => {
    const fetchMock = mockarRotas({
      'PATCH /api/v1/usuarios/me': (init) => [200, { ...perfil, ...JSON.parse(init.body) }],
    })
    const user = userEvent.setup()
    render(<EditProfile profile={perfil} onSaved={vi.fn()} onBack={vi.fn()} />)
    const select = screen.getByLabelText('O que você quer do Choosen')
    expect(select.value).toBe('aprender')
    expect([...select.options].map((o) => o.value)).toEqual(['aprender', 'entreter', 'foco'])  // sem "não informado"

    await user.click(screen.getByTestId('editar-perfil-enviar'))
    await waitFor(() => expect(chamadasDe(fetchMock, 'PATCH /api/v1/usuarios/me')).toHaveLength(1))
    expect(chamadasDe(fetchMock, 'PATCH /api/v1/usuarios/me')[0].body).not.toHaveProperty('objective')

    await user.selectOptions(select, 'foco')
    await user.click(screen.getByTestId('editar-perfil-enviar'))
    await waitFor(() => expect(chamadasDe(fetchMock, 'PATCH /api/v1/usuarios/me')).toHaveLength(2))
    expect(chamadasDe(fetchMock, 'PATCH /api/v1/usuarios/me')[1].body.objective).toBe('foco')
  })

  it('perfil sem objetivo mostra "Não informado" e não manda null', async () => {
    const fetchMock = mockarRotas({ 'PATCH /api/v1/usuarios/me': (init) => [200, { ...perfilPadrao, ...JSON.parse(init.body) }] })
    const user = userEvent.setup()
    render(<EditProfile profile={{ ...perfilPadrao, objective: null }} onSaved={vi.fn()} onBack={vi.fn()} />)
    expect(screen.getByLabelText('O que você quer do Choosen').value).toBe('')
    await user.click(screen.getByTestId('editar-perfil-enviar'))
    await waitFor(() => expect(chamadasDe(fetchMock, 'PATCH /api/v1/usuarios/me')).toHaveLength(1))
    expect(chamadasDe(fetchMock, 'PATCH /api/v1/usuarios/me')[0].body).not.toHaveProperty('objective')
  })
})
