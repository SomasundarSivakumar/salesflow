import { useId, useState } from 'react'
import { Banknote, ChartNoAxesCombined, ChevronDown, ClipboardList, Package, PackageMinus, Receipt,
  Store, Target, TrendingUp, Wallet } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useData } from '../hooks/data'
import { businessDate, rupees } from '../utils/format'
import DateRange from '../components/DateRange'
import Loading from '../components/Loading'

function DashboardIcon({ icon: Icon, tone = 'violet' }) {
  return <span className="dashboard-card-icon" data-tone={tone} aria-hidden="true">
    <Icon size={19} strokeWidth={2.35} />
  </span>
}

function DashboardCard({ title, icon: Icon, className, children }) {
  const [expanded, setExpanded] = useState(true)
  const contentId = useId()
  return <section className={'panel dashboard-card ' + className} data-collapsed={!expanded}>
    <h2 aria-label={title}>
      <button type="button" className="dashboard-card-toggle" aria-label={title}
        aria-expanded={expanded} aria-controls={contentId} onClick={() => setExpanded(current => !current)}>
        {Icon && <DashboardIcon icon={Icon} />}
        <span className="dashboard-title-text">{title}</span>
        <ChevronDown className="dashboard-card-chevron" size={17} aria-hidden="true" />
      </button>
    </h2>
    <div id={contentId} className="dashboard-card-content" hidden={!expanded}>{expanded && children}</div>
  </section>
}

function Metric({ title, value, caption, icon, tone, accent }) {
  return <DashboardCard title={title} className={'metric ' + (accent ? 'lavender' : '')}>
    <div className="metric-value"><strong>{value}</strong><DashboardIcon icon={icon} tone={tone} /></div>
    <small>{caption}</small>
  </DashboardCard>
}

function Ranking({ title, rows, field, format, search, accent, icon }) {
  const items = rows.filter(row => row.name.toLowerCase().includes(search.trim().toLowerCase()))
  const maximum = Math.max(1, ...items.map(row => Number(row[field])))
  return <DashboardCard title={title} icon={icon} className={'ranking ' + (accent ? 'lavender' : '')}>
    {items.length ? items.map(row => <div className="rank-row" key={row.id || row.product_id + row.name}>
      <span title={row.name}>{row.name}</span>
      <div className="track"><div style={{ width: Number(row[field]) / maximum * 100 + '%' }} /></div>
      <strong>{format(row[field])}</strong>
    </div>) : <p className="muted">No matching records.</p>}
  </DashboardCard>
}

export default function Dashboard({ search }) {
  const today = businessDate()
  const month = today.slice(0, 8) + '01'
  const [range, setRange] = useState({ start: month, end: today })
  const query = useData('/dashboard?' + new URLSearchParams(range))
  const stats = query.data?.data
  const lowStock = stats?.low_stock.filter(row => row.name.toLowerCase().includes(search.trim().toLowerCase()))
  const chart = chartDays(stats)
  return <>
    <DateRange today={today} month={month} range={range} onApply={setRange} />
    {query.isPending && <Loading label="Loading dashboard…" layout="dashboard" />}
    {query.isError && <p className="panel status error" role="alert">{query.error.message}</p>}
    {stats && <div className="bento">
        <div className="metric-grid">
          <Metric title="Today's sales" value={rupees(stats.today_sales)} caption={stats.today_orders + ' orders today'} icon={TrendingUp} accent />
          <Metric title="Collected today" value={rupees(stats.today_collections)} caption="Payments received" icon={Banknote} tone="green" />
          <Metric title="Outstanding" value={rupees(stats.outstanding)} caption="Across all shops" icon={Wallet} tone="rose" accent />
          <Metric title="Daily target" value={rupees(stats.daily_target)}
            caption={Number(stats.target_achievement).toFixed(1) + '% achieved · ' + rupees(stats.remaining_target) + ' remaining'} icon={Target} tone="blue" />
        </div>
        <DashboardCard title="Sales revenue" icon={ChartNoAxesCombined} className="lavender revenue">
          <p className="muted">Selected period</p>
          <div className="revenue-totals"><strong>{rupees(stats.range_sales)}</strong>
            <span>{rupees(stats.range_collections)} collected</span></div>
          {chart.length ? <ResponsiveContainer width="100%" height={225}>
            <BarChart data={chart}>
              <CartesianGrid vertical={false} stroke="var(--grid)" />
              <XAxis dataKey="day" tick={{ fill: 'var(--muted)', fontSize: 12 }} minTickGap={14}
                tickFormatter={formatChartDay} />
              <YAxis width={49} tick={{ fill: 'var(--muted)', fontSize: 11 }}
                tickFormatter={value => Intl.NumberFormat('en-IN', { notation: 'compact' }).format(value)} />
              <Tooltip formatter={value => [rupees(value), 'Revenue']} labelFormatter={formatChartDay}
                contentStyle={{ background: 'var(--card)', borderColor: 'var(--line)' }} />
              <Bar dataKey="revenue" fill="var(--chart)" radius={[8, 8, 2, 2]} maxBarSize={44} />
            </BarChart>
          </ResponsiveContainer> : <p className="chart-empty">No sales in the selected period.</p>}
          <dl className="revenue-context">
            <div><dt>Monthly revenue</dt><dd>{rupees(stats.monthly_revenue)}</dd></div>
            <div><dt>Credit sales today</dt><dd>{rupees(stats.today_credit_sales)}</dd></div>
          </dl>
        </DashboardCard>
      <div className="bento-side">
        <Ranking title="Shop-wise outstanding" rows={stats.shop_balances} field="amount" format={rupees} search={search} icon={Store} accent />
        <Ranking title="Top-selling products" rows={stats.top_products} field="quantity" format={Number} search={search} icon={Package} />
      </div>
      <div className="recent-grid">
        <Recent title="Recent orders" rows={stats.recent_orders} field="total" icon={ClipboardList} />
        <Recent title="Recent payments" rows={stats.recent_payments} field="amount" icon={Receipt} />
        <DashboardCard title="Low stock" icon={PackageMinus} className="ranking">
          {lowStock.map(row =>
            <div key={row.id} className="low-stock"><span>{row.name}</span><strong>{Number(row.stock)}</strong></div>)}
          {!lowStock.length && <p className="muted">{search.trim() ? 'No matching products.' : 'No low-stock products.'}</p>}
        </DashboardCard>
      </div>
    </div>}
  </>
}

const chartDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const formatChartDay = day => chartDate.format(new Date(day + 'T00:00:00Z'))

function chartDays(stats) {
  if (!stats?.trend.length) return []
  const revenueByDay = new Map(stats.trend.map(row => [row.day, Number(row.revenue)]))
  const day = new Date(stats.start + 'T00:00:00Z')
  const end = new Date(stats.end + 'T00:00:00Z')
  const points = []
  for (; day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
    const key = day.toISOString().slice(0, 10)
    points.push({ day: key, revenue: revenueByDay.get(key) ?? 0 })
  }
  return points
}

function Recent({ title, rows, field, icon }) {
  return <DashboardCard title={title} icon={icon} className="ranking">
    {rows.length ? rows.map(row => <div className="low-stock" key={row.id}>
      <span>{new Date(row.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</span>
      <strong>{rupees(row[field])}</strong></div>) : <p className="muted">No records to display.</p>}
  </DashboardCard>
}

