import { useEffect, useRef, useState } from 'react'
import { isValidEmail, logIn, mensagemDeErro } from '../orquestrador'
import logoMark from '../../assets/finds/icons/logo-mark.svg'
import './Login.css'

const MENSAGEM_CREDENCIAIS_INVALIDAS = 'E-mail ou senha incorretos. Tente novamente.'
const MENSAGEM_CAMPOS_OBRIGATORIOS = 'Informe o e-mail e a senha.'

function validate(email, password) {
  const errors = {}

  if (!email.trim()) errors.email = 'Informe o e-mail.'
  else if (!isValidEmail(email)) errors.email = 'Informe um e-mail válido.'

  // Senha só com espaços conta como vazia (Requisito 3.9).
  if (!password.trim()) errors.password = 'Informe a senha.'

  return errors
}

function Login({ onLogin, onCreateAccount, onForgotPassword }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [enviando, setEnviando] = useState(false)

  // A ref bloqueia um segundo envio no mesmo tick, antes do re-render que
  // desabilita o botão (Requisito 3.11).
  const enviandoRef = useRef(false)
  const montadoRef = useRef(false)

  useEffect(() => {
    montadoRef.current = true
    return () => {
      montadoRef.current = false
    }
  }, [])

  function handleEmailChange(event) {
    setEmail(event.target.value)
    setFieldErrors((current) => ({ ...current, email: undefined }))
    setFormError('')
  }

  function handlePasswordChange(event) {
    setPassword(event.target.value)
    setFieldErrors((current) => ({ ...current, password: undefined }))
    setFormError('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (enviandoRef.current) return

    // Validação local: com erro, o Orquestrador_Acesso não é acionado (3.9).
    const errors = validate(email, password)
    setFieldErrors(errors)
    if (errors.email || errors.password) {
      const algumVazio = !email.trim() || !password.trim()
      setFormError(algumVazio ? MENSAGEM_CAMPOS_OBRIGATORIOS : '')
      return
    }

    enviandoRef.current = true
    setEnviando(true)
    setFormError('')

    let perfil
    try {
      // E-mail e senha exatamente como digitados (3.1).
      perfil = await logIn(email, password)
    } catch (erro) {
      // Conexão, timeout ou 5xx: mensagem do mapa único (3.10, 12.9, 12.10).
      if (montadoRef.current) {
        setFormError(mensagemDeErro(erro))
        setPassword('')
      }
      return
    } finally {
      enviandoRef.current = false
      if (montadoRef.current) setEnviando(false)
    }

    if (!perfil) {
      // 401/422: mensagem genérica, mantém o e-mail e limpa a senha (3.7).
      if (montadoRef.current) {
        setFormError(MENSAGEM_CREDENCIAIS_INVALIDAS)
        setPassword('')
      }
      return
    }

    // Sessão já salva pelo orquestrador; App abre a Tela_Inicio (3.6).
    onLogin(perfil)
  }

  return (
    <main className="login-page" aria-label="Entrar no Choosen">
      <div className="login-brand">
        <img src={logoMark} alt="" width="90" height="90" />
        <p className="login-brand-name">Choosen</p>
      </div>

      <section className="login-card" aria-labelledby="login-title">
        <header className="login-header">
          <h1 id="login-title">Bem-vindo de volta</h1>
          <p>Entre para continuar assistindo ao que você escolhe.</p>
        </header>

        <form className="login-form" noValidate onSubmit={handleSubmit}>
          {formError && (
            <p className="login-banner" role="alert" data-testid="login-erro">
              {formError}
            </p>
          )}

          <div className="login-field">
            <label htmlFor="login-email">E-mail</label>
            <div className="login-input">
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={handleEmailChange}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
              />
            </div>
            {fieldErrors.email && (
              <p className="login-field-error" id="login-email-error" role="alert">
                {fieldErrors.email}
              </p>
            )}
          </div>

          <div className="login-field">
            <label htmlFor="login-password">Senha</label>
            <div className="login-input">
              <input
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={handlePasswordChange}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
              />
              <button
                className="login-show-password"
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-pressed={showPassword}
              >
                {showPassword ? 'Ocultar' : 'Mostrar'}
              </button>
            </div>
            {fieldErrors.password && (
              <p className="login-field-error" id="login-password-error" role="alert">
                {fieldErrors.password}
              </p>
            )}
          </div>

          <div className="login-forgot-row">
            <button
              className="login-link"
              type="button"
              onClick={onForgotPassword}
              data-testid="ir-para-recuperar-senha"
            >
              Esqueceu a senha?
            </button>
          </div>

          <button
            className="login-submit"
            type="submit"
            data-testid="login-entrar"
            disabled={enviando}
            aria-busy={enviando}
          >
            {enviando ? 'Entrando…' : 'Entrar'}
          </button>
        </form>

        <p className="login-signup">
          Ainda não tem conta?{' '}
          <button
            className="login-link login-link--strong"
            type="button"
            onClick={onCreateAccount}
            data-testid="ir-para-cadastro"
          >
            Criar conta
          </button>
        </p>
      </section>
    </main>
  )
}

export default Login
