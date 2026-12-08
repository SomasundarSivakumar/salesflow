export default function Loading({ label = 'Loading…', layout = 'inline' }) {
  if (layout === 'screen') return <div className="salesflow-startup" role="status">
    <div className="salesflow-startup-content">
      <img className="salesflow-startup-logo" src="/icons/salesflow-192.png" width="192" height="192" alt="" />
      <strong className="salesflow-startup-name">SalesFlow</strong>
      <span className="salesflow-startup-status">{label}</span>
    </div>
  </div>

  return <div className={'loading-state loading-' + layout} role="status">
    <div className="loading-caption"><span className="loading-spinner" aria-hidden="true"/>{label}</div>
    {['dashboard', 'records'].includes(layout) && <div className="loading-placeholders" aria-hidden="true">
      {Array.from({ length: 4 }, (_, index) =>
        <div className="loading-placeholder" key={index}><span/><span/></div>)}
    </div>}
  </div>
}
