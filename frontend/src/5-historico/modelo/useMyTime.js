import { useEffect, useState } from 'react'
import { apiAtiva, carregarPreferencias, erroApi, salvarPreferencias } from '../servico'

// Uma chave por usuário: `choosen.mytime.v1.<usuarioId>`. A chave antiga, sem
// sufixo, é apagada: não dá para saber de quem era.
const legacyKey = 'choosen.mytime.v1'
const keyFor = (dono) => `${legacyKey}.${dono}`
const reminderKeys = ['bedtime', 'screenTime', 'weekly']

const donoDe = (usuarioId) => (usuarioId === undefined || usuarioId === null || usuarioId === '' ? null : String(usuarioId))

export const limitOptions = [30, 45, 60, 90, 120]

const defaults = {
  dailyLimit: 60,
  reminders: { bedtime: true, screenTime: true, weekly: false },
}

export function isValidSettings(settings) {
  return (
    settings !== null && typeof settings === 'object' &&
    limitOptions.includes(settings.dailyLimit) &&
    settings.reminders !== null && typeof settings.reminders === 'object' &&
    reminderKeys.every((key) => typeof settings.reminders[key] === 'boolean') &&
    Object.keys(settings.reminders).length === 3
  )
}

// Sem usuário: os padrões, sem ler nem gravar nada.
function loadSettings(dono) {
  if (dono === null) return { dono, settings: defaults, storageError: '' }
  try {
    const saved = localStorage.getItem(keyFor(dono))
    if (saved === null) return { dono, settings: defaults, storageError: '' }

    const settings = JSON.parse(saved)
    if (!isValidSettings(settings)) throw new Error('Invalid saved settings')

    return { dono, settings, storageError: '' }
  } catch {
    return {
      dono,
      settings: defaults,
      storageError: 'Não foi possível carregar suas preferências de tempo. As alterações continuarão disponíveis nesta sessão.',
    }
  }
}

export default function useMyTime(usuario) {
  const dono = donoDe(usuario)
  const [saved, setState] = useState(() => loadSettings(dono))
  const usarApi = apiAtiva && dono !== null

  // Troca de usuário (ou logout): recarrega da chave do novo dono já neste render.
  let state = saved
  if (saved.dono !== dono) {
    state = loadSettings(dono)
    setState(state)
  }

  useEffect(() => {
    try {
      localStorage.removeItem(legacyKey)
    } catch {
      // Sem acesso ao armazenamento: nada a apagar.
    }
  }, [])

  useEffect(() => {
    if (!usarApi) return
    let ativo = true
    carregarPreferencias(usuario)
      .then((settings) => { if (ativo) setState({ dono, settings, storageError: '' }) })
      .catch(() => { if (ativo) setState((current) => ({ ...current, storageError: erroApi })) })
    return () => { ativo = false }
  }, [usarApi, usuario, dono])

  function updateSettings(settings) {
    if (usarApi) {
      salvarPreferencias(usuario, settings).catch(() => setState((current) => ({ ...current, storageError: erroApi })))
    }
    let storageError = ''
    if (dono !== null) {
      try {
        localStorage.setItem(keyFor(dono), JSON.stringify(settings))
      } catch {
        storageError = 'Seu navegador não conseguiu salvar estas preferências. Elas continuarão disponíveis nesta sessão.'
      }
    }
    setState({ dono, settings, storageError })
  }

  // Nothing the application writes may fail its own read validation, so a limit
  // outside limitOptions and an unknown reminder key are ignored in silence.
  function setDailyLimit(dailyLimit) {
    if (!limitOptions.includes(dailyLimit)) return
    updateSettings({ ...state.settings, dailyLimit })
  }

  function toggleReminder(key) {
    if (!reminderKeys.includes(key)) return
    updateSettings({
      ...state.settings,
      reminders: { ...state.settings.reminders, [key]: !state.settings.reminders[key] },
    })
  }

  return { settings: state.settings, storageError: state.storageError, setDailyLimit, toggleReminder, updateSettings }
}
