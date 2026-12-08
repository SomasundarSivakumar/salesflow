import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Download, ExternalLink, Lock, Pencil, Plus, Trash2 } from 'lucide-react'
import { refreshRecords, useData, useDebouncedSearch, useOrganization } from '../hooks/data'
import { api } from '../services/api'
import { label, rupees } from '../utils/format'
import Loading from '../components/Loading'
import Pagination from '../components/Pagination'
import DailyCollection from './DailyCollection'
import { useFeedback } from '../components/Feedback'
import RecordDialog from '../components/RecordDialog'
import OrderEntry, { EditOrder } from './OrderEntry'

const field = (name, type = 'text', options = {}) => ({ name, type, ...options })
const ref = (name, source) => field(name, 'reference', { source })
const decimal = (name, step = '0.01', options = {}) => field(name, 'number', { step, ...options })
const method = field('method', 'select', { choices: ['cash', 'upi', 'bank', 'card', 'cheque'] })
const shop = ref('shop_id', 'shops')
const product = ref('product_id', 'products')
const address = field('address', 'textarea')
const gstin = field('gstin', 'text', { optional: true })
const price = decimal('price')
const role = field('role', 'select', { choices: ['Admin', 'Salesperson', 'Accountant'] })
export const modules = {
  products: { columns: ['name', 'sku', 'price', 'stock', 'low_stock'], search: true, archive: true,
    fields: [field('name'), field('sku'), field('hsn', 'text', { optional: true }),
      { ...ref('category_id', 'categories'), optional: true }, ref('tax_rate_id', 'taxes'), price, decimal('cost'),
      decimal('low_stock', '0.001', { title: 'Low stock threshold' })],
    asset: 'image' },
  categories: { columns: ['name'], search: true, archive: true, fields: [field('name')] },
  shops: { columns: ['name', 'address', 'gstin', 'phone'], search: true, archive: true,
    fields: [field('name'), address, gstin, field('phone', 'tel', { optional: true })] },
  'shop-prices': { columns: ['shop_id', 'product_id', 'price'], archive: true, fields: [shop, product, price] },
  taxes: { columns: ['name', 'rate'], search: true, archive: true, fields: [field('name'), decimal('rate', '0.0001', { max: 100 })] },
  orders: { columns: ['shop_name', 'total', 'tax', 'initial_payment', 'delivered', 'created_at'],
    labels: { shop_name: 'Shop', delivered: 'Delivery', created_at: 'Order date' } },
  invoices: { columns: ['number', 'shop_snapshot', 'total', 'received', 'created_at'],
    labels: { shop_snapshot: 'Shop name' }, search: true },
  payments: { columns: ['shop_name', 'method', 'amount', 'created_at'], labels: { shop_name: 'Shop' }, createOnly: true,
    formLabel: 'Pay a specific invoice', fields: [ref('invoice_id', 'invoices'), decimal('amount'), method] },
  inventory: { columns: ['product_id', 'quantity', 'reason', 'created_at'], search: true, createOnly: true,
    fields: [product, decimal('quantity', '0.001', { signed: true }), field('reason')] },
  outstanding: { columns: ['name', 'amount'] },
  targets: { columns: ['day', 'amount'], fields: [field('day', 'date'), decimal('amount')] },
  notifications: { columns: ['message', 'kind', 'created_at'], search: true },
  reports: {},
  users: { columns: ['name', 'email', 'role', 'active'], fields: [field('user_id'), role, field('active', 'checkbox')],
    singleton: true, formLabel: 'Manage membership' },
  settings: { fields: [field('name'), address, gstin, field('upi_id', 'text', { optional: true })],
    singleton: true, asset: 'logo' },
  profile: { fields: [field('name')], singleton: true, asset: 'photo' },
}

const moneyFields = new Set(['price', 'cost', 'unit_price', 'total', 'received', 'amount', 'tax', 'discount', 'initial_payment'])
const references = { shop_id: 'shops', product_id: 'products' }
const stockForm = productId => '/inventory?' + new URLSearchParams({ new: '1', product: productId })

function orderEditLock(row) {
  if (row.delivered) return 'Already delivered'
  if (row.payment_recorded) return 'Payment recorded'
  if (row.invoice_exported) return 'Invoice PDF exported'
  return null
}

function DisplayCell({ name, value }) {
  if (name === 'shop_name') return <strong className="order-shop-name">{value || 'Shop unavailable'}</strong>
  if (references[name] && value) return <ReferenceLabel name={name} value={value} />
  if (name === 'shop_snapshot') return value?.name || '—'
  if (name === 'delivered') return <span className={`delivery-badge ${value ? 'is-delivered' : 'is-pending'}`}>
    {value ? 'Delivered' : 'Pending delivery'}
  </span>
  if (value == null) return '—'
  if (moneyFields.has(name)) return rupees(value)
  if (name === 'created_at') return new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}

function ReferenceLabel({ name, value }) {
  const lookup = useData('/' + references[name] + '?limit=100')
  return lookup.data?.data.find(row => row.id === value)?.name || value
}

function SelectReference({ spec, input }) {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(input.value || '')
  const { value, onChange, ...attributes } = input
  const recognized = useRef(new Map())
  const term = useDebouncedSearch(search.trim())
  const query = useData('/' + spec.source + '?limit=100' + (term ? '&q=' + encodeURIComponent(term) : ''), true, true)
  const entries = query.data?.data || []
  for (const row of entries) {
    const shopName = spec.source === 'invoices' ? row.shop_snapshot?.name : null
    recognized.current.set(row.id, shopName ? `${row.number} · ${shopName}` : row.name || row.number)
  }
  return <div className="reference-field">
    <input type="search" aria-label={'Find ' + label(spec.name.replace('_id', ''))} value={search} placeholder="Filter options…"
      onChange={event => setSearch(event.target.value)} />
    <select {...attributes} value={selected} required={!spec.optional}
      onChange={event => { setSelected(event.target.value); onChange(event) }}>
      <option value="">{query.isPending ? 'Loading…' : 'Select'}</option>
      {selected && !entries.some(row => row.id === selected) &&
        <option value={selected}>{recognized.current.get(selected) || selected}</option>}
      {entries.map(row => <option key={row.id} value={row.id}>{recognized.current.get(row.id)}</option>)}
    </select>
    {query.isError && <small className="error">{query.error.message}</small>}
  </div>
}

function FormField({ spec, register, prefix = '', current }) {
  const input = register(prefix + spec.name)
  const title = spec.title || label(spec.name.replace('_id', ''))
  if (spec.type === 'checkbox') return <label className="checkbox"><input type="checkbox" {...input} />{title}</label>
  if (spec.type === 'reference') return <div className="field"><span>{title}</span>
    <SelectReference spec={spec} input={{ ...input, value: current,
      'aria-label': title,
      onChange: event => { input.onChange(event) },
    }} /></div>
  return <label>{title}{spec.type === 'textarea' ? <textarea {...input} required={!spec.optional} />
    : spec.type === 'select' ? <select {...input}>{spec.choices.map(choice => <option key={choice}>{choice}</option>)}</select>
      : <input {...input} type={spec.type} required={!spec.optional} step={spec.step}
        min={spec.type === 'number' && !spec.signed ? 0 : undefined} max={spec.max} />}</label>
}

function Editor({ name, config, record, onDone, initialProduct }) {
  const organization = useOrganization()
  const client = useQueryClient()
  const { confirm, notify } = useFeedback()
  const attempt = useRef({ key: crypto.randomUUID(), values: null })
  const fields = name === 'products' && !record ? [...config.fields, decimal('opening_stock', '0.001')] : config.fields
  const defaults = Object.fromEntries(fields.map(spec => [
    spec.name, record?.[spec.name] ?? (spec.name === 'product_id' && initialProduct ? initialProduct
      : spec.type === 'number' ? '0' : spec.type === 'checkbox' ? true : ''),
  ]))
  const { register, handleSubmit, getValues, formState } = useForm({ defaultValues: defaults })
  async function save(values) {
    const body = Object.fromEntries(fields.map(spec => [spec.name,
      values[spec.name] === '' && spec.optional ? (spec.name === 'hsn' ? '' : null) : values[spec.name]]))
    const updating = config.singleton || Boolean(record)
    const action = name === 'payments' ? 'Save payment' : updating ? 'Save changes' : 'Add record'
    if (!await confirm({ title: `${action}?`, message: name === 'payments'
      ? `Record ${rupees(body.amount)} against the selected invoice?`
      : updating ? 'Apply these changes to this record?' : 'Save this new record?', action })) return
    const serialized = JSON.stringify(body)
    if (attempt.current.values && attempt.current.values !== serialized) attempt.current.key = crypto.randomUUID()
    attempt.current.values = serialized
    try {
      const method = config.singleton || record ? 'PUT' : 'POST'
      await api('/' + name + (record && !config.singleton ? '/' + record.id : ''), {
        organization: organization.id, method, body,
        key: name === 'payments' ? attempt.current.key : undefined,
      })
      void refreshRecords(client, organization.id, name)
      notify(name === 'payments' ? 'Payment saved.' : updating ? 'Changes saved.' : 'Record added.')
      onDone?.()
    } catch (error) { notify(error.message, { error: true }) }
  }
  return <form className={`panel editor${name === 'products' ? ' product-editor' : ''}`} aria-busy={formState.isSubmitting}
    onSubmit={handleSubmit(save)}>
    {!onDone && <h2>
      {name === 'products' ? (record ? 'Edit product' : 'Add product')
        : config.formLabel || (config.singleton ? label(name) : record ? 'Edit record' : 'New ' + label(name))}
    </h2>}
    <div className="form-grid">{fields.map(spec =>
      <FormField key={spec.name} spec={spec} register={register} current={getValues(spec.name)} />)}</div>
    {name === 'products' && record && <div className="actions" aria-label="Product stock">
      <span>Current stock <strong>{new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(record.stock)}</strong></span>
      <Link className="button" to={stockForm(record.id)}>Adjust stock</Link>
    </div>}
    <div className="actions"><button className="primary" disabled={formState.isSubmitting}>
      {formState.isSubmitting && <span className="loading-spinner" aria-hidden="true"/>}
      {formState.isSubmitting ? 'Saving…' : 'Save'}
    </button>
      {onDone && <button type="button" disabled={formState.isSubmitting} onClick={onDone}>Cancel</button>}
    </div>
  </form>
}

function Asset({ path, type, enabled }) {
  const organization = useOrganization()
  const { confirm, notify } = useFeedback()
  const [preview, setPreview] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  async function upload(event) {
    event.preventDefault()
    const body = new FormData(event.currentTarget)
    if (!await confirm({ title: 'Save image?', message: 'Upload this image for the current record?', action: 'Save image' })) return
    setBusy(true); setStatus('')
    try {
      const { data } = await api(path, { organization: organization.id, method: 'PUT', body })
      setPreview(data.url)
      notify('Image saved.')
    } catch (error) { notify(error.message, { error: true }) }
    finally { setBusy(false) }
  }
  async function getPreview() {
    try {
      const { data } = await api(path, { organization: organization.id })
      setPreview(data?.url || '')
      setStatus(data?.url ? '' : 'No image has been uploaded.')
    } catch (error) { setStatus(error.message) }
  }
  return <section className={`panel editor${type === 'image' ? ' product-editor' : ''}`}>
    <h2>{label(type)}</h2>
    {preview && <img className="asset-preview" src={preview} alt={label(type) + ' preview'} />}
    <button type="button" onClick={getPreview}>Load preview</button>
    {enabled && <form className="actions" onSubmit={upload}>
      <input type="file" name="file" aria-label={'Upload ' + type} accept="image/jpeg,image/png,image/webp" required />
      <button className="primary" disabled={busy}>Save image</button>
    </form>}
    {status && <p role="status">{status}</p>}
  </section>
}

function Export({ path, title, options }) {
  const organization = useOrganization()
  const [file, setFile] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [paper, setPaper] = useState('a4')
  const url = file?.url
  const download = file?.filename ? new URL(url) : null
  if (download) download.searchParams.set('download', file.filename)
  async function generate() {
    setBusy(true); setError(''); setFile(null)
    try {
      const { data } = await api(path + (options ? '?paper=' + paper : ''), { organization: organization.id, method: 'POST' })
      setFile(data)
    } catch (failure) { setError(failure.message) }
    finally { setBusy(false) }
  }
  return <section className="panel editor"><h2>{title}</h2><div className="actions">
    {options && <select aria-label="Paper format" value={paper} disabled={busy}
      onChange={event => { setPaper(event.target.value); setFile(null); setError('') }}>
      <option value="a4">A4</option><option value="thermal">Thermal</option></select>}
    <button className="primary" onClick={generate} disabled={busy}><Download size={16}/> {busy ? 'Generating…' : 'Generate'}</button>
    {url && <><a className="button" href={url} target="_blank" rel="noreferrer"><ExternalLink size={16}/> Open file</a>
      {download && <a className="button" href={download.href}><Download size={16}/> Download PDF</a>}
      <button onClick={async () => {
        try { await navigator.clipboard.writeText(url); setError('Link copied. It expires after five minutes.') }
        catch { setError('Copy the link from the Open file button.') }
      }}>Copy link</button></>}
    {error && <p role="status">{error}</p>}
  </div></section>
}

export function Module({ name, search }) {
  const config = modules[name]
  const organization = useOrganization()
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(10)
  const recordsScroll = useRef(null)
  const [editor, setEditor] = useState(null)
  const { confirm, notify } = useFeedback()
  const [params, setParams] = useSearchParams()
  const [receipt, setReceipt] = useState(null)
  const [savingDelivery, setSavingDelivery] = useState(null)
  const [deletingOrder, setDeletingOrder] = useState(null)
  const listing = config.columns && name !== 'users'
  const canOrder = name === 'orders' && organization.role !== 'Accountant'
  const editOrderId = canOrder ? params.get('edit') : null
  const enteringOrder = canOrder && (params.has('new') || editOrderId)
  const term = useDebouncedSearch(search.trim())
  const [pageSearch, setPageSearch] = useState(term)
  if (pageSearch !== term) {
    setPageSearch(term)
    setPage(1)
  }
  const queryPath = '/' + name + (listing ? '?' + new URLSearchParams({ page, limit: size, ...(term ? { q: term } : {}) }) : '')
  const query = useData(queryPath, name !== 'reports', Boolean(listing))
  const admin = ['Admin', 'Super Admin'].includes(organization.role)
  const canCollect = organization.role !== 'Salesperson'
  const writable = Boolean(config.fields) && (name === 'profile' ||
    (name === 'users' ? organization.role === 'Super Admin'
      : name === 'payments' ? organization.role !== 'Salesperson' : admin))
  const isNew = editor === true || (name === 'inventory' && params.has('new'))
  const editing = typeof editor === 'object' && editor !== null ? editor : null
  const rows = config.columns ? (query.data?.data ?? []) : []
  const matches = listing ? rows : rows.filter(row => config.columns.some(column =>
    String(row[column] ?? '').toLowerCase().includes(term.toLowerCase())))
  const filtered = listing ? matches : matches.slice((page - 1) * size, page * size)
  const total = listing ? query.data?.meta?.total ?? 0 : matches.length
  useEffect(() => {
    if (recordsScroll.current) recordsScroll.current.scrollTop = 0
  }, [page, size, term])
  useEffect(() => {
    if (query.isSuccess && !query.isPlaceholderData) {
      setPage(current => Math.min(current, Math.max(1, Math.ceil(total / size))))
    }
  }, [query.isSuccess, query.isPlaceholderData, total, size])
  const columnLabel = column => config.labels?.[column] ||
    config.fields?.find(spec => spec.name === column)?.title || label(column.replace('_id', ''))
  function close() { setEditor(null); if (params.has('new') || params.has('edit')) setParams({}) }
  async function updateDelivery(row) {
    const delivered = !row.delivered
    const action = delivered ? 'Mark as delivered' : 'Mark as pending'
    if (!await confirm({ title: `${action}?`, message: `${row.shop_name || 'Order'} · ${rupees(row.total)}`, action })) return
    setSavingDelivery(row.id)
    try {
      await api(`/orders/${row.id}/delivery`, {
        organization: organization.id, method: 'PATCH', body: { delivered },
      })
      await refreshRecords(queryClient, organization.id, 'orders')
      notify(delivered ? 'Order marked as delivered.' : 'Order marked as pending delivery.')
    } catch (error) {
      notify(error.message, { error: true })
    } finally {
      setSavingDelivery(null)
    }
  }
  async function archive(row) {
    if (!await confirm({ title: 'Archive this record?', message: `${row.name || 'This record'} will be removed from the active list.`,
      action: 'Archive', danger: true })) return
    try {
      await api('/' + name + '/' + row.id, { organization: organization.id, method: 'DELETE' })
      void refreshRecords(queryClient, organization.id, name)
      notify('Record archived.')
    } catch (error) { notify(error.message, { error: true }) }
  }
  async function deleteOrder(row) {
    if (!await confirm({ title: 'Delete order?', message: `${row.shop_name || 'Order'} · ${rupees(row.total)}. Its items will be returned to stock.`,
      action: 'Delete order', danger: true })) return
    setDeletingOrder(row.id)
    try {
      await api(`/orders/${row.id}`, { organization: organization.id, method: 'DELETE' })
      if (rows.length === 1 && page > 1) setPage(page - 1)
      await refreshRecords(queryClient, organization.id, 'orders')
      notify('Order deleted. Items returned to stock.')
    } catch (error) {
      notify(error.message, { error: true })
    } finally {
      setDeletingOrder(null)
    }
  }
  if (name === 'reports') return <Export title="Orders and sales workbook" path="/reports" />
  return <div className="module">
    {enteringOrder && <RecordDialog title={editOrderId ? 'Edit order' : 'New order'} onClose={close} wide>
      {editOrderId ? <EditOrder key={editOrderId} id={editOrderId} /> : <OrderEntry />}
    </RecordDialog>}
    {query.isPending && <Loading label="Loading records…" layout="records" />}
    {query.isError && <p className="error" role="alert">{query.error.message}</p>}
    {name === 'payments' && canCollect && <DailyCollection key={params.get('shop') || 'all'} initialShopId={params.get('shop')} />}
    {receipt && <Export key={receipt} path={'/payments/' + receipt + '/receipt'} title="Payment receipt PDF" />}
    {writable && config.singleton && query.isSuccess &&
      <Editor name={name} config={config} record={name === 'users' ? null : query.data?.data} />}
    {writable && !config.singleton && (isNew || editing) && !enteringOrder &&
      <RecordDialog title={config.formLabel || (editing ? 'Edit ' : 'Add ') + (name === 'products' ? 'product' : label(name))} onClose={close}>
        <Editor key={editing?.id ?? params.get('product') ?? 'new'} name={name} config={config} record={editing}
          initialProduct={name === 'inventory' ? params.get('product') : null} onDone={close} />
        {editing && config.asset && <Asset key={editing.id} type={config.asset} enabled={writable}
          path={`/${name}/${editing.id}/${config.asset}`} />}
      </RecordDialog>}
    {config.asset && config.singleton &&
      <Asset key={editing?.id ?? name} type={config.asset} enabled={writable}
        path={'/' + name + (editing ? '/' + editing.id : '') + '/' + config.asset} />}
    {config.columns && !query.isPending && <section className={`panel list-card ${name}-list`}>
      <div className="list-heading"><h2>{label(name.replaceAll('-', ' '))}</h2>
        {canOrder && <Link className="primary" to="/orders?new=1"><Plus size={16}/> New order</Link>}
        {writable && !config.singleton && <button className={name === 'payments' ? undefined : 'primary'} onClick={() => setEditor(true)}>
          <Plus size={16}/>{name === 'payments' ? 'Pay specific invoice' : name === 'products' ? 'Add product' : 'Add record'}</button>}</div>
      <div ref={recordsScroll} className="table-scroll module-records" tabIndex={0} data-lenis-prevent
        role="region" aria-label={label(name.replaceAll('-', ' ')) + ' records'}><table role="table"><thead role="rowgroup"><tr role="row">
        {config.columns.map(column => <th role="columnheader" scope="col" key={column}>{columnLabel(column)}</th>)}
        {(canOrder || (name === 'outstanding' && canCollect) || ['invoices', 'payments'].includes(name) || (writable && !config.singleton && !config.createOnly)) && <th>Actions</th>}</tr></thead>
        <tbody role="rowgroup">{filtered.map(row => <tr role="row" key={row.id}>
          {config.columns.map(column => <td role="cell" className="module-record-value" data-column={column} key={column}>
            <span className="module-record-label" aria-hidden="true">{columnLabel(column)}</span>
            <span><DisplayCell name={column} value={row[column]} /></span>
          </td>)}
          {name === 'invoices' && <td><Link className="button" to={'/invoices/' + row.id}>Open invoice</Link></td>}
          {name === 'payments' && <td><button onClick={() => setReceipt(row.id)}>Receipt</button></td>}
          {name === 'outstanding' && canCollect && <td><Link className="button" to={'/payments?' + new URLSearchParams({ shop: row.id })}>Collect payment</Link></td>}
          {canOrder && <td><div className="order-row-actions">
            <button disabled={savingDelivery !== null || deletingOrder !== null} onClick={() => updateDelivery(row)}>
              {savingDelivery === row.id ? 'Saving…' : row.delivered ? 'Mark as pending' : 'Mark as delivered'}
            </button>
            <div className="order-secondary-actions">
            {query.data?.meta?.order_edit_enabled && (orderEditLock(row)
              ? <small className="order-edit-lock" aria-label={'Editing locked. ' + orderEditLock(row)}>
                <Lock size={14} aria-hidden="true" />{orderEditLock(row)}
              </small>
              : <Link className="button" aria-label="Edit order" to={'/orders?' + new URLSearchParams({ edit: row.id })}>
                <Pencil size={15} aria-hidden="true" />Edit
              </Link>)}
            {query.data?.meta?.order_delete_enabled && !orderEditLock(row) &&
              <button className="order-delete error" type="button" aria-label="Delete order" disabled={deletingOrder !== null || savingDelivery !== null}
                onClick={() => deleteOrder(row)}><Trash2 size={15} aria-hidden="true" />
                {deletingOrder === row.id ? 'Deleting…' : 'Delete'}
              </button>}
            </div>
          </div></td>}
          {writable && !config.singleton && !config.createOnly && <td className="row-actions">
            {name === 'products' && <Link className="button" to={stockForm(row.id)}><Plus size={16}/> Add stock</Link>}
            <button onClick={() => setEditor(row)}>Edit</button>
            {config.archive && <button type="button" className="error" onClick={() => archive(row)}>
              <Trash2 size={16} aria-hidden="true" /> Archive
            </button>}
          </td>}
        </tr>)}</tbody></table></div>
      {!filtered.length && query.isSuccess && <p className="muted">No matching records.</p>}
      {query.isSuccess && <Pagination page={page} size={size} total={total} busy={query.isPlaceholderData}
        onPage={setPage} onSize={value => { setSize(value); setPage(1) }} />}
    </section>}
  </div>
}

export function Invoice() {
  const { id } = useParams()
  const query = useData('/invoices/' + id)
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(10)
  const itemsScroll = useRef(null)
  useEffect(() => {
    if (itemsScroll.current) itemsScroll.current.scrollTop = 0
  }, [id, page, size])
  if (query.isPending) return <Loading label="Loading invoice…" layout="records" />
  if (query.isError) return <p className="error" role="alert">{query.error.message}</p>
  const invoice = query.data.data
  return <div className="module">
    <section className="panel list-card">
      <div className="list-heading"><h2>{invoice.number}</h2><Link className="button" to="/invoices">All invoices</Link></div>
      <p>{invoice.shop_snapshot.name} · {invoice.shop_snapshot.address}</p>
      <div ref={itemsScroll} className="table-scroll" role="region" aria-label="Invoice items" tabIndex={0} data-lenis-prevent><table><thead><tr>
        {['Product', 'HSN', 'Quantity', 'Unit price', 'GST', 'Total'].map(title => <th key={title}>{title}</th>)}
      </tr></thead><tbody>{invoice.items.slice((page - 1) * size, page * size).map(row => <tr key={row.id}><td>{row.name}</td><td>{row.hsn}</td>
        <td>{Number(row.quantity)}</td><td>{rupees(row.unit_price)}</td><td>{rupees(row.tax)}</td><td>{rupees(row.total)}</td></tr>)}</tbody></table></div>
      <Pagination page={page} size={size} total={invoice.items.length}
        onPage={setPage} onSize={value => { setSize(value); setPage(1) }} />
      <p><strong>{rupees(invoice.total)}</strong> total · {rupees(invoice.received)} received · {rupees(invoice.outstanding)} outstanding</p>
    </section>
    <Export title="Invoice PDF" path={'/invoices/' + id + '/pdf'} options />
  </div>
}

