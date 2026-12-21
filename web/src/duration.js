import education from './education.json' with {type: 'json'}
import courses from './retraining.json' with {type: 'json'}
import {today} from './plannerDates.js'
import {diplomaName} from './plannerFacts.js'

export const order266 = 'https://publication.pravo.gov.ru/document/0001202504230011'
export const hasClassroomRule = day => day >= '2025-09-01' && day < '2031-09-01'
export const activeCourses = courses.filter(c=>c.from<=today() && (!c.until || today()<c.until))
export const residencies = education.filter(e=>e.type==='residency').sort((a,b)=>a.name.localeCompare(b.name,'ru'))

export const defaultLoad = '36'
export function monthlyLoad(weekly) {
  return Number.isInteger(weekly) && weekly>0 && weekly<=168 ? weekly*52/12 : null
}

// Both the program and the weekly load use academic hours. Round only for display.
export function estimate(hours, weekly) {
  const load=monthlyLoad(weekly)
  return load && Number.isInteger(hours) && hours>0 ? hours/load : null
}

export function period(rule, step, name, type=step.fact?.type ?? step.type) {
  if (!step.names.includes(name) && !step.names.includes(diplomaName(name))) return null
  if (step.type!=='retraining') {
    const program=type==='training' ? 'residency' : type
    return education.find(e=>e.type===program && e.name===diplomaName(name)) ?? null
  }
  let sources=activeCourses.filter(c=>c.name===name && c.level===rule.level)
  // In 507н, 525н and 536н the applicable appendix depends on the entrance qualification.
  if (sources.some(c=>c.variant?.startsWith('Приложение'))) {
    sources=sources.filter(c=>c.variant===(step.minHours===1296?'Приложение № 1':'Приложение № 2'))
  }
  if (sources.length && sources.every(c=>c.hours===sources[0].hours && c.hours>=(step.minHours ?? 0))) {
    return {hours:sources[0].hours, sources}
  }
  if (step.minHours) return {hours:step.minHours, minimum:true, sources:[rule]}
  return null
}

const number = new Intl.NumberFormat('ru-RU', {maximumFractionDigits:1})
export const formatMonths = months => number.format(months)+' мес.'

export function studyOptions(rule, step) {
  const names=step.fact ? [step.fact.name] : step.planNames ?? step.names
  const kinds=step.fact ? [step.fact.type] : [step.type,...(step.also || [])]
  const options=kinds.flatMap(type=>names.map(name=>({
    type, name, info:period(rule, step, name, type),
  })))
  // Never assume that all specialties listed together have the same study period.
  const common=options[0].info?.years
  const uniform=common && options.every(o=>o.info?.years===common && !o.info.minimum)
  return {step, options, initial:options.length===1 || uniform ? 0 : ''}
}

export function totalMonths(programs, weekly) {
  if (programs.length<2 || programs.some(p=>!p)) return null
  const periods=programs.map(p=>p.hours ? estimate(p.hours,weekly) : p.years*12)
  if (!periods.every(m=>Number.isFinite(m) && m>0)) return null
  const months=periods.reduce((sum,m)=>sum+m,0)
  const prefix=programs.some(p=>p.hours) ? '≈ ' : programs.some(p=>p.minimum) ? 'от ' : ''
  return prefix+formatMonths(months)
}

// A short label on the map is safe only when one unambiguous stage is left.
export function remainingPeriod(rule, path, weekly) {
  if (rule.closed || !path.related || (path.verdict && path.verdict!=='plan') || path.missing!==1) return ''
  const step=path.steps.find(s=>s.state!=='done')
  if (step.state!=='missing' || step.names.length!==1 || step.also || (step.before && step.before<=today())) return ''
  const info=period(rule,step,step.names[0])
  if (info?.years) return (info.minimum?'от ':'')+formatMonths(info.years*12)
  const months=estimate(info?.hours,weekly)
  return months ? '≈ '+formatMonths(months) : ''
}
