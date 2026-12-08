import { useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Download, ExternalLink, Plus, Trash2 } from 'lucide-react'
import { refreshRecords, useData, useDebouncedSearch, useOrganization } from '../hooks/data'
import { api } from '../services/api'
import { label, rupees } from '../utils/format'
import Loading from '../components/Loading'
import OrderEntry from './OrderEntry'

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
  orders: { columns: ['shop_id', 'total', 'tax', 'initial_payment', 'created_at'] },
  invoices: { columns: ['number', 'shop_snapshot', 'total', 'received', 'created_at'],
    labels: { shop_snapshot: 'Shop name' }, search: true },
  payments: { columns: ['shop_id', 'method', 'amount', 'created_at'], createOnly: true,
    fields: [ref('invoice_id', 'invoices'), decimal('amount'), method] },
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

function DisplayCell({ name, value }) {
  if (references[name] && value) return <ReferenceLabel name={name} value={value} />
  if (name === 'shop_snapshot') return value?.name || '—'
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
  for (const row of entries) recognized.current.set(row.id, row.name || row.number)
  return <div className="reference-field">
    <input type="search" aria-label={'Find ' + label(spec.name.replace('_id', ''))} value={search} placeholder="Filter options…"
      onChange={event => setSearch(event.target.value)} />
    <select {...attributes} value={selected} required={!spec.optional}
      onChange={event => { setSelected(event.target.value); onChange(event) }}>
      <option value="">{query.isPending ? 'Loading…' : 'Select'}</option>
      {selected && !entries.some(row => row.id === selected) &&
        <option value={selected}>{recognized.current.get(selected) || selected}</option>}
      {entries.map(row => <option key={row.id} value={row.id}>{row.name || row.number}</option>)}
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
  const [status, setStatus] = useState('')
  const attempt = useRef({ key: crypto.randomUUID(), values: null })
  const fields = name === 'products' && !record ? [...config.fields, decimal('opening_stock', '0.001')] : config.fields
  const defaults = Object.fromEntries(fields.map(spec => [
    spec.name, record?.[spec.name] ?? (spec.name === 'product_id' && initialProduct ? initialProduct
      : spec.type === 'number' ? '0' : spec.type === 'checkbox' ? true : ''),
  ]))
  const { register, handleSubmit, getValues, formState } = useForm({ defaultValues: defaults })
  async function save(values) {
    setStatus('')
    const body = Object.fromEntries(fields.map(spec => [spec.name,
      values[spec.name] === '' && spec.optional ? (spec.name === 'hsn' ? '' : null) : values[spec.name]]))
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
      setStatus('Saved.')
      onDone?.()
    } catch (error) { setStatus(error.message) }
  }
  return <form className="panel editor" onSubmit={handleSubmit(save)}>
    <h2>{config.formLabel || (config.singleton ? label(name) : record ? 'Edit record' : 'New ' + label(name))}</h2>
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
      {onDone && <button type="button" onClick={onDone}>Cancel</button>}
      {status && <span role="status">{status}</span>}</div>
  </form>
}

function Asset({ path, type, enabled }) {
  const organization = useOrganization()
  const [preview, setPreview] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  async function upload(event) {
    event.preventDefault()
    setBusy(true); setStatus('')
    try {
      const { data } = await api(path, { organization: organization.id, method: 'PUT', body: new FormData(event.currentTarget) })
      setPreview(data.url)
    } catch (error) { setStatus(error.message) }
    finally { setBusy(false) }
  }
  async function getPreview() {
    try {
      const { data } = await api(path, { organization: organization.id })
      setPreview(data?.url || '')
      setStatus(data?.url ? '' : 'No image has been uploaded.')
    } catch (error) { setStatus(error.message) }
  }
  return <section className="panel editor">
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
  const [editor, setEditor] = useState(null)
  const [status, setStatus] = useState('')
  const [params, setParams] = useSearchParams()
  const [receipt, setReceipt] = useState(null)
  const listing = config.columns && name !== 'users'
  const canOrder = name === 'orders' && organization.role !== 'Accountant'
  const enteringOrder = canOrder && params.has('new')
  const term = useDebouncedSearch(search.trim())
  const queryPath = '/' + name + (listing ? '?' + new URLSearchParams({ page: term ? 1 : page, ...(config.search && term ? { q: term } : {}) }) : '')
  const query = useData(queryPath, name !== 'reports' && !enteringOrder, Boolean(listing))
  const admin = ['Admin', 'Super Admin'].includes(organization.role)
  const writable = Boolean(config.fields) && (name === 'profile' ||
    (name === 'users' ? organization.role === 'Super Admin'
      : name === 'payments' ? organization.role !== 'Salesperson' : admin))
  const isNew = editor === true || (name === 'inventory' && params.has('new'))
  const editing = typeof editor === 'object' && editor !== null ? editor : null
  const rows = config.columns ? (query.data?.data ?? []) : []
  const filtered = config.search ? rows : rows.filter(row => config.columns.some(name =>
    String(row[name] ?? '').toLowerCase().includes(search.toLowerCase())))
  function close() { setEditor(null); if (params.has('new')) setParams({}) }
  async function archive(row) {
    if (!window.confirm('Archive this record?')) return
    try {
      await api('/' + name + '/' + row.id, { organization: organization.id, method: 'DELETE' })
      void refreshRecords(queryClient, organization.id, name)
      setStatus('Record archived.')
    } catch (error) { setStatus(error.message) }
  }
  if (name === 'reports') return <Export title="Orders and sales workbook" path="/reports" />
  if (enteringOrder) return <OrderEntry />
  return <div className="module">
    {query.isPending && <Loading label="Loading records…" layout="records" />}
    {query.isError && <p className="error" role="alert">{query.error.message}</p>}
    {status && <p role="status">{status}</p>}
    {receipt && <Export key={receipt} path={'/payments/' + receipt + '/receipt'} title="Payment receipt PDF" />}
    {writable && config.singleton && query.isSuccess &&
      <Editor name={name} config={config} record={name === 'users' ? null : query.data?.data} />}
    {writable && !config.singleton && (isNew || editing) &&
      <Editor key={editing?.id ?? params.get('product') ?? 'new'} name={name} config={config} record={editing}
        initialProduct={name === 'inventory' ? params.get('product') : null} onDone={close} />}
    {config.asset && (editing || config.singleton) &&
      <Asset key={editing?.id ?? name} type={config.asset} enabled={writable}
        path={'/' + name + (editing ? '/' + editing.id : '') + '/' + config.asset} />}
    {config.columns && !query.isPending && <section className="panel list-card">
      <div className="list-heading"><h2>{label(name.replaceAll('-', ' '))}</h2>
        {canOrder && <Link className="primary" to="/orders?new=1"><Plus size={16}/> New order</Link>}
        {writable && !config.singleton && <button className="primary" onClick={() => setEditor(true)}><Plus size={16}/> Add record</button>}</div>
      <div className="table-scroll"><table><thead><tr>{config.columns.map(column => <th key={column}>
        {config.labels?.[column] || config.fields?.find(spec => spec.name === column)?.title || label(column.replace('_id', ''))}</th>)}
        {(['invoices', 'payments'].includes(name) || (writable && !config.singleton && !config.createOnly)) && <th>Actions</th>}</tr></thead>
        <tbody>{filtered.map(row => <tr key={row.id}>
          {config.columns.map(column => <td key={column}><DisplayCell name={column} value={row[column]} /></td>)}
          {name === 'invoices' && <td><Link className="button" to={'/invoices/' + row.id}>Open invoice</Link></td>}
          {name === 'payments' && <td><button onClick={() => setReceipt(row.id)}>Receipt</button></td>}
          {writable && !config.singleton && !config.createOnly && <td className="row-actions">
            {name === 'products' && <Link className="button" to={stockForm(row.id)}><Plus size={16}/> Add stock</Link>}
            <button onClick={() => setEditor(row)}>Edit</button>
            {config.archive && <button onClick={() => archive(row)} aria-label="Archive"><Trash2 size={16}/></button>}
          </td>}
        </tr>)}</tbody></table></div>
      {!filtered.length && query.isSuccess && <p className="muted">No matching records.</p>}
      {(query.data?.meta?.total > 25 || page > 1) && !search && <div className="actions pagination">
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page}</span>
        <button disabled={page * 25 >= (query.data?.meta?.total || 0)} onClick={() => setPage(page + 1)}>Next</button>
      </div>}
    </section>}
  </div>
}

export function Invoice() {
  const { id } = useParams()
  const query = useData('/invoices/' + id)
  if (query.isPending) return <Loading label="Loading invoice…" layout="records" />
  if (query.isError) return <p className="error" role="alert">{query.error.message}</p>
  const invoice = query.data.data
  return <div className="module">
    <section className="panel list-card">
      <div className="list-heading"><h2>{invoice.number}</h2><Link className="button" to="/invoices">All invoices</Link></div>
      <p>{invoice.shop_snapshot.name} · {invoice.shop_snapshot.address}</p>
      <div className="table-scroll"><table><thead><tr>
        {['Product', 'HSN', 'Quantity', 'Unit price', 'GST', 'Total'].map(title => <th key={title}>{title}</th>)}
      </tr></thead><tbody>{invoice.items.map(row => <tr key={row.id}><td>{row.name}</td><td>{row.hsn}</td>
        <td>{Number(row.quantity)}</td><td>{rupees(row.unit_price)}</td><td>{rupees(row.tax)}</td><td>{rupees(row.total)}</td></tr>)}</tbody></table></div>
      <p><strong>{rupees(invoice.total)}</strong> total · {rupees(invoice.received)} received · {rupees(invoice.outstanding)} outstanding</p>
    </section>
    <Export title="Invoice PDF" path={'/invoices/' + id + '/pdf'} options />
  </div>
}

