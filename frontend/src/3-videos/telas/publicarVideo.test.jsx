// Publicar vídeo: qualquer usuário arrasta/escolhe o arquivo, vê o progresso e gerencia os seus.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PublicarVideo from './PublicarVideo'
import { installLocalStorageStub } from '../../tests/helpers/localStorageStub'
import { semearSessao } from '../../tests/helpers/sessaoValida'
import { chamadasDe, mockarRotas } from '../../tests/helpers/fetchRotas'

const COMUNIDADES = [{ id: 'poli-usp', nome: 'Poli USP', nichos: [{ id: 'basquete', nome: 'Basquete' }] }]
const PUBLICADO = { id: 'abc', title: 'Meu treino', duration: 125, midias: [{ q: 360 }, { q: 720 }] }

// XHR falso: guarda o pedido e deixa o teste disparar progresso e resposta.
class XhrFalso {
  static ultimo = null
  constructor() { this.upload = {}; this.headers = {}; XhrFalso.ultimo = this }
  open(metodo, url) { this.metodo = metodo; this.url = url }
  setRequestHeader(nome, valor) { this.headers[nome] = valor }
  send(corpo) { this.corpo = corpo }
  responder(status, corpo) {
    this.status = status
    this.responseText = JSON.stringify(corpo)
    this.onload()
  }
}

let restore = () => {}
beforeEach(() => {
  const instalado = installLocalStorageStub()
  semearSessao(instalado.storage)
  restore = instalado.restore
  vi.stubGlobal('XMLHttpRequest', XhrFalso)
})
afterEach(() => {
  cleanup()
  restore()
  vi.unstubAllGlobals()
})

const video = (nome = 'treino.mp4') => new File(['x'.repeat(10)], nome, { type: 'video/mp4' })

describe('PublicarVideo', () => {
  it('arrasta o vídeo, mostra o progresso e publica com os campos e o token', async () => {
    mockarRotas({
      'GET /api/v1/comunidades': () => [200, COMUNIDADES],
      'GET /api/v1/videos/meus': () => [200, []],
    })
    const aoMudar = vi.fn()
    const user = userEvent.setup()
    render(<PublicarVideo onBack={() => {}} onCatalogoMudou={aoMudar} />)

    expect(await screen.findByText('Você ainda não publicou vídeos.')).toBeTruthy()
    const publicar = screen.getByRole('button', { name: 'Publicar' })
    expect(publicar.disabled).toBe(true)

    fireEvent.drop(screen.getByRole('button', { name: /Arraste o vídeo/ }), { dataTransfer: { files: [video()] } })
    expect(screen.getByLabelText('Título').value).toBe('treino')  // título sugerido pelo nome do arquivo
    await user.clear(screen.getByLabelText('Título'))
    await user.type(screen.getByLabelText('Título'), 'Meu treino')
    await user.selectOptions(screen.getByLabelText('Categoria'), 'sports')
    await user.selectOptions(await screen.findByLabelText('Comunidade'), 'poli-usp')
    await user.selectOptions(screen.getByLabelText('Nicho (opcional)'), 'basquete')
    await user.click(publicar)

    const xhr = XhrFalso.ultimo
    expect(xhr.metodo).toBe('POST')
    expect(xhr.url).toMatch(/\/api\/v1\/videos\/enviar$/)
    expect(xhr.headers.Authorization).toBe('Bearer token-de-teste')
    expect(xhr.corpo.get('title')).toBe('Meu treino')
    expect(xhr.corpo.get('category')).toBe('sports')
    expect(xhr.corpo.get('communityId')).toBe('poli-usp')
    expect(xhr.corpo.get('nicheId')).toBe('basquete')
    expect(xhr.corpo.get('arquivo').name).toBe('treino.mp4')

    xhr.upload.onprogress({ lengthComputable: true, loaded: 5, total: 10 })
    expect((await screen.findByRole('status')).textContent).toContain('50%')
    xhr.upload.onprogress({ lengthComputable: true, loaded: 10, total: 10 })
    expect(await screen.findByText(/Convertendo o vídeo/)).toBeTruthy()
    xhr.responder(201, PUBLICADO)

    expect(await screen.findByText('“Meu treino” publicado (2:05).')).toBeTruthy()
    const meus = screen.getByRole('list', { name: 'Seus vídeos' })
    expect(within(meus).getByText('2:05 · 360p / 720p')).toBeTruthy()
    expect(aoMudar).toHaveBeenCalledTimes(1)
  })

  it('recusa arquivo que não é vídeo e mostra o erro do servidor', async () => {
    mockarRotas({
      'GET /api/v1/comunidades': () => [200, COMUNIDADES],
      'GET /api/v1/videos/meus': () => [200, []],
    })
    const user = userEvent.setup({ applyAccept: false })
    render(<PublicarVideo onBack={() => {}} />)

    await user.upload(screen.getByTestId('arquivo-video'), new File(['x'], 'nota.txt', { type: 'text/plain' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Escolha um arquivo de vídeo.')

    await user.upload(screen.getByTestId('arquivo-video'), video())
    await user.selectOptions(screen.getByLabelText('Categoria'), 'sports')
    await user.selectOptions(await screen.findByLabelText('Comunidade'), 'poli-usp')
    await user.click(screen.getByRole('button', { name: 'Publicar' }))
    XhrFalso.ultimo.responder(422, { detail: 'O arquivo não é um vídeo válido.' })
    expect((await screen.findByRole('alert')).textContent).toBe('O arquivo não é um vídeo válido.')
  })

  it('remove um vídeo próprio só depois de confirmar', async () => {
    const fetchMock = mockarRotas({
      'GET /api/v1/comunidades': () => [200, COMUNIDADES],
      'GET /api/v1/videos/meus': () => [200, [PUBLICADO]],
      'DELETE /api/v1/videos/abc': () => [204, null],
    })
    const user = userEvent.setup()
    render(<PublicarVideo onBack={() => {}} />)

    await user.click(await screen.findByRole('button', { name: 'Remover Meu treino' }))
    expect(chamadasDe(fetchMock, 'DELETE /api/v1/videos/abc')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Confirmar remoção' }))
    expect(await screen.findByText('Você ainda não publicou vídeos.')).toBeTruthy()
    expect(chamadasDe(fetchMock, 'DELETE /api/v1/videos/abc')).toHaveLength(1)
  })
})
