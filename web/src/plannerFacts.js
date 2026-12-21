import {isDate, shortDate} from './plannerDates.js'
import {assessExperience} from './experience.js'
import {resolveGroup} from './specialtyGroups.js'

export const diplomaName = name => name?.replace(/ \((?:кроме профиля|профиль) «.+»\)$/, '')
export const accepts = step => step.type==='training' ? ['internship','residency'] : [step.type,...(step.also ?? [])]

function check(condition, fact, day) {
  const {date, hours} = fact
  const {before, after, minHours} = condition
  if (date && !isDate(date)) return 'unknown'
  if ((date && before && date>=before) || (date && after && date<=after)) return 'ineligible'
  if (minHours) {
    if (!Number.isInteger(hours) || hours<1) return 'unknown'
    if (hours<minHours) return 'insufficient'
  }
  if (fact.inProgress || date>day) return before && before<=day ? 'ineligible' : 'pending'
  if ((before || after) && !date) return 'unknown'
  return 'done'
}

const preference = ['done','pending','unknown','insufficient','ineligible']
function assess(condition, facts, day) {
  if (['experience','review'].includes(condition.type)) {
    const experience = assessExperience(condition,facts,day)
    return experience ?? {...condition, state:'manual'}
  }
  const allowed = accepts(condition)
  const matches = []
  for (const fact of facts) {
    if (!fact.name) continue
    if (condition.type==='higher') {
      if (!['higher','degree','bachelor','master'].includes(fact.type)) continue
    } else {
      if (!allowed.includes(fact.type)) continue
      if (!condition.names.includes(fact.name) && !(fact.type==='degree' && condition.names.includes(diplomaName(fact.name)))) {
        // A general diploma title is not a confirmation of a particular programme profile.
        if (fact.type==='degree' && condition.names.some(n=>diplomaName(n)===fact.name)) {
          matches.push({fact, state:'manual', reason:'Уточните профиль программы в дипломе.'})
        }
        continue
      }
    }
    if (condition.type==='equivalent' && fact.hint) matches.push(fact.hint)
    else matches.push({fact,state:check(condition,fact,day)})
  }
  const best = preference.map(state=>matches.find(m=>m.state===state)).find(Boolean) ?? matches[0]
  if (best) return {...condition, ...best, evidence:matches.filter(m=>m.state==='done').map(m=>m.fact)}
  if (condition.before && condition.before<=day) {
    return {...condition, state:'manual', reason:'Нужен документ, полученный до '+shortDate(condition.before)+'. Проверьте ранее пройденное обучение.'}
  }
  return {...condition, state:'missing'}
}

// When a certificate is undated, the date of an earlier required document
// is still a lower bound. Never display that bound as the certificate date.
export const evidenceDate = fact => fact.date || fact.qualifiedSince || ''

// Choose a consistent set of dated records. Working back from the last document
// gives each earlier stage its latest feasible cutoff. An undated duplicate must
// never turn an explicit contradiction into an automatic confirmation.
function checkOrder(steps) {
  // Two residencies in the same row (I.21·3) are both required. Neither
  // residency is a prerequisite for the other.
  const layers=[]
  for (const step of steps) {
    if (step.state!=='done' || !step.evidence?.length) continue
    if (step.type==='residency' && layers.at(-1)?.[0].type==='residency') layers.at(-1).push(step)
    else layers.push([step])
  }
  let cutoff
  for (let i=layers.length-1; i>=0; i--) {
    let limit=cutoff
    for (const step of layers[i]) {
      const dated=step.evidence.filter(evidenceDate)
      if (!dated.length) continue
      const feasible=dated.filter(f=>!cutoff || evidenceDate(f)<=cutoff)
      if (!feasible.length) {
        step.state='manual'
        step.reason='Нарушен порядок дат. Проверьте документы об основании и последующем обучении.'
        continue
      }
      step.cutoff=feasible.map(evidenceDate).sort().at(-1)
      if (!limit || step.cutoff<limit) limit=step.cutoff
    }
    cutoff=limit
  }
  let earliest=''
  for (const layer of layers) {
    let floor=earliest
    for (const step of layer) {
      if (!step.cutoff) continue
      step.fact=step.evidence.find(f=>evidenceDate(f) && evidenceDate(f)>=earliest && evidenceDate(f)<=step.cutoff)
      if (evidenceDate(step.fact)>floor) floor=evidenceDate(step.fact)
    }
    earliest=floor
  }
  for (const [i,step] of steps.entries()) {
    delete step.evidence
    delete step.cutoff
    if (step.type==='retraining' && step.state==='done' &&
      steps.slice(0,i).some(s=>s.state!=='done' && s.type!=='experience' && s.type!=='review')) {
      step.state='manual'
      step.reason='Проверьте, какое образование было у вас до переподготовки.'
    }
  }
}

function pairExperience(steps, path, facts, day) {
  const education=steps[0]
  const index=path.findIndex(s=>s.type==='experience')
  if (education.type!=='equivalent' || education.state!=='done' || index<0) return
  const profiles=new Set(education.evidence.map(f=>f.name))
  const course=steps.find(s=>s.type==='retraining')
  const last=course?.evidence?.map(f=>f.date).filter(Boolean).sort().at(-1)
  const eligible=new Set([...profiles].filter(name=>{
    const dated=education.evidence.filter(f=>f.name===name && evidenceDate(f))
    return !last || !dated.length || dated.some(f=>evidenceDate(f)<=last)
  }))
  const work=facts.filter(f=>f.type==='experience' && profiles.has(f.name))
  // Work after an already issued retraining certificate cannot satisfy
  // the prerequisite retroactively.
  const until=last && last<day ? last : day
  let paired=assess(path[index],work.filter(f=>eligible.has(f.name)),until)
  if (!paired.fact) paired=assess(path[index],work,until)
  if (paired.fact) {
    education.evidence=education.evidence.filter(f=>f.name===paired.fact.name)
    education.fact=education.evidence[0]
    if (until<day && paired.fact.start) {
      if (paired.state!=='done') {
        paired.reason='Уточните стаж по профилю «'+paired.fact.name+'» к дате переподготовки '+shortDate(until)+'. Требуется более '+paired.minYearsExclusive+' лет.'
      } else {
        // Keep the dated certificate for which the work period was verified.
        course.evidence=course.evidence.filter(f=>f.date===last)
      }
    }
    steps[index]=paired
  } else {
    const other=steps[index].fact ?? facts.find(f=>f.type==='experience' && f.name && !profiles.has(f.name))
    if (other) steps[index]={...path[index],fact:other,state:'mismatch'}
  }
}

export function assessSteps(path, facts, day) {
  const steps=path.map(condition=>assess(resolveGroup(condition, facts),facts,day))
  pairExperience(steps,path,facts,day)
  checkOrder(steps)
  return steps
}
