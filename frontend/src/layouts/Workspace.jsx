import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ArrowRightFromLine, Bell, Boxes, ChartNoAxesCombined, ClipboardList, Coins, FileSpreadsheet,
  LayoutDashboard, Menu, Package, Palette, Plus, Receipt, Search, Settings, Store, Target, Users } from 'lucide-react'
import gsap from 'gsap'
import Lenis from 'lenis'
import { OrganizationContext, useRealtime } from '../hooks/data'
import { supabase } from '../services/api'
import { useUI } from '../stores/ui'
import { Invoice, Module, modules } from '../pages/Modules'
import Loading from '../components/Loading'
import NotificationBell from '../components/NotificationBell'
import Appearance from '../pages/Appearance'

const Dashboard = lazy(() => import('../pages/Dashboard'))

const groups = [
  ['Home', [['Dashboard', '/', LayoutDashboard], ['Notifications', '/notifications', Bell]]],
  ['Sales', [['Orders', '/orders', ClipboardList], ['Invoices', '/invoices', Receipt], ['Payments', '/payments', Coins],
    ['Outstanding', '/outstanding', ChartNoAxesCombined], ['Sales targets', '/targets', Target]]],
  ['Catalog', [['Products', '/products', Package], ['Categories', '/categories', Boxes],
    ['Shops', '/shops', Store], ['Shop prices', '/shop-prices', Coins], ['Inventory', '/inventory', Boxes]]],
  ['Administration', [['Reports', '/reports', FileSpreadsheet], ['Tax rates', '/taxes', Receipt],
    ['Users', '/users', Users], ['Company settings', '/settings', Settings], ['Profile', '/profile', Users],
    ['Appearance', '/appearance', Palette]]],
]

export default function Workspace({ organization, organizations, onSelect, email }) {
  useRealtime(organization.id)
  const ui = useUI()
  const location = useLocation()
  const choosingTheme = location.pathname === '/appearance'
  const orderParams = new URLSearchParams(location.search)
  const enteringOrder = organization.role !== 'Accountant' && location.pathname === '/orders'
    && (orderParams.has('new') || orderParams.has('edit'))
  const title = enteringOrder ? (orderParams.has('edit') ? 'Edit order' : 'New order')
    : groups.flatMap(([, links]) => links).find(([, path]) => path === location.pathname)?.[0] || 'Invoice'
  const [search, setSearch] = useState('')
  const content = useRef(null)
  const menuButton = useRef(null)
  const { menuOpen, closeMenu } = ui
  const admin = ['Admin', 'Super Admin'].includes(organization.role)
  const allowed = path => (organization.role !== 'Salesperson' || !['/payments', '/reports'].includes(path))
    && (admin || path !== '/users')
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const lenis = new Lenis({ autoRaf: true, anchors: true })
    return () => lenis.destroy()
  }, [])
  useEffect(() => {
    if (!menuOpen) return
    function onEscape(event) {
      if (event.key !== 'Escape') return
      closeMenu()
      menuButton.current?.focus()
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [menuOpen, closeMenu])
  useEffect(() => {
    if (enteringOrder || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const context = gsap.context(() => gsap.fromTo(content.current, { opacity: 0, y: 8 },
      { opacity: 1, y: 0, duration: .24, ease: 'power2.out', clearProps: 'transform' }))
    return () => context.revert()
  }, [location.pathname, enteringOrder])
  return <OrganizationContext.Provider value={organization}>
    <div className={ui.collapsed ? 'workspace compact' : 'workspace'}>
      <button type="button" className={menuOpen ? 'scrim open' : 'scrim'} tabIndex={menuOpen ? 0 : -1}
        onClick={closeMenu} aria-label="Close navigation" />
      <aside id="workspace-navigation" aria-label="Main navigation" className={menuOpen ? 'sidebar open' : 'sidebar'}>
        <Link className="brand" to="/" aria-label={'SalesFlow dashboard for ' + organization.name} title={organization.name} onClick={ui.closeMenu}>
          <span className="brand-mark"><img src="/icons/salesflow-logo.png" width="2172" height="724" alt="" /></span>
          <span className="side-text brand-name">{organization.name}</span>
        </Link>
        <nav data-lenis-prevent tabIndex={0} aria-label="SalesFlow sections">{groups.map(([name, links]) => <section key={name}>
          <h2 className="side-text">{name}</h2>
          {links.filter(([, path]) => allowed(path)).map(([item, path, Icon]) =>
            <NavLink key={path} to={path} end={path === '/'} title={item} onClick={() => { ui.closeMenu(); setSearch('') }}>
              <Icon size={19} /><span className="side-text">{item}</span></NavLink>)}
        </section>)}</nav>
        <button className="sidebar-toggle" onClick={ui.toggleSidebar} aria-label="Toggle sidebar"><Menu size={19} />
          <span className="side-text">{ui.collapsed ? 'Expand' : 'Collapse'}</span></button>
        <div className="account"><span className="monogram">{email?.slice(0, 2).toUpperCase()}</span>
          <div className="side-text"><strong title={email}>{email}</strong><small>{organization.role}</small></div>
          <button className="icon-button" aria-label="Sign out" onClick={() => supabase.auth.signOut()}><ArrowRightFromLine size={17}/></button>
        </div>
      </aside>
      <div className="content">
        <header className="toolbar">
          <button ref={menuButton} type="button" className="icon-button mobile-menu" aria-label="Open navigation"
            aria-expanded={menuOpen} aria-controls="workspace-navigation" onClick={ui.toggleMenu}><Menu size={20}/></button>
          <h1>{title}</h1>
          {organizations.length > 1 && <select aria-label="Organization" value={organization.id} onChange={e => onSelect(e.target.value)}>
            {organizations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>}
          {!enteringOrder && !choosingTheme && <label className="toolbar-search"><Search size={18} aria-hidden="true"/><input aria-label="Search this page" placeholder="Search this page…"
            value={search} onChange={event => setSearch(event.target.value)} /></label>}
          {!enteringOrder && organization.role !== 'Accountant' && <Link className="primary new-order" to="/orders?new=1"><Plus size={16}/> New order</Link>}
          <NotificationBell onNavigate={() => setSearch('')} />
        </header>
        <main ref={content} className="main">
          <Suspense fallback={<Loading label="Loading page…" layout="dashboard" />}><Routes>
            <Route index element={<Dashboard search={search} />} />
            <Route path="appearance" element={<Appearance />} />
            <Route path="invoices/:id" element={<Invoice />} />
            {Object.keys(modules).filter(name => allowed('/' + name)).map(name =>
              <Route key={name} path={name} element={<Module key={name} name={name} search={search} />} />)}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes></Suspense>
        </main>
      </div>
    </div>
  </OrganizationContext.Provider>
}

