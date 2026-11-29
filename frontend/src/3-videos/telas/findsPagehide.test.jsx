// F5: fechar a aba no meio de um vídeo não perde o tempo, e o desmontar não envia de novo.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import Finds from './Finds'
import { selectFinds } from '../modelo/findsIndex'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('Finds: pagehide', () => {
  it('envia a visualização pendente com keepalive e zera o acumulado', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(0)
    const onFindWatched = vi.fn()
    const { unmount } = render(<Finds category="sports" onFindWatched={onFindWatched} />)
    const primeiro = selectFinds({ category: 'sports' })[0]

    vi.setSystemTime(40_000)
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(onFindWatched).toHaveBeenCalledTimes(1)
    expect(onFindWatched).toHaveBeenCalledWith(primeiro.id, 40, { keepalive: true }) // duração desconhecida: teto de 90 s

    vi.setSystemTime(41_000) // 1 s depois: abaixo da permanência mínima, nada a enviar
    unmount()
    expect(onFindWatched).toHaveBeenCalledTimes(1)
  })
})
