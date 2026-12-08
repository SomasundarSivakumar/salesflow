export const rupees = value => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR',
}).format(Number(value ?? 0))

export const businessDate = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date())

export const label = name => name.replaceAll('_', ' ').replace(/^./, char => char.toUpperCase())

