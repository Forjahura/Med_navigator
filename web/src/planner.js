import {assessSteps} from './plannerFacts.js'
import {qualificationEvidence} from './qualification.js'
import {shortDate} from './plannerDates.js'
import {estimate, period} from './duration.js'

const training = type => ['residency','training'].includes(type)
const documentType = type => training(type) ? 'residency' : type
const required = s => s.state==='missing'
const completed = s => s.state==='done'
const source = ({name, url, reference, until}) => ({name, url, reference, until})

// Compile a request-local lookup of ways to obtain a particular document.
// Matching a title is not sufficient: a retraining course cannot produce a residency.
// Completed internships may satisfy a training condition. Only residency is planned.
export function createPlanner(rules, facts, day) {
  const byName = new Map(rules.filter(r=>!r.closed).map(r=>[r.level+':'+r.name,r]))
  const records = qualificationEvidence(rules,facts,day)
  const evaluated = new Map()
  function evidence(path) {
    if (!evaluated.has(path)) evaluated.set(path,assessSteps(path,records,day))
    return evaluated.get(path)
  }

  function expand(rule, path, visiting=new Set()) {
    const steps=evidence(path)
    if (!facts.length || !['done','pending'].includes(steps[0].state)) return steps
    const result=[]
    for (const [i,step] of steps.entries()) {
      if (!i || i===steps.length-1 || !required(step) || !['residency','training','retraining'].includes(step.type)) {
        result.push(step)
        continue
      }
      const options=[]
      for (const name of step.names) {
        const target=byName.get(rule.level+':'+name)
        const type=documentType(step.type)
        const key=target?.id+':'+type
        if (!target || visiting.has(key)) continue
        for (const route of target.paths) {
          const last=route.at(-1)
          if (last.names.includes(name) && documentType(last.type)===type) {
            const candidate=expand(target,route,new Set([...visiting,key]))
            // Work, documents before a past cutoff and manual checks cannot be
            // invented to satisfy a prerequisite through a different specialty.
            if (!completed(candidate[0]) && candidate[0].state!=='pending') continue
            if (!candidate.every(s=>completed(s) || s.state==='pending' ||
              (required(s) && (training(s.type) || s.type==='retraining')))) continue
            const prior=candidate.slice(1,-1)
            options.push({name,target,prior,output:candidate.at(-1)})
          }
        }
      }
      if (!options.length) {
        result.push({...step,state:'manual',reason:'В базе нет подтверждённого пути к этому промежуточному документу по вашей анкете.'})
        continue
      }

      // Keep all direct alternative programmes. If prerequisites differ, use one
      // complete chain rather than combining the steps of several programmes.
      const count = option => option.prior.filter(required).length
      const best = options.sort((a,b)=>count(a)-count(b) || a.prior.length-b.prior.length)[0]
      const names = best.prior.length ? [best.name] : [...new Set(options.filter(o=>!o.prior.length).map(o=>o.name))]
      const planned={...step,planNames:names}
      if (names.length===1) {
        planned.source=source(best.target)
        if (best.output.minHours) planned.minHours=Math.max(step.minHours || 0,best.output.minHours)
        if (best.output.before && (!step.before || best.output.before<step.before)) planned.before=best.output.before
      }
      for (const s of best.prior) result.push({...s,source:s.source ?? source(best.target)})
      result.push(planned)
    }
    return result
  }
  return expand
}

// The interval is half-open. Advance by calendar months, then prorate the
// fractional part for the indicative course schedule, never rounding to zero.
function finishDate(day, months) {
  const whole=Math.floor(months)
  const [year,month,date]=day.split('-').map(Number)
  const last=new Date(Date.UTC(year,month+whole,0)).getUTCDate()
  const start=Date.UTC(year,month-1+whole,Math.min(last,date))
  return new Date(start+Math.ceil((months-whole)*last)*86400000).toISOString().slice(0,10)
}

// A lower bound can rule out a deadline. It cannot prove that one route
// is faster than another, or that a particular course will fit the window.
function lengthOf(rule,step,weekly) {
  if (!required(step) || step.also) return {}
  let earliest, exact=true
  for (const name of step.planNames ?? step.names) {
    const info=period(rule,step,name)
    if (!info) return {}
    const duration=info.hours ? estimate(info.hours,weekly) : info.years*12
    if (!Number.isFinite(duration) || duration<=0) return {}
    if (info.minimum || (earliest && earliest!==duration)) exact=false
    earliest=Math.min(earliest ?? duration,duration)
  }
  return {earliest, exact}
}

export function schedule(rule, steps, day, weekly) {
  let months=0, start=day, uncertain=false
  let undated, check
  for (const step of steps) {
    if (completed(step)) continue
    const end=[step.before,step.source?.until,rule.until].filter(Boolean).sort()[0]
    if (step.state==='pending') {
      const date=step.fact?.inProgress && step.fact?.date
      if (date && date<start) {
        return {months:null,step,reason:'Проверьте порядок планируемых дат окончания обучения.'}
      }
      // Even if an ongoing programme has no finish date, the following
      // programme cannot start earlier than today. Keep that lower bound.
      undated=date ? undefined : step
      start=date || start
      uncertain=!date
      months=null
    } else {
      const {earliest,exact}=lengthOf(rule,step,weekly)
      if (!exact) uncertain=true
      months=months!==null && exact ? months+earliest : null
      if (earliest) start=finishDate(start,earliest)
    }
    if (end && start>=end) {
      const finish=step.state==='pending' && step.fact?.date ? 'Указанная дата окончания' : 'Расчётная дата окончания'
      const date=(uncertain?'не раньше ':'')+shortDate(start)
      return {months:null,step,end,limited:true,reason:finish+' — '+date+'. Срок по приказу — до '+shortDate(end)+'.'}
    }
    if (!check && uncertain && end && (end<rule.until || rule.until<'2032-09-01')) {
      // A later stage can still rule out the whole path even if the missing
      // date is as early as possible. Ask only after checking the whole path.
      check=undated
        ? {months:null,step:undated,end,reason:'Уточните, завершится ли обучение до '+shortDate(end)+'.'}
        : {months:null,step,end,limited:true,reason:'Обучение нужно завершить до '+shortDate(end)+'. Уточните срок программы в учебной организации.'}
    }
  }
  return check ?? {months}
}
