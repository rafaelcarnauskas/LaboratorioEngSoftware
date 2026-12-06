//renderização e comentários da Tela_Finds.
//
// Os quatro rodam contra `Finds.jsx` montado de verdade, contra o
// catálogo real de finds — o componente é o dono dos contratos de seletor
// (`data-find-id`, `data-testid="abrir-comentarios"`, `acao-principal`,
// `lista-comentarios`) e das mensagens de feedback, então não há função pura
// equivalente a testar.
//
// jsdom não tem IntersectionObserver: `useFocusedFind` desliga o rastreio em
// silêncio, o que é exatamente o comportamento documentado. Nenhum stub é
// necessário porque nenhuma destas propriedades fala de foco.
// `React` entra explicitamente porque o transform de JSX destes testes é o
// clássico (`React.createElement`), não o automático do build.
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest'
import { cleanup, render, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import fc from 'fast-check'
import Finds from './Finds'
import { finds } from '../modelo/finds'
import { communities } from '../../2-comunidades/modelo/communities'
import { selectFinds } from '../modelo/findsIndex'

// Testes de renderização são caros; 25 iterações por propriedade.
const RUNS = 25

// 25 montagens com interação de teclado passam folgado dos 5s padrão do Vitest.
const PROPERTY_TIMEOUT_MS = 120_000

afterEach(cleanup)

// --- geradores -----------------------------------------------------------

// Abertura por comunidade, com um subconjunto qualquer dos nichos dela
// (vazio = todos). Espelha a forma como App.jsx monta a tela.
const byCommunity = fc.constantFrom(...communities).chain((community) =>
  fc.record({
    category: fc.constant(null),
    communityId: fc.constant(community.id),
    niches: fc.subarray(community.niches.map((niche) => niche.id)),
  }),
)

// Abertura por categoria, incluindo grafias que exercitam o `categoryKey`.
const byCategory = fc.constantFrom('sports', 'cute', 'Sports', ' Cute ', 'humor').map((category) => ({
  category,
  communityId: null,
  niches: [],
}))

const feedScenario = fc.oneof(byCommunity, byCategory)

// Alfabeto seguro para `user-event`: sem `{`, `[` nem `\t`, que o teclado
// virtual interpreta como comandos de tecla.
const safeChar = fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCNZ0123456789 .,!?-ãéç'.split(''))

const validComment = fc
  .string({ unit: safeChar, minLength: 1, maxLength: 24 })
  .filter((text) => text.trim().length > 0)

// Um find concreto e o filtro que garante a presença dele no feed.
const findScenario = fc.constantFrom(...finds).map((find) => ({
  find,
  communityId: find.communityId,
  niches: [find.nicheId],
}))

function formatCount(count) {
  return count.toLocaleString('pt-BR')
}

describe('Finds — renderização do feed', () => {
  // **Cada find renderizado expõe autor, avatar, legenda e
  // `data-find-id`**

  it('renderiza cada find do filtro com autor, avatar, legenda e data-find-id, sem a barra superior do template', () => {
    fc.assert(
      fc.property(feedScenario, ({ category, communityId, niches }) => {
        cleanup()

        const expected = selectFinds({ category, communityId, niches })
        const { container } = render(
          <Finds category={category} communityId={communityId} niches={niches} />,
        )

        // A tela deixou de usar a barra e os ícones do template do Instagram.
        expect(container.querySelector('.finds-topbar')).toBeNull()

        const posts = [...container.querySelectorAll('.finds-post')]
        expect(posts.map((post) => post.dataset.findId)).toEqual(expected.map((find) => find.id))

        posts.forEach((post, index) => {
          const find = expected[index]

          expect(post.getAttribute('data-find-id')).toBe(find.id)
          expect(within(post).getByText(`@${find.author}`)).toBeTruthy()
          expect(post.querySelector('.finds-avatar').getAttribute('src')).toBe(find.avatar)
          expect(post.querySelector('.finds-caption-text').textContent).toBe(find.caption)
        })
      }),
      { numRuns: RUNS },
    )
  }, PROPERTY_TIMEOUT_MS)
})

describe('Finds — ações e comunidades', () => {
  it('alterna a curtida com a marca Choosen e atualiza o contador', async () => {
    const find = finds[0]
    const user = userEvent.setup()
    const { container } = render(<Finds communityId={find.communityId} niches={[find.nicheId]} />)
    const post = within(container.querySelector(`[data-find-id="${find.id}"]`))
    const like = post.getByTestId('acao-curtir')

    expect(like.getAttribute('aria-pressed')).toBe('false')
    expect(like.getAttribute('aria-label')).toBe('Curtir')
    expect(like.textContent).toBe(formatCount(find.likes))

    await user.click(like)

    expect(like.getAttribute('aria-pressed')).toBe('true')
    expect(like.getAttribute('aria-label')).toBe('Remover curtida')
    expect(like.textContent).toBe(formatCount(find.likes + 1))
    expect(like.querySelector('.finds-like-mark--liked')).toBeTruthy()
    expect(like.querySelectorAll('.finds-like-mark > span')).toHaveLength(1)

    await user.click(like)

    expect(like.getAttribute('aria-pressed')).toBe('false')
    expect(like.textContent).toBe(formatCount(find.likes))
  })

  it('substitui recomendações de perfis por comunidades: o card abre e "Participar" é um botão à parte', async () => {
    const user = userEvent.setup()
    const joined = []
    const left = []
    const opened = []
    const props = {
      communityId: 'vida-de-pet',
      onJoinCommunity: (communityId) => joined.push(communityId),
      onLeaveCommunity: (communityId) => left.push(communityId),
      onOpenCommunity: (communityId) => opened.push(communityId),
    }
    const { container, getByRole, queryByText, rerender } = render(<Finds {...props} />)
    const side = within(container.querySelector('.finds-side'))

    expect(getByRole('heading', { name: 'Comunidades relacionadas' })).toBeTruthy()
    expect(queryByText('Sugestões para você')).toBeNull()
    expect(container.querySelector('.finds-menu')).toBeNull()
    expect(side.queryByRole('button', { name: 'Abrir a comunidade Vida de Pet' })).toBeNull()

    // Clicar no card só abre: não entra nem sai.
    await user.click(side.getByRole('button', { name: 'Abrir a comunidade Poli USP' }))
    expect([opened, joined, left]).toEqual([['poli-usp'], [], []])

    const participar = side.getByRole('button', { name: 'Participar de Poli USP' })
    expect([participar.textContent, participar.getAttribute('aria-pressed')]).toEqual(['Participar', 'false'])
    await user.click(participar)
    expect(joined).toEqual(['poli-usp'])

    rerender(<Finds {...props} memberships={[{ id: 'poli-usp' }]} />)
    const participando = side.getByRole('button', { name: 'Participar de Poli USP' })
    expect([participando.textContent, participando.getAttribute('aria-pressed')]).toEqual(['Participando', 'true'])
    await user.click(participando)
    expect(left).toEqual(['poli-usp'])
  })

  it('autor e capa sem arquivo são só conteúdo, sem botões sem efeito nem "Seguir"', () => {
    const find = finds.find((item) => !(item.midias?.length > 0))
    const { container } = render(<Finds communityId={find.communityId} niches={[find.nicheId]} />)
    const post = container.querySelector(`[data-find-id="${find.id}"]`)

    expect(within(post).queryByRole('button', { name: /Ver perfil de|Seguir|Reproduzir vídeo/ })).toBeNull()
    expect(post.querySelector('[data-testid="acao-seguir"]')).toBeNull()
    expect(within(post).getByText(`@${find.author}`).closest('button')).toBeNull()
    expect(post.querySelector('.finds-video-image').closest('button')).toBeNull()
  })
})

describe('Finds — salvar em listas', () => {
  // jsdom não implementa <dialog>.showModal/close.
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', '') }
    HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open') }
  })

  it('"Salvar" abre o diálogo da Busca, grava em onListsChange e avisa no rodapé do feed', async () => {
    const find = finds[0]
    const lists = [
      { id: 'l1', name: 'Favoritos', description: '', tone: 'gold', videoIds: [], updatedAt: 1 },
      { id: 'l2', name: 'Depois', description: '', tone: 'gold', videoIds: [], updatedAt: 1 },
    ]
    const onListsChange = vi.fn()
    const user = userEvent.setup()
    const { container, getByRole, getByTestId, rerender } = render(
      <Finds communityId={find.communityId} niches={[find.nicheId]} lists={lists} onListsChange={onListsChange} />,
    )
    const salvar = () => container.querySelector(`[data-find-id="${find.id}"] [data-testid="acao-salvar"]`)
    expect(salvar().getAttribute('aria-pressed')).toBe('false')

    await user.click(salvar())
    const dialog = within(getByRole('dialog', { name: 'Salvar em listas' }))
    expect(dialog.getByText(find.title)).toBeTruthy()
    await user.click(dialog.getByRole('checkbox', { name: /Favoritos/ }))
    await user.click(dialog.getByRole('checkbox', { name: /Depois/ }))
    await user.click(dialog.getByRole('button', { name: 'Salvar alterações' }))

    expect(onListsChange).toHaveBeenCalledTimes(1)
    const [nextLists] = onListsChange.mock.calls[0]
    expect(nextLists.map((list) => list.videoIds)).toEqual([[find.id], [find.id]])
    expect(getByTestId('aviso-finds').textContent).toBe(`“${find.title}” salvo em 2 listas.`)
    expect(container.querySelector('dialog')).toBeNull()

    // Com o vídeo numa lista, o marcador fica ativo.
    rerender(<Finds communityId={find.communityId} niches={[find.nicheId]} lists={nextLists} onListsChange={onListsChange} />)
    expect(salvar().getAttribute('aria-pressed')).toBe('true')
  })
})

describe('Finds — comentário válido', () => {
  // **Submissão de comentário válido insere no topo e incrementa o
  // contador**

  it('insere cada comentário no topo da lista, preserva os anteriores e soma ao contador inicial', async () => {
    await fc.assert(
      fc.asyncProperty(
        findScenario,
        fc.array(validComment, { minLength: 1, maxLength: 3 }),
        async ({ find, communityId, niches }, texts) => {
          cleanup()

          const user = userEvent.setup()
          const { container } = render(<Finds communityId={communityId} niches={niches} />)

          const post = container.querySelector(`[data-find-id="${find.id}"]`)
          const panel = within(post)

          await user.click(panel.getByTestId('abrir-comentarios'))

          const submitted = []

          for (const text of texts) {
            await user.type(panel.getByLabelText('Comentário'), text)
            await user.click(panel.getByTestId('acao-principal'))

            submitted.unshift(text.trim())

            // Inserção no topo, com os anteriores logo abaixo e na ordem.
            const items = [...panel.getByTestId('lista-comentarios').querySelectorAll('li')]
            expect(items).toHaveLength(submitted.length)
            expect(items.map((item) => item.textContent)).toEqual(
              // Sem sessão, o autor do comentário novo é "você".
              // Cada um traz o atalho para compartilhar no WhatsApp.
              submitted.map((value) => `você ${value}Compartilhar no WhatsApp`),
            )

            // Contador = commentCount inicial + quantidade submetida.
            expect(panel.getByTestId('abrir-comentarios').textContent).toBe(
              formatCount(find.commentCount + submitted.length),
            )
          }
        },
      ),
      { numRuns: RUNS },
    )
  }, PROPERTY_TIMEOUT_MS)

  // **Comentário válido anuncia confirmação em `role="status"`**

  it('anuncia "Comentário publicado." em role="status" após a submissão', async () => {
    await fc.assert(
      fc.asyncProperty(findScenario, validComment, async ({ find, communityId, niches }, text) => {
        cleanup()

        const user = userEvent.setup()
        const { container } = render(<Finds communityId={communityId} niches={niches} />)

        const panel = within(container.querySelector(`[data-find-id="${find.id}"]`))

        await user.click(panel.getByTestId('abrir-comentarios'))
        await user.type(panel.getByLabelText('Comentário'), text)
        await user.click(panel.getByTestId('acao-principal'))

        expect(panel.getByRole('status').textContent).toBe('Comentário publicado.')
      }),
      { numRuns: RUNS },
    )
  }, PROPERTY_TIMEOUT_MS)
})

describe('Finds — comentário em branco', () => {
  // **Comentário em branco é rejeitado sem alterar estado**

  it('rejeita string vazia ou só com espaços, mantendo lista e contador e anunciando em role="alert"', async () => {
    await fc.assert(
      fc.asyncProperty(
        findScenario,
        // Zero a quatro espaços: a string vazia está incluída.
        fc.integer({ min: 0, max: 4 }),
        // Um comentário válido antes do branco em metade dos casos: o estado
        // "inalterado" precisa ser testado também quando já existe conteúdo.
        fc.option(validComment, { nil: null }),
        async ({ find, communityId, niches }, spaces, seed) => {
          cleanup()

          const user = userEvent.setup()
          const { container } = render(<Finds communityId={communityId} niches={niches} />)

          const panel = within(container.querySelector(`[data-find-id="${find.id}"]`))
          const input = () => panel.getByLabelText('Comentário')

          await user.click(panel.getByTestId('abrir-comentarios'))

          if (seed !== null) {
            await user.type(input(), seed)
            await user.click(panel.getByTestId('acao-principal'))
          }

          const expectedCount = formatCount(find.commentCount + (seed === null ? 0 : 1))
          const before = panel.queryByTestId('lista-comentarios')?.innerHTML ?? null

          if (spaces > 0) await user.type(input(), ' '.repeat(spaces))
          await user.click(panel.getByTestId('acao-principal'))

          // Lista e contador intactos.
          expect(panel.queryByTestId('lista-comentarios')?.innerHTML ?? null).toBe(before)
          expect(panel.getByTestId('abrir-comentarios').textContent).toBe(expectedCount)

          // E a recusa é anunciada como erro, não como confirmação.
          expect(panel.getByRole('alert').textContent).toBe(
            'Escreva um comentário antes de publicar.',
          )
          expect(panel.queryByRole('status')).toBeNull()
        },
      ),
      { numRuns: RUNS },
    )
  }, PROPERTY_TIMEOUT_MS)
})
