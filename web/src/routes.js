import entries from './rules.json' with {type: 'json'}

const moscow = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Moscow'})
export const today = () => moscow.format(new Date())
export const shortDate = date => date.split('-').reverse().join('.')
export function isDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
}

// Only published rules in force today can supply goals, form choices or routes.
export function activeRules(data, day) {
  return isDate(day) ? data.filter(r => r.from <= day && day < r.until) : []
}
export const rules = activeRules(entries, today())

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
const order = ['ready', 'pending', 'retrain', 'moreStudy', 'check', 'short', 'study', 'other']
const choices = new Map()
for (const step of rules.flatMap(r => r.paths.flat())) {
  const fields = step.type === 'training' ? ['internship', 'residency'] : [step.type]
  for (const type of fields) {
    if (!choices.has(type)) choices.set(type, new Set())
    for (const name of step.names) choices.get(type).add(name)
  }
}
const options = Object.fromEntries([...choices].map(([type, names]) =>
  [type, [...names].sort((a, b) => a.localeCompare(b, 'ru'))]))
export const optionsFor = type => options[type] ?? []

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


// A selected diploma highlights direct routes. A residency highlights only paths
// that use it. Both views check every mandatory step against the full profile.
function matches(fact, basis) {
  return fact?.type === basis.type && fact.name === basis.name
}

function usesBasis(path, basis) {
  if (!path.related || !basis) return path.related
  if (basic.includes(basis.type)) {
    if (!matches(path.steps[0].fact, basis)) return false
    const needsPriorTraining = path.steps.slice(1, -1).some(s => s.type === 'training')
    return !needsPriorTraining || path.code === 'ready'
  }
  return path.steps.some(step => matches(step.fact, basis) && step.state === 'done')
}

function rank(path) {
  // Finish the last course first, but prefer immediate retraining to several future steps.
  return order.indexOf(path.code === 'pending' && path.missing > 1 ? 'moreStudy' : path.code)
}

export function routesFor(facts, basis = null) {
  const day = today()
  // A condition may accept several of the person's qualifications.
  const evidence = basis
    ? [...facts].sort((a, b) => matches(b, basis) - matches(a, basis))
    : facts
  return rules.map(rule => {
    const paths = rule.paths.map(path => assessPath(path, evidence, day))
    paths.sort((a, b) => usesBasis(b, basis) - usesBasis(a, basis) ||
      rank(a) - rank(b) || a.missing - b.missing)
    return {...rule, paths, code: paths[0].code, related: usesBasis(paths[0], basis)}
  }).sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code) || a.name.localeCompare(b.name, 'ru'))
}
