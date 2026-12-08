export const pageSizes = [10, 20, 30, 50]

export default function Pagination({ page, size, total, onPage, onSize, busy = false }) {
  const pages = Math.max(1, Math.ceil(total / size))
  return <nav className="pagination" aria-label="Pagination">
    <label>Rows per page <select value={size} onChange={event => onSize(Number(event.target.value))}>
      {pageSizes.map(value => <option key={value}>{value}</option>)}
    </select></label>
    <div className="pagination-controls">
      <button type="button" disabled={busy || page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <span>Page {Math.min(page, pages)} of {pages}</span>
      <button type="button" disabled={busy || page >= pages} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  </nav>
}
