import { useState } from 'react'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'

const weekdayLabels = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const asDate = value => new Date(value + 'T12:00:00Z')
const iso = date => date.toISOString().slice(0, 10)
const format = (value, options) => asDate(value).toLocaleDateString('en-IN', { timeZone: 'UTC', ...options })

function Picker({ label, value, min, max, open, toggle, onChange }) {
  const [visibleMonth, setVisibleMonth] = useState(value.slice(0, 7) + '-01')
  const date = asDate(visibleMonth)
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth()
  const size = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const shift = amount => setVisibleMonth(iso(new Date(Date.UTC(year, month + amount, 1))))
  return <div className="date-control">
    <span>{label}</span>
    <button type="button" className="picker-trigger" aria-expanded={open}
      aria-label={label + ' date, ' + format(value, { dateStyle: 'long' })} onClick={() => {
        setVisibleMonth(value.slice(0, 7) + '-01')
        toggle()
      }}>{format(value, { day: '2-digit', month: 'short', year: 'numeric' })}<CalendarDays size={17}/></button>
    {open && <div className="date-popover calendar" role="group" aria-label={label + ' calendar'}>
      <div className="calendar-header">
        <button type="button" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft size={16}/></button>
        <strong aria-live="polite">{format(visibleMonth, { month: 'long', year: 'numeric' })}</strong>
        <button type="button" onClick={() => shift(1)} aria-label="Next month"><ChevronRight size={16}/></button>
      </div>
      <div className="calendar-grid">
        {weekdayLabels.map(day => <span key={day} aria-hidden="true">{day}</span>)}
        {Array.from({ length: date.getUTCDay() }, (_, index) => <span key={'blank-' + index}/>)}
        {Array.from({ length: size }, (_, index) => {
          const day = iso(new Date(Date.UTC(year, month, index + 1)))
          return <button type="button" key={day} aria-pressed={day === value} aria-label={format(day, { dateStyle: 'full' })}
            disabled={Boolean((min && day < min) || (max && day > max))}
            onClick={event => {
              event.currentTarget.closest('.date-control').querySelector('.picker-trigger').focus()
              onChange(day)
            }}>{index + 1}</button>
        })}
      </div>
    </div>}
  </div>
}

export default function DateRange({ today, month, range, onApply }) {
  const [dates, setDates] = useState(range)
  const [preset, setPreset] = useState('This month')
  const [open, setOpen] = useState(null)
  const sevenDaysAgo = asDate(today)
  sevenDaysAgo.setUTCDate(sevenDaysAgo.getUTCDate() - 6)
  const presets = {
    Today: { start: today, end: today },
    'Last 7 days': { start: iso(sevenDaysAgo), end: today },
    'This month': { start: month, end: today },
    Custom: null,
  }
  const toggle = name => setOpen(current => current === name ? null : name)
  function change(field, value) {
    setDates(current => ({ ...current, [field]: value }))
    setPreset('Custom')
    setOpen(null)
  }
  return <form className="date-filter" onSubmit={event => {
    event.preventDefault(); setOpen(null); onApply(dates)
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null)
  }} onKeyDown={event => {
    if (event.key !== 'Escape' || !open) return
    event.preventDefault()
    event.target.closest('.date-control')?.querySelector('.picker-trigger')?.focus()
    setOpen(null)
  }}>
    <div className="date-summary"><CalendarDays size={17}/> {format(range.start, { dateStyle: 'medium' })} – {format(range.end, { dateStyle: 'medium' })}</div>
    <div className="date-control">
      <span>Period</span>
      <button type="button" className="picker-trigger" aria-label={'Period, ' + preset} aria-expanded={open === 'preset'}
        onClick={() => toggle('preset')}>{preset}<ChevronDown size={16}/></button>
      {open === 'preset' && <div className="date-popover period-options" role="group" aria-label="Date presets">
        {Object.entries(presets).map(([name, values]) => <button key={name} type="button" aria-pressed={preset === name}
          onClick={event => {
            event.currentTarget.closest('.date-control').querySelector('.picker-trigger').focus()
            if (values) setDates(values)
            setPreset(name)
            setOpen(null)
          }}>{name}</button>)}
      </div>}
    </div>
    <Picker label="From" value={dates.start} max={dates.end} open={open === 'start'} toggle={() => toggle('start')}
      onChange={value => change('start', value)} />
    <Picker label="To" value={dates.end} min={dates.start} open={open === 'end'} toggle={() => toggle('end')}
      onChange={value => change('end', value)} />
    <button className="primary">Apply</button>
    <button type="button" onClick={() => {
      setDates(presets['This month']); setPreset('This month'); setOpen(null); onApply(presets['This month'])
    }}>Reset</button>
  </form>
}
