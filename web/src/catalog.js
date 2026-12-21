import {forJob} from './routes.js'
import {formatMonths} from './duration.js'
import {findGoals} from './search.js'

export const categories = {
  pending:'Завершить обучение', retrain:'Переподготовка',
  residency:'Ординатура', multiple:'Несколько этапов', other:'Другая подготовка',
  ask:'Нужно уточнить', blocked:'Есть ограничения',
}

export function category(path) {
  if(path.verdict!=='plan') return path.verdict
  if(path.missing>1) return 'multiple'
  if(path.code==='pending') return 'pending'
  const type=path.steps.find(s=>s.state!=='done')?.type
  if(type==='retraining') return 'retrain'
  if(['training','residency'].includes(type)) return 'residency'
  return 'other'
}

export function durationLabel(path) {
  if(path.verdict!=='plan' || !Number.isFinite(path.months) || path.months<=0) return ''
  const approximate=path.steps.some(s=>s.state!=='done' && (s.type==='retraining'||s.state==='pending'))
  return (approximate?'≈ ':'') + formatMonths(path.months)
}

const byDuration = (a,b) => (a.path.months ?? Infinity)-(b.path.months ?? Infinity)
const byTitle = (a,b) => a.rule.name.localeCompare(b.rule.name,'ru')
export function catalog(routes, {query='', detail=false, sort='time'}={}) {
  const searching=!!query.trim()
  const matches=searching ? findGoals(routes,query) : routes.map(rule=>({rule,role:'',rank:0}))
  const rows=[]
  const counts={}
  for(const entry of matches) {
    const {rule,role,rank}=entry
    // Search includes every active target. A filter must never replace the
    // applicant's records or hide a valid alternative for a requested job.
    const target=role?forJob(rule,entry.job):rule
    if(!searching && target.personal && (!target.related || target.closed)) continue
    const path=target.paths[0]
    if(!path) continue
    const advanced=path.steps.some(s=>s.state==='done' &&
      (['residency','internship'].includes(s.fact?.type) || s.fact?.priorTraining))
    if(!searching && detail && !advanced) continue
    const group=category(path)
    const job=role?entry.job:path.jobs[0]
    rows.push({rule,path,group,role,rank,job})
    // Completed qualifications remain visible in the full list and in search.
    // They do not require a separate tab for further training.
    if(categories[group]) counts[group]=(counts[group]||0)+1
  }
  rows.sort((a,b)=>b.rank-a.rank||(sort==='time'?byDuration(a,b):0)||byTitle(a,b))
  const groups=Object.keys(categories).filter(id=>counts[id])
  const preferred=counts.retrain?'retrain':groups[0]
  return {rows,counts,groups,preferred,searching}
}
