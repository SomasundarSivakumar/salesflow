import { useId } from 'react'
import { Check } from 'lucide-react'
import { themeGroups, useTheme } from '../stores/theme'

export default function Appearance() {
  const { theme, setTheme } = useTheme()
  const groupId = useId()

  return <div className="appearance">
    {themeGroups.map(({ label, themes }, index) => <section key={label} aria-labelledby={groupId + index}>
      <h2 id={groupId + index}>{label}</h2>
      <div className="theme-grid">
        {themes.map(([value, name]) => <button key={value} type="button" className="panel theme-card"
          aria-pressed={theme === value} onClick={() => setTheme(value)}>
          <span className="theme-preview" data-theme={value} aria-hidden="true">
            <span className="theme-swatches"><span /><span /><span /></span>
          </span>
          <span className="theme-card-label">{name}
            {theme === value && <Check size={18} aria-hidden="true" />}
          </span>
        </button>)}
      </div>
    </section>)}
  </div>
}
