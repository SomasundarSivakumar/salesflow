import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { supabase } from '../services/api'
import { useFeedback } from '../components/Feedback'

const schema = z.object({ email: z.string().email().optional(), password: z.string().min(6).optional() })
const headings = { login: 'Sign in', forgot: 'Reset your password', recovery: 'Choose a new password' }
const pendingLabels = { login: 'Signing in…', forgot: 'Sending reset link…', recovery: 'Saving password…' }

export default function Auth({ recovery, onRecovered }) {
  const [mode, setMode] = useState('login')
  const { notify } = useFeedback()
  const screen = recovery ? 'recovery' : mode
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(schema), shouldUnregister: true,
  })
  async function submit(values) {
    try {
      const response = screen === 'login' ? await supabase.auth.signInWithPassword(values)
        : screen === 'forgot' ? await supabase.auth.resetPasswordForEmail(values.email, {
          redirectTo: window.location.origin + '/reset-password',
        }) : await supabase.auth.updateUser({ password: values.password })
      if (response.error) throw response.error
      if (screen === 'forgot') notify('If the account exists, a reset link will arrive by email.')
      else if (screen === 'recovery') {
        notify('Password updated.')
        onRecovered()
      } else notify('Signed in successfully.')
    } catch (error) {
      notify(error.message, { error: true })
    }
  }
  return <main className="auth-shell auth-entrance"><section className="panel auth-card">
    <div className="auth-brand">
      <img className="salesflow-startup-logo" src="/icons/salesflow-192.png" width="192" height="192" alt="" />
      <strong>SalesFlow</strong>
    </div>
    <h1>{headings[screen]}</h1>
    {!supabase ? <p>Set the Supabase URL and public key in the frontend environment to connect SalesFlow.</p>
      : <form onSubmit={handleSubmit(submit)} aria-busy={isSubmitting}>
        {screen !== 'recovery' && <label>Email<input type="email" autoComplete="email" required {...register('email')} /></label>}
        {screen !== 'forgot' && <label>Password<input type="password" required minLength="6"
          autoComplete={screen === 'recovery' ? 'new-password' : 'current-password'} {...register('password')} /></label>}
        {Object.values(errors)[0]?.message && <p className="error" role="alert">{Object.values(errors)[0].message}</p>}
        <button className="primary" disabled={isSubmitting}>
          {isSubmitting && <span className="loading-spinner" aria-hidden="true" />}
          {isSubmitting ? pendingLabels[screen] : screen === 'forgot' ? 'Send reset link' : headings[screen]}
        </button>
        {!recovery && <button type="button" className="ghost" disabled={isSubmitting} onClick={() => {
          reset(); setMode(mode === 'login' ? 'forgot' : 'login')
        }}>{mode === 'login' ? 'Forgot password?' : 'Back to sign in'}</button>}
      </form>}
  </section></main>
}

