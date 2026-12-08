import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Minus, Plus, Search, ShoppingCart, Store, Trash2 } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import Loading from '../components/Loading'
import { useFeedback } from '../components/Feedback'
import Pagination from '../components/Pagination'
import { refreshRecords, useData, useDebouncedSearch, useOrganization } from '../hooks/data'
import { api } from '../services/api'
import { rupees } from '../utils/format'
import '../styles/order-entry.css'

const quantityFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 })
const makeKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
  value => value.toString(16).padStart(2, '0')).join('')

function SearchBox({ label, search, update }) {
  return <label className="order-search">
    <Search size={19} aria-hidden="true"/>
    <input type="search" aria-label={label} placeholder={label} value={search}
      onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
      onChange={event => update(event.target.value)} />
  </label>
}

function OrderQuantity({ product, quantity, update, remove, disabled = false, validate = false }) {
  const count = Number(quantity)
  const stock = Number(product.stock)
  const change = value => update(String(Math.round(value * 1000) / 1000))
  return <div className="order-quantity">
    <button type="button" aria-label={'Decrease quantity of ' + product.name} disabled={disabled}
      onClick={() => count <= 1 ? remove() : change(count - 1)}><Minus size={17}/></button>
    <input type="number" inputMode="decimal" step={validate ? '0.001' : 'any'}
      min={validate ? '0.001' : undefined} max={validate ? stock : undefined} required={validate}
      disabled={disabled} value={quantity} aria-label={'Quantity for ' + product.name}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }}
      onFocus={event => event.target.select()} onChange={event => update(event.target.value)} />
    <button type="button" aria-label={'Increase quantity of ' + product.name} disabled={disabled || count >= stock}
      onClick={() => change(Math.min(stock, count + 1))}><Plus size={17}/></button>
  </div>
}

function OrderOptions({ resource, shop, cart, select, updateLine, removeLine, originalItems = [] }) {
  const products = resource === 'products'
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(10)
  const results = useRef(null)
  const term = useDebouncedSearch(search.trim())
  const params = new URLSearchParams({ sort: 'name', direction: 'asc', page, limit: size })
  if (term) params.set('q', term)
  if (shop) params.set('shop_id', shop.id)
  const query = useData('/' + resource + '?' + params, true, true)
  const updating = search.trim() !== term || query.isPlaceholderData
  const records = query.data?.data ?? []
  useEffect(() => {
    if (results.current) results.current.scrollTop = 0
  }, [page, size, term])
  return <>
    <SearchBox label={products ? 'Search product name or SKU' : 'Search shop name'} search={search}
      update={value => { setSearch(value); setPage(1) }} />
    <div ref={results} className={`picker-results${products ? ' product-picker-results' : ''}`} tabIndex={0}
      role="region" aria-label={products ? 'Product results' : 'Shop results'} data-lenis-prevent>
    {query.isPending && <Loading label={products ? 'Loading products…' : 'Loading shops…'} />}
    {query.isError && <p role="alert" className="error">{query.error.message}</p>}
    {!query.isPending && !query.isError &&
      (records.length ? <div className={products ? 'order-catalog' : 'order-shops'}>
        {records.map(entry => {
          const original = originalItems.find(item => item.product.id === entry.id)
          const record = original ? { ...entry, ...original.product, stock: Number(entry.stock) + Number(original.quantity) } : entry
          const line = cart?.find(item => item.product.id === record.id)
          const stock = Number(record.stock)
          const available = products && stock > 0 && cart.length < 100
          return products ? <article className="order-product" key={record.id}>
            <div className="order-product-info">
              <strong>{record.name}</strong>
              <small>{record.sku} · {stock > 0 ? quantityFormat.format(stock) + ' in stock' : 'Out of stock'}</small>
              <b>{rupees(record.effective_price ?? record.price)}</b>
            </div>
            {line ? <OrderQuantity product={record} quantity={line.quantity} disabled={updating}
              update={quantity => updateLine(record.id, { product: record, quantity })} remove={() => removeLine(record.id)} /> :
              <button type="button" className="order-add" aria-label={'Add ' + record.name}
              disabled={!available || updating} onClick={() => select(record)}>
              <Plus size={17} />Add
            </button>}
          </article> : <button type="button" className="order-shop-option" key={record.id}
            disabled={updating} onClick={() => select(record)}>
            <Store size={20} aria-hidden="true"/>
            <span><strong>{record.name}</strong>{record.address && <small>{record.address}</small>}</span>
          </button>
        })}
      </div> : <p className="muted">{products ? 'No products found.' : 'No shops found.'}</p>)}
    </div>
    {query.isSuccess && <Pagination page={page} size={size} total={query.data.meta?.total ?? records.length} busy={updating}
      onPage={setPage} onSize={value => { setSize(value); setPage(1) }} />}
  </>
}

export function EditOrder({ id }) {
  const query = useData(`/orders/${id}/edit`)
  if (query.isPending) return <Loading label="Loading order…" />
  if (query.isError) return <section className="panel order-section">
    <p className="error" role="alert">{query.error.message}</p><Link className="button" to="/orders">Back to orders</Link>
  </section>
  return <OrderEntry key={id} orderId={id} original={query.data.data} />
}

export default function OrderEntry({ orderId, original }) {
  const organization = useOrganization()
  const client = useQueryClient()
  const navigate = useNavigate()
  const { confirm, notify } = useFeedback()
  const [shop, setShop] = useState(original?.shop ?? null)
  const [pickingShop, setPickingShop] = useState(!original)
  const [cart, setCart] = useState(original?.items ?? [])
  const [payment, setPayment] = useState('')
  const [method, setMethod] = useState('cash')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const attempt = useRef({ key: makeKey(), payload: '' })
  const editVersion = useRef(original?.version)
  const originalItems = useRef(original?.items)
  const submitting = useRef(false)
  const cartPanel = useRef(null)
  const canDiscount = organization.role !== 'Salesperson'
  const itemCount = cart.reduce((count, item) => count + Number(item.quantity || 0), 0)
  const subtotal = cart.reduce((amount, item) =>
    amount + Number(item.product.effective_price ?? item.product.price) * Number(item.quantity || 0) - Number(item.discount || 0), 0)

  async function selectShop(nextShop) {
    if (shop && nextShop.id !== shop.id) {
      if ((cart.length || Number(payment) > 0) && !await confirm({ title: 'Change shop?',
        message: 'This will clear the current order items and payment.', action: 'Change shop' })) return
      setCart([])
      setPayment('')
      setMethod('cash')
    }
    setShop(nextShop)
    setPickingShop(false)
    setError('')
  }

  function addProduct(product) {
    setCart(items => {
      const current = items.find(item => item.product.id === product.id)
      if (!current) return [...items, { product, quantity: String(Math.min(1, Number(product.stock))),
        discount: originalItems.current?.find(item => item.product.id === product.id)?.discount ?? '' }]
      const quantity = Math.min(Number(product.stock), Number(current.quantity || 0) + 1)
      return items.map(item => item === current ? { ...item, product, quantity: String(Math.round(quantity * 1000) / 1000) } : item)
    })
  }

  function updateLine(id, change) {
    setCart(items => items.map(item => item.product.id === id ? { ...item, ...change } : item))
  }

  function removeLine(id) {
    setCart(items => items.filter(item => item.product.id !== id))
  }

  async function save(event) {
    event.preventDefault()
    if (submitting.current || !shop || !cart.length || pickingShop) return
    setError('')
    const invalid = cart.find(item => !(Number(item.quantity) > 0 && Number(item.quantity) <= Number(item.product.stock)))
    if (invalid) {
      setError('Check the quantity for ' + invalid.product.name + '.')
      return
    }
    const items = cart.map(item => ({ product_id: item.product.id, quantity: item.quantity, discount: item.discount || '0' }))
    const body = orderId ? { items, version: editVersion.current } : {
      shop_id: shop.id,
      items,
      initial_payment: payment || '0',
      method,
    }
    submitting.current = true
    const action = orderId ? 'Save changes' : 'Save order'
    if (!await confirm({ title: `${action}?`, message: `${shop.name} · ${quantityFormat.format(itemCount)} units`, action })) {
      submitting.current = false
      return
    }
    const payload = JSON.stringify(body)
    if (attempt.current.payload && attempt.current.payload !== payload) attempt.current.key = makeKey()
    attempt.current.payload = payload
    setSaving(true)
    try {
      const { data } = await api(orderId ? `/orders/${orderId}/edit` : '/orders', {
        organization: organization.id, method: orderId ? 'PUT' : 'POST', body, key: orderId ? undefined : attempt.current.key,
      })
      void refreshRecords(client, organization.id, 'orders')
      notify(orderId ? 'Order changes saved.' : 'Order saved.')
      navigate('/invoices/' + data.invoice_id)
    } catch (failure) {
      notify(failure.message, { error: true })
      setSaving(false)
      submitting.current = false
    }
  }

  return <form className={`order-entry${pickingShop ? ' order-shop-choosing' : ''}`} aria-busy={saving} onSubmit={save} onInvalid={event => {
    const details = event.target.closest('details')
    if (details) details.open = true
  }}>
    <fieldset disabled={saving} className="order-entry-fields" data-lenis-prevent>
      <section className={`panel order-section order-shop${shop && !pickingShop ? ' order-shop-pinned' : ''}`}>
        <div className="order-section-heading">
          <h2>Shop</h2>
          {shop && !orderId && <button type="button" onClick={() => setPickingShop(value => !value)}>{pickingShop ? 'Done' : 'Change'}</button>}
        </div>
        {shop && <div className="order-selected-shop"><Check size={18} aria-hidden="true"/><strong>{shop.name}</strong></div>}
        {pickingShop && <OrderOptions resource="shops" select={selectShop} />}
      </section>
      {shop && !pickingShop && <div className="order-workarea">
        <section className="panel order-section">
          <div className="order-section-heading"><h2>Products</h2></div>
          <OrderOptions key={shop.id} resource="products" shop={shop} cart={cart} select={addProduct}
            updateLine={updateLine} removeLine={removeLine} originalItems={originalItems.current} />
        </section>
        <section ref={cartPanel} className="panel order-section order-cart" id="order-cart">
          <div className="order-section-heading"><h2>Order items</h2><ShoppingCart size={19} aria-hidden="true"/></div>
          {!cart.length && <p className="muted">Add products to start the order.</p>}
          {cart.map(({ product, quantity, discount }) => <div className="order-cart-row" key={product.id}>
            <div className="order-item-name"><strong>{product.name}</strong><small>{rupees(product.effective_price ?? product.price)} per unit</small></div>
            <OrderQuantity product={product} quantity={quantity} validate
              update={quantity => updateLine(product.id, { quantity })} remove={() => removeLine(product.id)} />
            <button type="button" className="order-remove" aria-label={'Remove ' + product.name}
              onClick={() => removeLine(product.id)}><Trash2 size={17}/></button>
            {canDiscount && <details className="order-discount">
              <summary>{Number(discount) > 0 ? 'Discount ' + rupees(discount) : 'Add discount'}</summary>
              <label>Discount (INR)<input type="number" min="0" step="0.01" inputMode="decimal" value={discount}
                onChange={event => updateLine(product.id, { discount: event.target.value })}/></label>
            </details>}
          </div>)}
          {!orderId && cart.length > 0 && <details className="order-payment">
            <summary>Payment collected {Number(payment) > 0 && '· ' + rupees(payment)} <ChevronDown size={16} /></summary>
            <div className="order-payment-fields">
              <label>Amount received (INR)<input type="number" min="0" step="0.01" inputMode="decimal" placeholder="0"
                value={payment} onChange={event => setPayment(event.target.value)}/></label>
              <label>Method<select value={method} onChange={event => setMethod(event.target.value)}>
                <option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank transfer</option>
                <option value="card">Card</option><option value="cheque">Cheque</option>
              </select></label>
            </div>
          </details>}
        </section>
      </div>}
    </fieldset>
    {shop && !pickingShop && <div className="order-savebar">
      {error && <p className="error" role="alert">{error}</p>}
      <div className="order-savebar-row">
        <a className="order-summary" href="#order-cart" onClick={event => {
          event.preventDefault()
          cartPanel.current?.scrollIntoView({ block: 'start' })
        }}>
          <strong>{quantityFormat.format(itemCount)} units · {rupees(subtotal)}</strong>
          <small>Estimated subtotal before GST</small>
        </a>
        <button type="submit" className="primary" disabled={saving || !cart.length}>
          {saving && <span className="loading-spinner" aria-hidden="true"/>}{saving ? 'Saving…' : orderId ? 'Save changes' : 'Save order'}
        </button>
      </div>
    </div>}
  </form>
}
