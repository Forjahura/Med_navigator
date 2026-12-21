import entries from './rules.json' with {type: 'json'}

import {activeRules, today} from './plannerDates.js'
import {accepts} from './plannerFacts.js'
import {additionalExperienceNames} from './experience.js'
import {jobRestriction} from './jobRules.js'
import {createPlanner, schedule} from './planner.js'
import {defaultLoad} from './duration.js'

export {activeRules, today, isDate, shortDate} from './plannerDates.js'
export {diplomaName} from './plannerFacts.js'

export const rules = activeRules(entries, today())
export const total = entries.length

export const types = {
  degree: 'Специалитет', college: 'СПО', bachelor: 'Бакалавриат',
  master: 'Магистратура', higher: 'Любое высшее образование',
  advanced: 'Повышение квалификации', review: 'Сверка по приказу',
  residency: 'Ординатура', internship: 'Интернатура',
  training: 'Интернатура или ординатура', retraining: 'Профпереподготовка',
  equivalent: 'Профильное высшее образование и ДПО', experience: 'Стаж работы',
}
export const basic = ['degree', 'college', 'bachelor', 'master']
export const otherSpecialty = 'Другая специальность'
export const status = {
  ready: 'Обучение пройдено', retrain: 'Переподготовка', study: 'Ординатура',
  pending: 'Завершить обучение', check: 'Уточнить данные', other: 'Другой диплом',
  short: 'Недостаточно стажа',
}
const order = ['ready','pending','retrain','study','check','short','other']
const choices = new Map()
const dated = new Set()
const measured = new Set()
export function reviewCourses(step) {
  const title=step.names[0]
  if (title.startsWith('Повышение')) return ['advanced']
  if (title.startsWith('Профессиональная')) return ['retraining']
  if (title.startsWith('Дополнительное')) return ['retraining','advanced']
  return []
}
for (const step of rules.flatMap(r => r.paths.flat())) {
  if (step.type === 'review') continue
  for (const type of accepts(step)) {
    if (!choices.has(type)) choices.set(type, new Set())
    for (const name of step.names) {
      choices.get(type).add(name)
      if (step.before || step.after) dated.add(type + ':' + name)
      if (step.minHours) measured.add(type + ':' + name)
    }
  }
}
for (const name of additionalExperienceNames) choices.get('experience')?.add(name)
// The profile of continuing education can be the basis for a later
// retraining path even where the profile itself has no retraining course.
for (const name of choices.get('equivalent') ?? []) choices.get('advanced')?.add(name)
for (const rule of rules) for (const step of rule.paths.flat()) {
  if (step.type!=='review') continue
  for (const type of reviewCourses(step)) choices.get(type)?.add(rule.name)
}
const options = Object.fromEntries([...choices].map(([type, names]) =>
  [type, [...names].sort((a, b) => a.localeCompare(b, 'ru'))]))
for (const type of ['degree','bachelor','master']) options[type]?.push(otherSpecialty)
export const optionsFor = type => options[type] ?? []
export const needsDate = f => !f.inProgress && dated.has(f.type + ':' + f.name)
export const needsHours = f => measured.has(f.type + ':' + f.name)

function matches(fact,basis) {
  return fact?.type===basis.type && fact.name===basis.name
}

// The optional basis changes which plans to highlight, never the available evidence.
function usesBasis(steps,basis) {
  if (!basis) return true
  if (basic.includes(basis.type)) {
    if (!matches(steps[0].fact,basis)) return false
    return !steps.slice(1,-1).some(s=>s.type==='training') || steps.every(s=>s.state==='done')
  }
  return steps.some(step=>matches(step.fact,basis) && step.state==='done')
}

function assessPath(rule, path, job, weekly) {
  const {steps,jobs}=path
  const first=steps[0]
  const remaining=steps.filter(s=>s.state!=='done')
  const next=remaining[0]
  const excluded=remaining.find(s=>s.state==='ineligible')
  // A transition for experienced staff with any university degree isn't a new career option.
  const specific=first.type!=='higher' || rule.otherDegree || steps.some(s=>s.workFact)
  const related=!rule.closed && specific && !!first.fact && !excluded
  const restricted=rule.restrictions[job || jobs[0]]
  const common={...path,related,missing:remaining.length,months:null}
  const result=(code,verdict,reason='')=>({...common,code,verdict,reason})
  if (!rule.personal) return result('other','catalog',restricted)
  if (rule.closed || excluded) return result('other','blocked',rule.closed ? rule.note : 'Дата документа не соответствует условию.')
  if (!first.fact) {
    const missing=first.type==='equivalent' || !rule.hasDiploma
    return result('other',missing?'ask':'blocked',first.reason)
  }
  if (restricted) return {...result('check','ask',restricted),restrictedJob:job || jobs[0]}
  if (!next) return {...result('ready','done'),months:0}
  if (!specific) return result('check','ask')

  // A later uncertainty or a certificate obtained before its prerequisite
  // cannot be hidden by a plausible-looking first step.
  const issue=remaining.find(s=>['unknown','manual','insufficient','mismatch','short'].includes(s.state) ||
    s.type==='experience' || s.type==='advanced')
  if (issue) {
    const reason=issue.reason || (issue!==next ? 'Сверьте условие «'+types[issue.type]+'».' : '')
    return {...result(issue.state==='short'?'short':'check','ask',reason),issue}
  }
  const timing=schedule(rule,steps,rule.day,weekly)
  // Keep the path in the catalogue, but never ask for a hypothetical
  // enrolment date when the estimated programme already misses its deadline.
  if (timing.limited) return {...result('other','blocked',timing.reason),timing}
  if (timing.reason) return {...result('check','ask',timing.reason),timing}
  const code=next.state==='pending' ? 'pending' : next.type==='retraining' ? 'retrain' : 'study'
  return {...result(code,'plan'),months:timing.months}
}

const rank={done:0,plan:1,ask:2,blocked:3}
const programs=path=>path.steps.filter(s=>s.state==='missing').length
function priority(path) {
  // Check a potentially sufficient retraining certificate before sending the
  // user through another programme just because the certificate lacks a date.
  if (path.verdict==='ask' && path.missing===1 && path.steps.at(-1).type==='retraining' &&
    path.steps.at(-1).before && path.steps.at(-1).state==='unknown') return 0.5
  return rank[path.verdict]
}
function continuity(path) {
  if (path.code==='retrain' && path.missing===1) return 0
  if (path.code==='pending') return 1
  return 2
}
function compare(paths) {
  // When any duration is missing, compare the number of new programmes first.
  // Known durations still break ties within that group, even with a third,
  // unmeasured alternative. Keep the same ordering keys for every comparison.
  const plans=paths.filter(p=>p.verdict==='plan' && p.inScope)
  const comparable=plans.every(p=>p.months!==null)
  // Remaining time for an ongoing programme is not a full new study period.
  const ongoing=new Set(plans.filter(p=>p.code==='pending').map(programs))
  return (a,b)=>{
    const group=b.inScope-a.inScope || b.related-a.related || priority(a)-priority(b)
    if (group) return group
    if (a.verdict==='plan') {
      const count=programs(a)-programs(b)
      if ((!comparable || !a.inScope) && count) return count
      if (ongoing.has(programs(a)) && continuity(a)!==continuity(b)) return continuity(a)-continuity(b)
      const duration=(a.months ?? Infinity)-(b.months ?? Infinity)
      if (duration) return duration
      const difference=count || continuity(a)-continuity(b) || a.missing-b.missing
      if (difference) return difference
    }
    return order.indexOf(a.code)-order.indexOf(b.code) || a.missing-b.missing
  }
}

// Derive each job view afresh, so a new job or workload can replace the
// previous winner without losing alternatives or changing shared rule data.
export function forJob(rule, job='', weekly=Number(defaultLoad)) {
  const paths=rule.candidates.filter(path=>!job || path.jobs.includes(job))
    .map(path=>assessPath(rule,path,job,Number(weekly)))
  if (rule.personal) paths.sort(compare(paths))
  const best=paths[0]
  return {...rule,paths,code:best?.code ?? 'other',verdict:best?.verdict ?? 'blocked',
    related:!!best?.related && best.inScope}
}

export function routesFor(facts,basis=null,{day=today(),weekly=Number(defaultLoad)}={}) {
  const active=activeRules(entries,day)
  const evidence=basis ? [...facts].sort((a,b)=>matches(b,basis)-matches(a,basis)) : facts
  const plan=createPlanner(active,evidence,day)
  const hasDiploma=facts.some(f=>(basic.includes(f.type) || f.type==='higher') && f.name)
  const otherDegree=facts.some(f=>f.type==='higher' || (f.type!=='college' && f.name===otherSpecialty))
  return active.map(rule=>{
    const restrictions=Object.fromEntries(rule.jobs.map(j=>[j,jobRestriction(rule,j,facts)]))
    const candidates=rule.paths.map((path,i)=>{
      const steps=plan(rule,path)
      const jobs=[...(rule.pathJobs?.[i] ?? rule.jobs)].sort((a,b)=>!!restrictions[a]-!!restrictions[b])
      const id=(rule.level==='spo'?'II.':'I.')+rule.pos+'·'+(i+1)
      return {steps,jobs,id,inScope:usesBasis(steps,basis)}
    })
    return forJob({...rule,candidates,restrictions,day,hasDiploma,otherDegree,personal:facts.length>0},'',weekly)
  }).sort((a,b)=>order.indexOf(a.code)-order.indexOf(b.code) || a.name.localeCompare(b.name,'ru'))
}
