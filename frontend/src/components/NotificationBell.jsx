import { useEffect, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useData } from '../hooks/data'

const time = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })

export default function NotificationBell({ onNavigate }) {
  const [open, setOpen] = useState(false)
  const wrapper = useRef(null)
  const button = useRef(null)
  const location = useLocation()
  const query = useData('/notifications?limit=5', open)
  const entries = query.data?.data ?? []
  useEffect(() => { setOpen(false) }, [location.key])
  useEffect(() => {
    if (!open) return
    function dismiss(event) {
      if (event.type === 'keydown' && event.key === 'Escape') {
        setOpen(false)
        button.current?.focus()
      }
      if (event.type === 'pointerdown' && !wrapper.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', dismiss)
    }
  }, [open])

  return <div ref={wrapper} className="notification-bell">
    <button ref={button} type="button" className="icon-button" aria-label="Notifications"
      aria-expanded={open} aria-controls={open ? 'notification-panel' : undefined} onClick={() => setOpen(value => !value)}>
      <Bell size={20} aria-hidden="true" />
    </button>
    {open && <section id="notification-panel" className="notification-panel" aria-label="Recent notifications">
      <div className="notification-heading"><strong>Notifications</strong>
        <Link to="/notifications" onClick={() => { setOpen(false); onNavigate() }}>View all</Link>
      </div>
      {query.isPending && <p role="status">Loading notifications…</p>}
      {query.isError && <p className="error" role="alert">{query.error.message}</p>}
      {query.isSuccess && !entries.length && <p>No notifications yet.</p>}
      {entries.length > 0 && <ul>{entries.map(entry => <li key={entry.id}>
        <span>{entry.message}</span><time dateTime={entry.created_at}>{time.format(new Date(entry.created_at))}</time>
      </li>)}</ul>}
    </section>}
  </div>
}
