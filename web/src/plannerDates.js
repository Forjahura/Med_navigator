const moscow = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Moscow'})
export const today = () => moscow.format(new Date())
export const shortDate = date => date.split('-').reverse().join('.')

export function isDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
}

export function activeRules(data, day) {
  return isDate(day) ? data.filter(r => r.from <= day && day < r.until) : []
}
