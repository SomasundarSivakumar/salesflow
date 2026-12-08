import { useId, useLayoutEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { useFeedback } from './Feedback'

export default function RecordDialog({ title, onClose, children, wide = false }) {
  const dialog = useRef(null)
  const titleId = useId()
  const { setToastHost } = useFeedback()
  useLayoutEffect(() => {
    if (!dialog.current.open) dialog.current.showModal()
    setToastHost(dialog.current)
    return () => setToastHost(null)
  }, [setToastHost])

  function dismiss(event) {
    event.preventDefault()
    if (!dialog.current.querySelector('[aria-busy="true"]')) onClose()
  }

  return <dialog ref={dialog} className={`record-dialog${wide ? ' record-dialog-wide' : ''}`}
    aria-labelledby={titleId} onCancel={dismiss}>
    <header className="record-dialog-header"><h2 id={titleId}>{title}</h2>
      <button type="button" aria-label="Close form" onClick={dismiss}><X size={20} aria-hidden="true" /></button>
    </header>
    <div className="record-dialog-body" data-lenis-prevent>{children}</div>
  </dialog>
}
