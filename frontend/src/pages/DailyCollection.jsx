import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Banknote, Search, Store } from 'lucide-react'
import Pagination from '../components/Pagination'
import { useFeedback } from '../components/Feedback'
import RecordDialog from '../components/RecordDialog'
import { refreshRecords, useData, useDebouncedSearch, useOrganization } from '../hooks/data'
import { api } from '../services/api'
import { rupees } from '../utils/format'

const methods = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', card: 'Card', cheque: 'Cheque' }

export default function DailyCollection({ initialShopId }) {
  const organization = useOrganization()
  const client = useQueryClient()
  const { confirm, notify } = useFeedback()
  const today = useData('/payments/today')
  const [open, setOpen] = useState(Boolean(initialShopId))
  const [shopId, setShopId] = useState(initialShopId || '')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(10)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('cash')
  const [saving, setSaving] = useState(false)
  const attempt = useRef(null)
  const results = useRef(null)
  const term = useDebouncedSearch(search.trim())
  const list = useData('/outstanding?' + new URLSearchParams({ page, limit: size, q: term }), open && !shopId)
  const selection = useData('/outstanding?' + new URLSearchParams({ shop_id: shopId, limit: 1 }), open && Boolean(shopId))
  const shop = selection.data?.data[0]
  const rows = list.data?.data ?? []
  const summary = today.data?.data
  useEffect(() => {
    if (results.current) results.current.scrollTop = 0
  }, [page, size, term])

  async function save(event) {
    event.preventDefault()
    if (saving || !shop) return
    const body = { shop_id: shop.id, amount, method }
    if (!await confirm({ title: 'Save payment?', message: `Record ${rupees(amount)} from ${shop.name} via ${methods[method]}?`,
      action: 'Save payment' })) return
    const payload = JSON.stringify(body)
    if (attempt.current?.payload !== payload) attempt.current = { payload, key: crypto.randomUUID() }
    setSaving(true)
    try {
      const { data } = await api('/payments/collect', { organization: organization.id, method: 'POST', body, key: attempt.current.key })
      notify(`${rupees(data.amount)} collected from ${shop.name}.`)
      setAmount('')
      attempt.current = null
      await refreshRecords(client, organization.id, 'payments')
    } catch (failure) {
      notify(failure.message, { error: true })
    } finally {
      setSaving(false)
    }
  }

  return <section className="panel editor collection-panel">
    <div className="collection-heading">
      <div><h2>Daily collection</h2>
        {summary && <p><strong>{rupees(summary.amount)}</strong> collected today · {summary.count} {summary.count === 1 ? 'payment' : 'payments'}</p>}
        {today.isError && <p className="error" role="alert">{today.error.message}</p>}
      </div>
      <button type="button" className="primary" onClick={() => setOpen(true)}><Banknote size={18} /> Collect payment</button>
    </div>
    {open && <RecordDialog title="Collect payment" onClose={() => setOpen(false)}>
      {shopId ? <form onSubmit={save} className="collection-form" aria-busy={saving}>
      <div className="collection-heading">
        {shop ? <div><strong>{shop.name}</strong><p>{rupees(shop.amount)} outstanding</p></div>
          : <p>{selection.isPending ? 'Checking balance…' : selection.isError ? selection.error.message : 'No outstanding balance for this shop.'}</p>}
        <button type="button" disabled={saving} onClick={() => { setShopId(''); setAmount('') }}>Change shop</button>
      </div>
      {shop && <>
        <fieldset className="collection-fields" disabled={saving}>
          <label>Amount received (₹)<input type="number" required min="0.01" max={shop.amount} step="0.01"
            inputMode="decimal" placeholder="0.00" value={amount} onChange={event => setAmount(event.target.value)} /></label>
          <label>Payment method<select value={method} onChange={event => setMethod(event.target.value)}>
            {Object.entries(methods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </fieldset>
        <p className="muted">Applied to the oldest outstanding invoices first.</p>
        <button className="primary" type="submit" disabled={saving || !amount}>{saving ? 'Saving…' : 'Save payment'}</button>
      </>}
    </form> : <div className="collection-form">
      <label className="order-search"><Search size={18} aria-hidden="true" />
        <input type="search" aria-label="Search shops with a balance" placeholder="Search shops with a balance" value={search}
          onChange={event => { setSearch(event.target.value); setPage(1) }} />
      </label>
      <div ref={results} className="picker-results" tabIndex={0} role="region" aria-label="Shops with a balance" data-lenis-prevent>
      {list.isError && <p className="error" role="alert">{list.error.message}</p>}
      {list.isPending && <p role="status">Loading outstanding shops…</p>}
      {list.isSuccess && !rows.length && <p className="muted">No matching shops with a balance.</p>}
      <div className="order-shops">{rows.map(row => <button className="order-shop-option" key={row.id} type="button"
        disabled={search.trim() !== term} onClick={() => setShopId(row.id)}>
        <Store size={18} aria-hidden="true" /><span><strong>{row.name}</strong><small>{rupees(row.amount)} outstanding</small></span>
      </button>)}</div>
      </div>
      {list.isSuccess && <Pagination page={page} size={size} total={list.data.meta.total}
        busy={search.trim() !== term} onPage={setPage} onSize={value => { setSize(value); setPage(1) }} />}
    </div>}
    </RecordDialog>}
  </section>
}
