import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { supabase } from '../services/api'

const schema = z.object({ email: z.string().email().optional(), password: z.string().min(6).optional() })
const headings = { login: 'Sign in', forgot: 'Reset your password', recovery: 'Choose a new password' }

export default function Auth({ recovery, onRecovered }) {
  const [mode, setMode] = useState('login')
  const [message, setMessage] = useState('')
  const screen = recovery ? 'recovery' : mode
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(schema), shouldUnregister: true,
  })
  async function submit(values) {
    setMessage('')
    const response = screen === 'login' ? await supabase.auth.signInWithPassword(values)
      : screen === 'forgot' ? await supabase.auth.resetPasswordForEmail(values.email, {
        redirectTo: window.location.origin + '/reset-password',
      }) : await supabase.auth.updateUser({ password: values.password })
    if (response.error) setMessage(response.error.message)
    else if (screen === 'forgot') setMessage('If the account exists, a reset link will arrive by email.')
    else if (screen === 'recovery') onRecovered()
  }
  return <main className="auth-shell"><section className="panel auth-card">
    <span className="monogram">SF</span>
    <h1>{headings[screen]}</h1>
    {!supabase ? <p>Set the Supabase URL and public key in the frontend environment to connect SalesFlow.</p>
      : <form onSubmit={handleSubmit(submit)}>
        {screen !== 'recovery' && <label>Email<input type="email" autoComplete="email" required {...register('email')} /></label>}
        {screen !== 'forgot' && <label>Password<input type="password" required minLength="6"
          autoComplete={screen === 'recovery' ? 'new-password' : 'current-password'} {...register('password')} /></label>}
        {(message || Object.values(errors)[0]?.message) && <p role="status">{message || Object.values(errors)[0].message}</p>}
        <button className="primary" disabled={isSubmitting}>{screen === 'forgot' ? 'Send reset link' : headings[screen]}</button>
        {!recovery && <button type="button" className="ghost" onClick={() => {
          reset(); setMessage(''); setMode(mode === 'login' ? 'forgot' : 'login')
        }}>{mode === 'login' ? 'Forgot password?' : 'Back to sign in'}</button>}
      </form>}
  </section></main>
}

