// F2: tela de gestão de vídeos do administrador e a entrada dela no Profile.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import GestaoVideos from './GestaoVideos'
import Profile from '../../1-autenticacao/telas/Profile'
import { installLocalStorageStub } from '../../tests/helpers/localStorageStub'
import { perfilPadrao, semearSessao } from '../../tests/helpers/sessaoValida'
import { chamadasDe, mockarRotas } from '../../tests/helpers/fetchRotas'

const LISTA = 'GET /api/v1/videos'
const VIDEOS = [
  { id: 'sports-1', title: 'Gol de placa', category: 'sports', communityId: 'poli', nicheId: null, caption: '', duration: 30, mediaUrl: null, image: null },
  { id: 'tips-1', title: 'Atalhos', category: 'tips', communityId: 'dev', nicheId: null, caption: '', duration: 45, mediaUrl: null, image: null },
]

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

const lista = () => screen.findByRole('list', { name: 'Vídeos cadastrados' })

describe('GestaoVideos', () => {
  it('lista os vídeos e cria um novo com POST /videos', async () => {
    const fetchMock = mockarRotas({
      [LISTA]: () => [200, VIDEOS],
      'POST /api/v1/videos': () => [201, { ...VIDEOS[0], id: 'novo-1', title: 'Novo' }],
    })
    const user = userEvent.setup()
    render(<GestaoVideos onBack={() => {}} />)

    expect(within(await lista()).getAllByRole('listitem')).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: '+ Novo vídeo' }))
    const form = screen.getByRole('form', { name: 'Novo vídeo' })
    await user.type(within(form).getByLabelText('Título'), 'Novo')
    await user.type(within(form).getByLabelText('Categoria'), 'sports')
    await user.type(within(form).getByLabelText('Comunidade (id)'), 'poli')
    await user.type(within(form).getByLabelText('Duração (segundos)'), '20')
    await user.click(within(form).getByRole('button', { name: 'Salvar' }))

    expect((await screen.findByRole('status')).textContent).toBe('Vídeo criado.')
    const [post] = chamadasDe(fetchMock, 'POST /api/v1/videos')
    expect(post.body).toMatchObject({ title: 'Novo', category: 'sports', communityId: 'poli', duration: 20, nicheId: null, caption: '' })
    expect(post.body).not.toHaveProperty('id')
    expect(post.headers.Authorization).toBe('Bearer token-de-teste')
    expect(chamadasDe(fetchMock, LISTA)).toHaveLength(2)
    expect(screen.queryByRole('form')).toBeNull()
  })

  it('edita com PATCH e remove (soft delete) com DELETE só depois da confirmação', async () => {
    const fetchMock = mockarRotas({
      [LISTA]: () => [200, VIDEOS],
      'PATCH /api/v1/videos/tips-1': () => [200, VIDEOS[1]],
      'DELETE /api/v1/videos/sports-1': () => [200, { ...VIDEOS[0], status: 'removido' }],
    })
    const user = userEvent.setup()
    render(<GestaoVideos onBack={() => {}} />)
    await lista()

    await user.click(screen.getByRole('button', { name: 'Editar Atalhos' }))
    const titulo = within(screen.getByRole('form', { name: 'Editar Atalhos' })).getByLabelText('Título')
    await user.clear(titulo)
    await user.type(titulo, 'Atalhos 2')
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(chamadasDe(fetchMock, 'PATCH /api/v1/videos/tips-1')).toHaveLength(1))
    expect(chamadasDe(fetchMock, 'PATCH /api/v1/videos/tips-1')[0].body.title).toBe('Atalhos 2')

    await user.click(await screen.findByRole('button', { name: 'Remover Gol de placa' }))
    expect(chamadasDe(fetchMock, 'DELETE /api/v1/videos/sports-1')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Confirmar remoção' }))
    expect((await screen.findByRole('status')).textContent).toBe('Vídeo removido.')
    expect(chamadasDe(fetchMock, 'DELETE /api/v1/videos/sports-1')).toHaveLength(1)
  })

  it('403 vira mensagem de falta de permissão', async () => {
    mockarRotas({
      [LISTA]: () => [200, VIDEOS],
      'DELETE /api/v1/videos/sports-1': () => [403, { detail: 'Forbidden' }],
    })
    const user = userEvent.setup()
    render(<GestaoVideos onBack={() => {}} />)
    await lista()

    await user.click(screen.getByRole('button', { name: 'Remover Gol de placa' }))
    await user.click(screen.getByRole('button', { name: 'Confirmar remoção' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Você não tem permissão para gerenciar vídeos.')
  })

  it('422 mostra o rótulo do campo (pydantic) ou o detail do back como veio', async () => {
    let resposta = [422, { error: { code: 'validacao', message: 'Alguns campos são inválidos.', fields: [{ field: 'title', message: 'Field required' }] } }]
    mockarRotas({
      [LISTA]: () => [200, VIDEOS],
      'PATCH /api/v1/videos/tips-1': () => resposta,
    })
    const user = userEvent.setup()
    render(<GestaoVideos onBack={() => {}} />)
    await lista()

    await user.click(screen.getByRole('button', { name: 'Editar Atalhos' }))
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Título: Field required')

    resposta = [422, { error: { code: 'validacao', message: 'x', fields: [{ field: 'body', message: 'JSON inválido' }] } }]
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('body: JSON inválido'))

    resposta = [422, { detail: 'communityId não corresponde a uma comunidade.' }]
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('communityId não corresponde a uma comunidade.'))
  })

  it('401, 409 e 413 mostram a mensagem do back', async () => {
    mockarRotas({
      [LISTA]: () => [200, VIDEOS],
      'POST /api/v1/videos': () => [409, { detail: 'Já existe um vídeo com esse id.' }],
      'POST /api/v1/videos/importar': () => [413, { detail: 'O arquivo passa de 2 MB.' }],
      'GET /api/v1/videos/exportar': () => [401, { error: { code: 'sessao_invalida', message: 'Sessão inválida.' } }],
    })
    const user = userEvent.setup()
    render(<GestaoVideos onBack={() => {}} />)
    await lista()

    await user.click(screen.getByRole('button', { name: '+ Novo vídeo' }))
    for (const [rotulo, valor] of [['Título', 't'], ['Categoria', 'c'], ['Comunidade (id)', 'poli'], ['Duração (segundos)', '5']]) {
      await user.type(screen.getByLabelText(rotulo), valor)
    }
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Já existe um vídeo com esse id.')

    await user.upload(screen.getByLabelText('Arquivo para importar'), new File(['[]'], 'v.json', { type: 'application/json' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('O arquivo passa de 2 MB.'))

    await user.click(screen.getByRole('button', { name: 'Exportar JSON' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Sessão inválida.'))
  })

  it('importa um CSV e mostra o relatório criados/atualizados/erros', async () => {
    const fetchMock = mockarRotas({
      [LISTA]: () => [200, VIDEOS],
      'POST /api/v1/videos/importar': () => [200, { criados: 2, atualizados: 1, restaurados: 1, erros: [{ linha: 4, id: null, mensagem: 'duração inválida' }, { linha: 5, id: 'f2-x', mensagem: 'sem título' }] }],
    })
    const user = userEvent.setup()
    render(<GestaoVideos onBack={() => {}} />)
    await lista()

    const arquivo = new File(['id,title\nx,y\n'], 'videos.csv', { type: 'text/csv' })
    await user.upload(screen.getByLabelText('Arquivo para importar'), arquivo)

    const relatorio = await screen.findByRole('region', { name: 'Relatório da importação' })
    expect(relatorio.textContent).toContain('2 criados · 1 atualizados · 1 restaurados · 2 erros')
    expect(within(relatorio).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Registro 4: duração inválida', 'Registro 5 (f2-x): sem título'])
    const [envio] = chamadasDe(fetchMock, 'POST /api/v1/videos/importar')
    expect(envio.body).toBeInstanceOf(FormData)
    expect(envio.body.get('arquivo').name).toBe('videos.csv')
    expect(envio.headers['Content-Type']).toBeUndefined()
  })

  it('exporta pedindo o formato e baixando o arquivo', async () => {
    const fetchMock = mockarRotas({
      [LISTA]: () => [200, VIDEOS],
      'GET /api/v1/videos/exportar': () => new Response('id,title\n', { status: 200, headers: { 'Content-Type': 'text/csv' } }),
    })
    // jsdom não tem createObjectURL nem navegação: os dois ficam simulados só aqui.
    const criarUrl = vi.fn(() => 'blob:videos')
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
    URL.createObjectURL = criarUrl
    URL.revokeObjectURL = vi.fn()
    const clique = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    onTestFinished(() => {
      URL.createObjectURL = original.create
      URL.revokeObjectURL = original.revoke
      clique.mockRestore()
    })
    const user = userEvent.setup()
    render(<GestaoVideos onBack={() => {}} />)
    await lista()

    await user.click(screen.getByRole('button', { name: 'Exportar CSV' }))
    await waitFor(() => expect(criarUrl).toHaveBeenCalledTimes(1))
    expect(chamadasDe(fetchMock, 'GET /api/v1/videos/exportar')[0].url.searchParams.get('formato')).toBe('csv')
    expect(criarUrl.mock.calls[0][0].size).toBe('id,title\n'.length)
    expect(clique).toHaveBeenCalledTimes(1)
  })
})

describe('GestaoVideos: aviso de catálogo mudado', () => {
  it('chama onCatalogoMudou depois de POST, PATCH, DELETE e importar com sucesso, e não no 403/422', async () => {
    let status = 200
    mockarRotas({
      [LISTA]: () => [200, VIDEOS],
      'POST /api/v1/videos': () => (status === 200 ? [201, VIDEOS[0]] : [422, { detail: 'inválido' }]),
      'PATCH /api/v1/videos/tips-1': () => (status === 200 ? [200, VIDEOS[1]] : [403, { detail: 'Forbidden' }]),
      'DELETE /api/v1/videos/sports-1': () => (status === 200 ? new Response(null, { status: 204 }) : [403, { detail: 'Forbidden' }]),
      'POST /api/v1/videos/importar': () => (status === 200 ? [200, { criados: 1, atualizados: 0, erros: [] }] : [422, { detail: 'arquivo' }]),
    })
    const onCatalogoMudou = vi.fn()
    const user = userEvent.setup()
    render(<GestaoVideos onBack={() => {}} onCatalogoMudou={onCatalogoMudou} />)
    await lista()

    async function rodada() {
      await user.click(screen.getByRole('button', { name: '+ Novo vídeo' }))
      const form = screen.getByRole('form', { name: 'Novo vídeo' })
      await user.type(within(form).getByLabelText('Título'), 'N')
      await user.type(within(form).getByLabelText('Categoria'), 'sports')
      await user.type(within(form).getByLabelText('Comunidade (id)'), 'poli')
      await user.type(within(form).getByLabelText('Duração (segundos)'), '9')
      await user.click(within(form).getByRole('button', { name: 'Salvar' }))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Editar Atalhos' }).disabled).toBe(false))
      if (status !== 200) await user.click(screen.getByRole('button', { name: 'Cancelar' }))

      await user.click(screen.getByRole('button', { name: 'Editar Atalhos' }))
      await user.click(screen.getByRole('button', { name: 'Salvar' }))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Remover Gol de placa' }).disabled).toBe(false))
      if (status !== 200) await user.click(screen.getByRole('button', { name: 'Cancelar' }))

      await user.click(screen.getByRole('button', { name: 'Remover Gol de placa' }))
      await user.click(screen.getByRole('button', { name: 'Confirmar remoção' }))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Remover Gol de placa' }).disabled).toBe(false))

      await user.upload(screen.getByLabelText('Arquivo para importar'), new File(['[]'], 'v.json', { type: 'application/json' }))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Exportar CSV' }).disabled).toBe(false))
    }

    status = 403
    await rodada()
    expect(onCatalogoMudou).not.toHaveBeenCalled()

    status = 200
    await rodada()
    expect(onCatalogoMudou).toHaveBeenCalledTimes(4)
  })
})

describe('Profile: entradas das telas novas', () => {
  it('mostra "Gestão de vídeos" só para administrador do sistema, e "Minhas avaliações" para todos', async () => {
    mockarRotas({ 'GET /api/v1/usuarios/me': () => [200, { ...perfilPadrao, isSystemAdmin: true }] })
    render(<Profile path="/profile" onNavigate={() => {}} />)
    expect(await screen.findByRole('button', { name: /Gestão de vídeos/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Minhas avaliações' })).toBeTruthy()
    cleanup()

    mockarRotas({ 'GET /api/v1/usuarios/me': () => [200, perfilPadrao] })
    render(<Profile path="/profile" onNavigate={() => {}} />)
    expect(await screen.findByText('@victor')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Gestão de vídeos/ })).toBeNull()
  })

  it('URL direta /profile/videos: só administrador do sistema abre a tela', async () => {
    mockarRotas({ 'GET /api/v1/usuarios/me': () => [200, perfilPadrao] })
    render(<Profile path="/profile/videos" onNavigate={() => {}} />)
    expect((await screen.findByRole('alert')).textContent).toBe('Você não tem permissão para gerenciar vídeos.')
    expect(screen.queryByRole('button', { name: '+ Novo vídeo' })).toBeNull()
    cleanup()

    mockarRotas({
      'GET /api/v1/usuarios/me': () => [200, { ...perfilPadrao, isSystemAdmin: true }],
      [LISTA]: () => [200, VIDEOS],
    })
    render(<Profile path="/profile/videos" onNavigate={() => {}} />)
    expect(await lista()).toBeTruthy()
  })
})
