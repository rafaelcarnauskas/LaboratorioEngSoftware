import { useEffect, useRef, useState } from 'react'
import { ErroConflito, isEmailTaken, isValidEmail, mensagemDeErro, signUp } from '../orquestrador'
import { OBJETIVOS, ehObjetivo } from '../modelo/objetivos'
import logoMark from '../../assets/finds/icons/logo-mark.svg'
import './Login.css'

const MIN_PASSWORD_LENGTH = 8

const MENSAGEM_EMAIL_EM_USO = 'Já existe uma conta com este e-mail.'
const MENSAGEM_CAMPO_INVALIDO = 'Alguns dados estão inválidos. Confira e tente novamente.'

const emptyForm = { name: '', email: '', password: '', confirmPassword: '', objective: '' }

// Validações locais (síncronas), com os mesmos textos do mock (Requisito 15.4).
function validateLocal(form) {
  const errors = {}

  if (!form.name.trim()) errors.name = 'Informe o nome.'

  if (!form.email.trim()) errors.email = 'Informe o e-mail.'
  else if (!isValidEmail(form.email)) errors.email = 'Informe um e-mail válido.'

  if (!form.password) errors.password = 'Informe a senha.'
  else if (form.password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `A senha precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`
  }

  if (!form.confirmPassword) errors.confirmPassword = 'Confirme a senha.'
  else if (form.confirmPassword !== form.password) errors.confirmPassword = 'As senhas não conferem.'

  // Obrigatório só na tela (F6); na API é opcional.
  if (!ehObjetivo(form.objective)) errors.objective = 'Escolha o que você quer do Choosen.'

  return errors
}

// Validação completa: com o e-mail válido, consulta o Backend para saber se já está
// em uso (4.12). Falha de rede resolve `false`; a decisão final fica com o cadastro (4.13).
async function validate(form) {
  const errors = validateLocal(form)
  if (!errors.email && (await isEmailTaken(form.email))) errors.email = MENSAGEM_EMAIL_EM_USO
  return errors
}

// Campo com rótulo, mensagem de erro ligada por aria-describedby e conteúdo extra
// opcional dentro da caixa (ex.: botão Show/Hide).
function Field({ id, label, error, children, ...inputProps }) {
  const errorId = `${id}-error`

  return (
    <div className="login-field">
      <label htmlFor={id}>{label}</label>
      <div className="login-input">
        <input
          id={id}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          {...inputProps}
        />
        {children}
      </div>
      {error && (
        <p className="login-field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function SignUp({ onSignUp, onGoToLogin }) {
  const [form, setForm] = useState(emptyForm)
  const [showPassword, setShowPassword] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [enviando, setEnviando] = useState(false)

  // A ref bloqueia um segundo envio no mesmo tick, antes do re-render que
  // desabilita o botão (Requisito 12.12).
  const enviandoRef = useRef(false)
  const montadoRef = useRef(false)

  useEffect(() => {
    montadoRef.current = true
    return () => {
      montadoRef.current = false
    }
  }, [])

  function handleChange(event) {
    const { name, value } = event.target
    setForm((current) => ({ ...current, [name]: value }))
    setFieldErrors((current) => ({ ...current, [name]: undefined }))
    setFormError('')
  }

  // Mantém nome e e-mail e limpa só as senhas (4.10, 12.9, 12.10).
  function limparSenhas() {
    setForm((current) => ({ ...current, password: '', confirmPassword: '' }))
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (enviandoRef.current) return

    // Valores do momento do envio, exatamente como digitados (4.1).
    const dados = form

    enviandoRef.current = true
    setEnviando(true)
    setFormError('')

    let perfil
    try {
      const errors = await validate(dados)
      if (!montadoRef.current) return
      setFieldErrors(errors)
      // Com erro de validação, o cadastro não é enviado.
      if (Object.keys(errors).length > 0) return

      // Sem o campo de confirmação de senha (4.1).
      perfil = await signUp({ name: dados.name, email: dados.email, password: dados.password, objective: dados.objective })
    } catch (erro) {
      if (!montadoRef.current) return
      if (erro instanceof ErroConflito) {
        // 409: e-mail já em uso, no campo e no aviso geral (4.10, 15.5).
        setFieldErrors((current) => ({ ...current, email: MENSAGEM_EMAIL_EM_USO }))
        setFormError(MENSAGEM_EMAIL_EM_USO)
        return
      }
      // Conexão, timeout ou 5xx: mensagem do mapa único (4.11, 12.9, 12.10).
      setFormError(mensagemDeErro(erro))
      limparSenhas()
      return
    } finally {
      enviandoRef.current = false
      if (montadoRef.current) setEnviando(false)
    }

    if (!perfil) {
      // 422: o Backend recusou algum campo (4.10).
      if (montadoRef.current) setFormError(MENSAGEM_CAMPO_INVALIDO)
      return
    }

    // Sessão já salva pelo orquestrador; login automático abre a Tela_Inicio (4.6).
    onSignUp(perfil)
  }

  return (
    <main className="login-page" aria-label="Criar sua conta no Choosen">
      <div className="login-brand">
        <img src={logoMark} alt="" width="90" height="90" />
        <p className="login-brand-name">Choosen</p>
      </div>

      <section className="login-card" aria-labelledby="signup-title">
        <header className="login-header">
          <h1 id="signup-title">Crie sua conta</h1>
          <p>Escolha o que assistir, com as comunidades que importam para você.</p>
        </header>

        <form className="login-form" noValidate onSubmit={handleSubmit}>
          {formError && (
            <p className="login-banner" role="alert" data-testid="cadastro-erro">
              {formError}
            </p>
          )}

          <Field
            id="signup-name"
            name="name"
            label="Nome"
            type="text"
            autoComplete="name"
            placeholder="Seu nome"
            value={form.name}
            onChange={handleChange}
            error={fieldErrors.name}
          />

          <Field
            id="signup-email"
            name="email"
            label="E-mail"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={form.email}
            onChange={handleChange}
            error={fieldErrors.email}
          />

          <Field
            id="signup-password"
            name="password"
            label="Senha"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder={`Pelo menos ${MIN_PASSWORD_LENGTH} caracteres`}
            value={form.password}
            onChange={handleChange}
            error={fieldErrors.password}
          >
            <button
              className="login-show-password"
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              aria-pressed={showPassword}
            >
              {showPassword ? 'Ocultar' : 'Mostrar'}
            </button>
          </Field>

          <Field
            id="signup-confirm-password"
            name="confirmPassword"
            label="Confirmar senha"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder="Repita a senha"
            value={form.confirmPassword}
            onChange={handleChange}
            error={fieldErrors.confirmPassword}
          />

          <div className="login-field">
            <label htmlFor="signup-objective">O que você quer do Choosen?</label>
            <div className="login-input">
              <select
                id="signup-objective"
                name="objective"
                value={form.objective}
                onChange={handleChange}
                aria-invalid={Boolean(fieldErrors.objective)}
                aria-describedby={fieldErrors.objective ? 'signup-objective-error' : undefined}
              >
                <option value="">Escolha uma opção</option>
                {OBJETIVOS.map((o) => <option key={o.valor} value={o.valor}>{o.label}</option>)}
              </select>
            </div>
            {fieldErrors.objective && (
              <p className="login-field-error" id="signup-objective-error" role="alert">{fieldErrors.objective}</p>
            )}
          </div>

          <button
            className="login-submit"
            type="submit"
            data-testid="cadastro-criar"
            disabled={enviando}
            aria-busy={enviando}
          >
            {enviando ? 'Criando conta…' : 'Criar conta'}
          </button>
        </form>

        <p className="login-signup">
          Já tem conta?{' '}
          <button
            className="login-link login-link--strong"
            type="button"
            onClick={onGoToLogin}
            data-testid="ir-para-login"
          >
            Entrar
          </button>
        </p>
      </section>
    </main>
  )
}

export default SignUp
