'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useAuth, useClerk, useSignIn } from '@clerk/nextjs'
import { ArrowLeft, Lock } from 'lucide-react'

import {
  AuthAlert,
  AuthBackButton,
  AuthDivider,
  AuthField,
  AuthGoogleButton,
  AuthHeading,
  AuthSubmitButton,
  AuthTransition,
  CodeResend,
  OtpInput,
  PasswordField,
  PasswordStrength,
} from '@/products/auth/frontend/components/AuthFormParts'
import { getAuthErrorMessage } from '@/products/auth/frontend/components/authErrors'
import styles from './AuthLogin.module.css'

const submitClassName = 'h-[54px] text-base'
/** The last email that signed in on this device, so returning users only type the password. */
const LAST_EMAIL_KEY = 'otto:last-email'
const readLastEmail = () => { try { return window.localStorage.getItem(LAST_EMAIL_KEY) || '' } catch { return '' } }
const saveLastEmail = (value: string) => { try { window.localStorage.setItem(LAST_EMAIL_KEY, value) } catch { /* private mode */ } }
const inviteTicket = () => { try { return new URLSearchParams(window.location.search).get('__clerk_ticket') || '' } catch { return '' } }
/** How this device signed in last time (password or Google), for the "Último usado" tag, as on Ramp. */
const LAST_METHOD_KEY = 'otto:last-method'
type SignInMethod = 'senha' | 'google'
const readLastMethod = (): SignInMethod | '' => { try { const value = window.localStorage.getItem(LAST_METHOD_KEY); return value === 'senha' || value === 'google' ? value : '' } catch { return '' } }
const saveLastMethod = (value: SignInMethod) => { try { window.localStorage.setItem(LAST_METHOD_KEY, value) } catch { /* private mode */ } }
/** Why the session ended (idle timeout or the 7-day limit), sent by SessionGuard. */
const exitReason = () => { try { return new URLSearchParams(window.location.search).get('motivo') || '' } catch { return '' } }
/**
 * Where to go after signing in: back to the page that asked for the login (redirect_url, same site only), through
 * /onboarding, which still sets up a new account first. Without it, /onboarding opens the company's start page.
 */
export function signInDestination() {
  try {
    const raw = new URLSearchParams(window.location.search).get('redirect_url')
    if (!raw) return '/onboarding'
    const url = new URL(raw, window.location.origin)
    if (url.origin !== window.location.origin || url.pathname === '/' || /^\/(login|sign-in|sign-up|sso-callback|onboarding)(\/|$)/.test(url.pathname)) return '/onboarding'
    return `/onboarding?next=${encodeURIComponent(url.pathname + url.search + url.hash)}`
  } catch { return '/onboarding' }
}

type SignInStep = 'email' | 'password' | 'recovery-code' | 'new-password' | 'mfa'
type MfaStrategy = 'email_code' | 'phone_code' | 'totp' | 'backup_code'

export function SignInFlow() {
  const router = useRouter()
  const { isLoaded, isSignedIn } = useAuth()
  const clerk = useClerk()
  const { signIn, errors, fetchStatus } = useSignIn()
  const navigating = useRef(false)
  const [email, setEmail] = useState(readLastEmail)
  const [step, setStep] = useState<SignInStep>(() => readLastEmail() ? 'password' : 'email')
  const [lastMethod] = useState(readLastMethod)
  const [reason] = useState(exitReason)
  const [redirecting, setRedirecting] = useState(false)
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [code, setCode] = useState('')
  const [generalError, setGeneralError] = useState('')
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [newPasswordVisible, setNewPasswordVisible] = useState(false)
  const [mfaStrategy, setMfaStrategy] = useState<MfaStrategy>('totp')
  const [newDevice, setNewDevice] = useState(false)
  const [resendIn, setResendIn] = useState(0)

  const loading = fetchStatus === 'fetching'
  const fieldErrors = useMemo(() => ({
    code: errors.fields.code ? getAuthErrorMessage(errors.fields.code, '') : '',
    email: errors.fields.identifier ? getAuthErrorMessage(errors.fields.identifier, '') : '',
    password: errors.fields.password ? getAuthErrorMessage(errors.fields.password, '') : '',
  }), [errors.fields.code, errors.fields.identifier, errors.fields.password])

  useEffect(() => {
    if (isLoaded && isSignedIn && !navigating.current) { navigating.current = true; router.replace(signInDestination()) }
  }, [isLoaded, isSignedIn, router])

  // Enquanto a pessoa digita, o navegador já baixa o código do ERP (a primeira tela abre mais rápido depois do login).
  useEffect(() => { router.prefetch('/erp') }, [router])

  // Arriving from an invitation link, or back from Google with a second factor to confirm: continue right away.
  const resumed = useRef(false)
  useEffect(() => {
    if (resumed.current) return
    resumed.current = true
    const ticket = inviteTicket()
    const run = async () => {
      try {
        if (ticket) {
          setRedirecting(true)
          const result = await signIn.ticket({ ticket })
          if (result.error) throw result.error
          await continueFromStatus()
        } else if (signIn.status === 'needs_second_factor' || (signIn.status as string) === 'needs_client_trust') {
          await prepareMfa()
        }
      } catch (error) {
        setRedirecting(false)
        setGeneralError(getAuthErrorMessage(error, 'Não foi possível abrir o convite. Entre com seu e-mail e senha.'))
      }
    }
    void run()
    // Runs once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (resendIn <= 0) return
    const timer = window.setInterval(() => setResendIn((value) => Math.max(0, value - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [resendIn])

  async function finishSignIn() {
    const result = await signIn.finalize()
    if (result.error) throw result.error
    if (email.trim()) saveLastEmail(email.trim())
    saveLastMethod('senha')
    setRedirecting(true)
    // Sessão que nasce pendente (o Clerk pede para escolher a empresa): escolhe aqui mesmo, sem passar pela página
    // /entrando. Uma ida a menos até o ERP.
    const session = clerk.session
    if (session?.status === 'pending') {
      const memberships = await clerk.user?.getOrganizationMemberships()
      const organization = memberships?.data[0]?.organization.id
      if (organization) await clerk.setActive({ session: session.id, organization })
    }
    if (!navigating.current) { navigating.current = true; router.replace(signInDestination()) }
  }

  async function prepareMfa() {
    const preferred = signIn.supportedSecondFactors.find((factor) => factor.strategy === 'totp')
      || signIn.supportedSecondFactors.find((factor) => factor.strategy === 'email_code')
      || signIn.supportedSecondFactors.find((factor) => factor.strategy === 'phone_code')
      || signIn.supportedSecondFactors.find((factor) => factor.strategy === 'backup_code')

    if (!preferred || !['totp', 'email_code', 'phone_code', 'backup_code'].includes(preferred.strategy)) {
      throw new Error('Não encontramos um método de verificação compatível para esta conta.')
    }

    const strategy = preferred.strategy as MfaStrategy
    setMfaStrategy(strategy)
    setCode('')
    setStep('mfa')

    if (strategy === 'email_code') {
      const result = await signIn.mfa.sendEmailCode()
      if (result.error) throw result.error
      setResendIn(30)
    }
    if (strategy === 'phone_code') {
      const result = await signIn.mfa.sendPhoneCode()
      if (result.error) throw result.error
      setResendIn(30)
    }
  }

  async function continueFromStatus() {
    if (signIn.status === 'complete') return finishSignIn()
    if (signIn.status === 'needs_second_factor') return prepareMfa()
    // Navegador novo com senha (Client Trust do Clerk): confirma com o código enviado ao e-mail, como na Ramp.
    if ((signIn.status as string) === 'needs_client_trust') { setNewDevice(true); return prepareMfa() }
    if (signIn.status === 'needs_new_password') {
      setStep('new-password')
      return
    }
    throw new Error('A autenticação precisa de uma etapa adicional que ainda não está disponível.')
  }

  async function handlePasswordSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setGeneralError('')
    try {
      const result = await signIn.password({ emailAddress: email.trim(), password })
      if (result.error) throw result.error
      await continueFromStatus()
    } catch (error) {
      setGeneralError(getAuthErrorMessage(error, 'Não foi possível entrar. Confira seus dados e tente novamente.'))
    }
  }

  async function handleGoogleSignIn() {
    setGeneralError('')
    try {
      setRedirecting(true)
      saveLastMethod('google')
      const result = await signIn.sso({
        strategy: 'oauth_google',
        redirectUrl: '/sso-callback',
        redirectCallbackUrl: signInDestination(),
      })
      if (result.error) throw result.error
    } catch (error) {
      setRedirecting(false)
      setGeneralError(getAuthErrorMessage(error, 'Não foi possível continuar com o Google.'))
    }
  }

  async function handleStartRecovery() {
    if (!email.trim()) {
      setGeneralError('Informe seu email para recuperar a senha.')
      return
    }
    setGeneralError('')
    try {
      await signIn.reset()
      const created = await signIn.create({ identifier: email.trim() })
      if (created.error) throw created.error
      const supportsRecovery = signIn.supportedFirstFactors.some((factor) => factor.strategy === 'reset_password_email_code')
      if (!supportsRecovery) throw new Error('A recuperação por email não está disponível para esta conta.')
      const sent = await signIn.resetPasswordEmailCode.sendCode()
      if (sent.error) throw sent.error
      setCode('')
      setStep('recovery-code')
      setResendIn(30)
    } catch (error) {
      setGeneralError(getAuthErrorMessage(error, 'Não foi possível enviar o código de recuperação.'))
    }
  }

  async function handleVerifyRecoveryCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setGeneralError('')
    try {
      const result = await signIn.resetPasswordEmailCode.verifyCode({ code: code.trim() })
      if (result.error) throw result.error
      if (signIn.status !== 'needs_new_password') throw new Error('O código não pôde ser validado.')
      setNewPassword('')
      setStep('new-password')
    } catch (error) {
      setGeneralError(getAuthErrorMessage(error, 'Não foi possível validar o código.'))
    }
  }

  async function handleNewPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setGeneralError('')
    try {
      const result = await signIn.resetPasswordEmailCode.submitPassword({
        password: newPassword,
        signOutOfOtherSessions: true,
      })
      if (result.error) throw result.error
      await continueFromStatus()
    } catch (error) {
      setGeneralError(getAuthErrorMessage(error, 'Não foi possível definir a nova senha.'))
    }
  }

  async function handleVerifyMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setGeneralError('')
    try {
      const value = { code: code.trim() }
      const result = mfaStrategy === 'email_code'
        ? await signIn.mfa.verifyEmailCode(value)
        : mfaStrategy === 'phone_code'
          ? await signIn.mfa.verifyPhoneCode(value)
          : mfaStrategy === 'backup_code'
            ? await signIn.mfa.verifyBackupCode(value)
            : await signIn.mfa.verifyTOTP(value)
      if (result.error) throw result.error
      await continueFromStatus()
    } catch (error) {
      setGeneralError(getAuthErrorMessage(error, 'Não foi possível validar o código de segurança.'))
    }
  }

  async function handleResendCode() {
    if (resendIn > 0) return
    setGeneralError('')
    try {
      const result = step === 'recovery-code'
        ? await signIn.resetPasswordEmailCode.sendCode()
        : mfaStrategy === 'email_code'
          ? await signIn.mfa.sendEmailCode()
          : await signIn.mfa.sendPhoneCode()
      if (result.error) throw result.error
      setResendIn(30)
    } catch (error) {
      setGeneralError(getAuthErrorMessage(error, 'Não foi possível reenviar o código.'))
    }
  }

  function handleEmailStep(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setGeneralError('')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setGeneralError('Informe um e-mail válido.')
      return
    }
    setEmail(email.trim())
    setPassword('')
    setStep('password')
  }

  function useAnotherEmail() {
    setGeneralError('')
    setPassword('')
    setEmail('')
    setStep('email')
  }

  async function goBackToStart() {
    await signIn.reset()
    setNewDevice(false)
    setStep(email.trim() ? 'password' : 'email')
    setCode('')
    setNewPassword('')
    setGeneralError('')
  }

  if (step === 'recovery-code') {
    return (
      <div>
        <AuthBackButton onClick={() => void goBackToStart()}>Voltar para o login</AuthBackButton>
        <AuthHeading title="Confira seu e-mail" description={<>Enviamos um código de 6 dígitos para <b className="font-semibold text-[#1c1915]">{email}</b>.</>} />
        <AuthAlert message={generalError} />
        <form onSubmit={handleVerifyRecoveryCode} className="grid gap-5">
          <OtpInput label="Código de recuperação" value={code} onChange={setCode} error={fieldErrors.code} autoFocus />
          <AuthSubmitButton loading={loading} disabled={code.length < 6} className={submitClassName}>Validar código</AuthSubmitButton>
        </form>
        <CodeResend countdown={resendIn} onResend={handleResendCode} />
      </div>
    )
  }

  if (step === 'new-password') {
    return (
      <div>
        <AuthBackButton onClick={() => void goBackToStart()}>Cancelar recuperação</AuthBackButton>
        <AuthHeading title="Crie uma nova senha" description="Use uma senha forte e diferente das anteriores." />
        <AuthAlert message={generalError} />
        <form onSubmit={handleNewPassword} className="grid gap-5">
          <PasswordField id="new-password" label="Nova senha" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={8} required autoFocus visible={newPasswordVisible} onToggleVisibility={() => setNewPasswordVisible((value) => !value)} error={fieldErrors.password} hint={<PasswordStrength password={newPassword} />} />
          <AuthSubmitButton loading={loading} className={submitClassName}>Salvar nova senha</AuthSubmitButton>
        </form>
      </div>
    )
  }

  if (step === 'mfa') {
    const description = newDevice
      ? <>Primeira vez neste navegador: por segurança, enviamos um código de 6 dígitos para <b className="font-semibold text-[#1c1915]">{email}</b>.</>
      : mfaStrategy === 'totp'
      ? 'Digite o código gerado no seu aplicativo autenticador.'
      : mfaStrategy === 'backup_code'
        ? 'Digite um dos seus códigos de recuperação.'
        : 'Digite o código que enviamos para confirmar que é você.'
    return (
      <div>
        <AuthBackButton onClick={() => void goBackToStart()}>Usar outra conta</AuthBackButton>
        <AuthHeading title={newDevice ? 'Confirme que é você' : 'Verificação de segurança'} description={description} />
        <AuthAlert message={generalError} />
        <form onSubmit={handleVerifyMfa} className="grid gap-5">
          {mfaStrategy === 'backup_code'
            ? <AuthField id="mfa-code" label="Código de recuperação" value={code} onChange={(event) => setCode(event.target.value)} autoComplete="one-time-code" required autoFocus error={fieldErrors.code} className="text-center text-base" />
            : <OtpInput label="Código de segurança" value={code} onChange={setCode} error={fieldErrors.code} autoFocus />}
          <AuthSubmitButton loading={loading} className={submitClassName}>Confirmar e entrar</AuthSubmitButton>
        </form>
        {mfaStrategy === 'email_code' || mfaStrategy === 'phone_code' ? <CodeResend countdown={resendIn} onResend={handleResendCode} /> : null}
      </div>
    )
  }

  if (redirecting && !generalError) return <AuthTransition />

  const notice = reason === 'inatividade'
    ? 'Sua sessão foi encerrada depois de 2 horas sem uso. Entre de novo para continuar.'
    : reason === 'expirada' ? 'Por segurança, o login vale por 7 dias. Entre de novo para continuar.' : ''
  const tagged = (method: SignInMethod, button: ReactNode) => lastMethod === method
    ? <div className={styles.lastUsed}><span className={styles.lastUsedBadge}>Último usado</span>{button}</div>
    : button
  const google = tagged('google', <AuthGoogleButton onClick={() => void handleGoogleSignIn()} disabled={loading}>Entrar com Google</AuthGoogleButton>)

  if (step === 'email') {
    return (
      <div>
        <AuthHeading title="Bem-vindo à Otto" />
        <AuthAlert message={notice} tone="success" />
        <AuthAlert message={generalError} />
        <form onSubmit={handleEmailStep} className={styles.form}>
          <AuthField id="email" label="E-mail" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required autoFocus error={fieldErrors.email} />
          <AuthSubmitButton loading={false} className={submitClassName}>Continuar</AuthSubmitButton>
        </form>
        <AuthDivider>ou</AuthDivider>
        {google}
      </div>
    )
  }

  return (
    <div>
      <AuthHeading title="Bem-vindo à Otto" />
      <AuthAlert message={notice} tone="success" />
      <AuthAlert message={generalError} />
      <form onSubmit={handlePasswordSignIn} className={styles.form}>
        <div className={styles.lockedEmail}>
          <AuthField id="email" label="E-mail" type="email" value={email} readOnly autoComplete="email" error={fieldErrors.email} />
          <Lock size={16} aria-hidden="true" />
        </div>
        <PasswordField
          id="password"
          label="Senha"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          required
          autoFocus
          visible={passwordVisible}
          onToggleVisibility={() => setPasswordVisible((value) => !value)}
          error={fieldErrors.password}
        />
        <div className={styles.fieldLinks}>
          <button type="button" onClick={useAnotherEmail}><ArrowLeft size={15} aria-hidden="true" />Usar outro e-mail</button>
          <button type="button" onClick={() => void handleStartRecovery()} disabled={loading}>Esqueci minha senha</button>
        </div>
        {tagged('senha', <AuthSubmitButton loading={loading} className={submitClassName}>Entrar</AuthSubmitButton>)}
      </form>
      <AuthDivider>ou</AuthDivider>
      {google}
    </div>
  )
}
