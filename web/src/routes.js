import clinical from './rules.json' with {type: 'json'}
import care from './care.json' with {type: 'json'}

export const rules = [...clinical, ...care]
export const types = {
  degree: 'Специалитет', college: 'СПО', bachelor: 'Бакалавриат',
  residency: 'Ординатура', internship: 'Интернатура',
  training: 'Интернатура или ординатура', retraining: 'Профпереподготовка',
  equivalent: 'Профильное высшее образование и ДПО', experience: 'Стаж работы',
}
export const basic = ['degree', 'bachelor', 'college']
export const status = {
  ready: 'Обучение пройдено', retrain: 'Переподготовка', study: 'Ординатура',
  pending: 'Завершить обучение', check: 'Уточнить данные', other: 'Другой диплом',
  short: 'Недостаточно стажа',
}
const order = ['ready', 'pending', 'retrain', 'check', 'short', 'study', 'other']
const conditions = rules.flatMap(r => r.paths.flat())
export function optionsFor(type) {
  const aliases = type === 'internship' || type === 'residency' ? [type, 'training'] : [type]
  return [...new Set(conditions.filter(c => aliases.includes(c.type)).flatMap(c => c.names))]
    .sort((a, b) => a.localeCompare(b, 'ru'))
}

export const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Moscow'}).format(new Date())
export const shortDate = date => date.split('-').reverse().join('.')
export function isDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
}
export const atDate = date => isDate(date) ? rules.filter(r => r.from <= date && date < r.until) : []

function checkFact(condition, fact, date) {
  if (fact.date && !isDate(fact.date)) return 'unknown'
  if (fact.inProgress || fact.date > date) return 'pending'
  if (condition.after) {
    if (!fact.date) return 'unknown'
    if (fact.date <= condition.after) return 'ineligible'
  }
  if (condition.type === 'experience') {
    if (!Number.isInteger(fact.months) || fact.months < 0 || fact.months > 1200) return 'unknown'
    if (fact.months <= condition.minYearsExclusive * 12) return 'short'
  }
  return 'done'
}

// Within a step a single matching qualification suffices. Never join evidence across alternatives.
function assess(condition, facts, date) {
  const allowed = condition.type === 'training' ? ['residency', 'internship'] : [condition.type]
  const matches = facts.filter(f => allowed.includes(f.type) && condition.names.includes(f.name))
    .map(fact => ({fact, state: checkFact(condition, fact, date)}))
  for (const state of ['done', 'short', 'unknown', 'pending', 'ineligible']) {
    const matched = matches.find(m => m.state === state)
    if (matched) return {...condition, ...matched}
  }
  return {...condition, state: 'missing'}
}

function assessSteps(path, facts, date) {
  const steps = path.map(condition => assess(condition, facts, date))
  const education = steps.find(step => step.type === 'equivalent')
  const index = path.findIndex(step => step.type === 'experience')
  if (education?.state !== 'done' || index < 0) return steps

  // Look for a common profile across all qualifications before flagging a mismatch.
  const profiles = new Map(facts.filter(f => f.type === 'equivalent' &&
    education.names.includes(f.name) && checkFact(education, f, date) === 'done')
    .map(f => [f.name, f]))
  const paired = assess(path[index], facts.filter(f => profiles.has(f.name)), date)
  if (paired.fact) {
    education.fact = profiles.get(paired.fact.name)
    steps[index] = paired
  } else {
    const other = steps[index].fact ?? facts.find(f => f.type === 'experience' && f.name && !profiles.has(f.name))
    if (other) steps[index] = {...path[index], fact: other, state: 'mismatch'}
  }
  return steps
}

function assessPath(path, facts, date) {
  const steps = assessSteps(path, facts, date)
  const lacks = steps.filter(s => s.state !== 'done')
  const next = lacks[0]
  const related = steps[0].state !== 'missing' && !lacks.some(s => s.state === 'ineligible')
  let code
  if (!next) code = 'ready'
  else if (!related) code = 'other'
  else if (next.state === 'short') code = 'short'
  else if (next.state === 'unknown' || next.type === 'experience') code = 'check'
  else if (next.state === 'pending') code = 'pending'
  else if (['training', 'residency', 'internship'].includes(next.type)) code = 'study'
  else code = 'retrain'
  return {steps, related, code, missing: lacks.length}
}

function comparePaths(a, b) {
  // An ongoing final step takes priority over starting a new program.
  // Earlier studies can still leave more steps than a direct retraining route.
  const unfinished = p => p.code === 'pending' && p.missing > 1
  if (unfinished(a) && b.code === 'retrain') return 1
  if (unfinished(b) && a.code === 'retrain') return -1
  return order.indexOf(a.code) - order.indexOf(b.code) || a.missing - b.missing
}

export function evaluate(rule, facts, date) {
  if (!rule || !isDate(date) || date < rule.from || date >= rule.until) return null
  const paths = rule.paths.map(p => assessPath(p, facts, date))
  // Show the most actionable path first, retaining all other ways to reach the goal.
  paths.sort(comparePaths)
  return {...rule, paths, code: paths[0].code, related: paths.some(p => p.related)}
}

const featured = ['cardiology','neurology','aviation','therapy','gastro','allergy','endocrinology','geriatrics']
export function routesFor(facts, date) {
  return atDate(date).map(rule => evaluate(rule, facts, date))
    .sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code) ||
      featured.indexOf(a.id) - featured.indexOf(b.id) || a.name.localeCompare(b.name, 'ru'))
}

export function compare(id, left, right) {
  const pair = [left, right].map(date => atDate(date).find(item => item.id === id))
  if (pair.some(item => !item)) return null
  return pair.map((rule, i) => {
    const prerequisites = item => item.paths.find(p => p.some(s => s.type === 'retraining'))
      ?.find(s => s.type === 'training')?.names ?? []
    const names = prerequisites(rule)
    const other = prerequisites(pair[1-i])
    return {rule, names, unique: names.filter(name => !other.includes(name))}
  })
}
