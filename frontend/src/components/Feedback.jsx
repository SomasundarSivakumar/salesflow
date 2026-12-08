import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, CheckCircle2, HelpCircle, Trash2, X } from 'lucide-react'

const FeedbackContext = createContext(null)
export const useFeedback = () => useContext(FeedbackContext)

function Confirmation({ request, onClose }) {
  const dialog = useRef(null)
  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal()
  }, [])
  const Icon = request.danger ? Trash2 : HelpCircle
  return <dialog ref={dialog} className="confirmation-dialog" aria-labelledby="confirmation-title"
    aria-describedby="confirmation-message" onClose={event => onClose(event.currentTarget.returnValue === 'confirm')}>
    <div className={`confirmation-icon${request.danger ? ' danger' : ''}`}><Icon size={23} aria-hidden="true" /></div>
    <h2 id="confirmation-title">{request.title}</h2>
    <p id="confirmation-message">{request.message}</p>
    <form method="dialog" className="confirmation-actions">
      <button value="cancel" autoFocus>Cancel</button>
      <button className={request.danger ? 'confirm-danger' : 'primary'} value="confirm">{request.action}</button>
    </form>
  </dialog>
}

export function FeedbackProvider({ children }) {
  const [request, setRequest] = useState(null)
  const [toast, setToast] = useState(null)
  const [toastHost, setToastHost] = useState(null)
  const pending = useRef(null)
  const toastId = useRef(0)

  useEffect(() => () => pending.current?.(false), [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), toast.error ? 8500 : 5500)
    return () => window.clearTimeout(timer)
  }, [toast])

  function confirm(options) {
    if (pending.current) return Promise.resolve(false)
    return new Promise(resolve => {
      pending.current = resolve
      setRequest(options)
    })
  }

  function close(confirmed) {
    const resolve = pending.current
    pending.current = null
    setRequest(null)
    resolve?.(confirmed)
  }

  function notify(message, { error = false } = {}) {
    setToast({ id: ++toastId.current, message, error })
  }

  const toastPanel = toast && <div key={toast.id} className={`feedback-toast${toast.error ? ' is-error' : ''}`}>
    {toast.error ? <AlertCircle size={21} aria-hidden="true" /> : <CheckCircle2 size={21} aria-hidden="true" />}
    <p role={toast.error ? 'alert' : 'status'}>{toast.message}</p>
    <button type="button" aria-label="Dismiss notification" onClick={() => setToast(null)}><X size={17} /></button>
  </div>

  return <FeedbackContext.Provider value={{ confirm, notify, setToastHost }}>
    {children}
    {request && <Confirmation request={request} onClose={close} />}
    {toastHost ? createPortal(toastPanel, toastHost) : toastPanel}
  </FeedbackContext.Provider>
}
