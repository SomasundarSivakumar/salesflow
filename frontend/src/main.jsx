import { lazy, StrictMode, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useNavigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { api, supabase } from './services/api'
import Loading from './components/Loading'
import { FeedbackProvider } from './components/Feedback'
import './stores/theme'
import './styles/app.css'

const Workspace = lazy(() => import('./layouts/Workspace'))
const Auth = lazy(() => import('./pages/Auth'))
const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 15_000 } } })

function App() {
  const [session, setSession] = useState(undefined)
  const [recovery, setRecovery] = useState(window.location.pathname === '/reset-password')
  const [selected, selectOrganization] = useState('')
  const navigate = useNavigate()
  const account = useQuery({
    queryKey: ['account', session?.user.id],
    queryFn: () => api('/auth'),
    enabled: Boolean(session && !recovery),
  })
  useEffect(() => {
    if (!supabase) { setSession(null); return }
    const { data } = supabase.auth.onAuthStateChange((event, value) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true)
      if (event === 'SIGNED_OUT') { client.clear(); selectOrganization(''); setRecovery(false) }
      setSession(value)
    })
    return () => data.subscription.unsubscribe()
  }, [])
  if (session === undefined || (account.isFetching && !account.data && session && !recovery)) {
    return <Loading layout="screen" />
  }
  if (!session || recovery) {
    return <Auth recovery={recovery && Boolean(session)} onRecovered={() => { setRecovery(false); navigate('/') }} />
  }
  const organizations = account.data?.data.organizations ?? []
  const organization = organizations.find(item => item.id === selected) || organizations[0]
  if (!organization) return <main className="auth-shell"><section className="auth-card panel">
    <h1><img className="auth-brand" src="/icons/salesflow-logo.png" width="2172" height="724" alt="SalesFlow" /></h1>
    <p role="status">{account.error?.message || 'Your account has no active organization membership.'}</p>
    {account.isError && <button className="primary" onClick={() => account.refetch()}>Retry</button>}
    <button className="ghost" onClick={() => supabase.auth.signOut()}>Sign out</button>
  </section></main>
  return <Workspace key={organization.id} organization={organization} organizations={organizations}
    onSelect={selectOrganization} email={session.user.email} />
}

createRoot(document.getElementById('root')).render(<StrictMode><QueryClientProvider client={client}>
  <BrowserRouter><FeedbackProvider><Suspense fallback={<Loading layout="screen" />}><App /></Suspense></FeedbackProvider></BrowserRouter>
</QueryClientProvider></StrictMode>)

