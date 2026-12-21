import {experienceIssues, experienceLabel, isExperienceRecord} from './experience.js'
import {basic, isDate, needsDate, needsHours, optionsFor, rules, shortDate, status, today, types} from './routes.js'

export const blank = () => ({mode:'education', goal:'', facts:[{type:'degree', name:''}]})
export const example = [
  {type:'degree', name:'Лечебное дело', date:'2020-06-30'},
  {type:'residency', name:'Терапия'},
]
export function exampleFor({mode,goal}) {
  if(mode==='education') return [example[0], {type:'residency', name:'Гастроэнтерология'}]
  switch(goal) {
    case 'nursing': return [{type:'bachelor', name:'Сестринское дело'}]
    case 'nursing-spo': return [{type:'college', name:'Лечебное дело'}]
    case 'pharmacy': return [{type:'degree', name:'Фармация', date:'2021-06-30'}]
    case 'pharmacy-spo': return [{type:'college', name:'Фармация'}]
    case 'aviation': return [{type:'degree',name:'Педиатрия'}, {type:'residency',name:'Неврология'}]
    case 'cardiology': return example
    default: {
      const paths=rules.find(r=>r.id===goal)?.paths
      const diplomas=paths?.map(p=>p[0]).filter(s=>basic.includes(s.type))
      const first=diplomas?.find(s=>!s.before) ?? diplomas?.[0]
      if (!first) return example
      const fact={type:first.type, name:first.names[0]}
      if (needsDate(fact)) fact.date=first.before?'2009-06-30':'2025-06-30'
      return [fact]
    }
  }
}
export const baseTypes = basic
export const recordTypes = [...baseTypes, 'residency', 'internship', 'retraining', 'advanced', 'experience']
export const clinicalDegree = f => f.type==='degree' && ['Педиатрия','Лечебное дело'].includes(f.name)
export const hasDate = needsDate
export const entered = facts => facts.filter(f => f.name)
export const knowsGoal = id => rules.some(r=>r.id===id)

// Only the screen and optional public specialty and job numbers appear in the URL.
export function screenFor(hash) {
  const [page, id, role] = hash.replace(/^#\/?/, '').split('/')
  if (['library','saved'].includes(page)) return {page}
  if (['map','goal','saved-map'].includes(page)) {
    if (knowsGoal(id)) {
      const rule=rules.find(r=>r.id===id)
      const job=rule.jobs[Number(role)-1]
      return {page:'graph', origin:page, id, ...(job?{job}:{})}
    }
    if (page==='map') return {page:'graph', origin:page}
  }
  return {page:'find'}
}

// Old bookmarks store the goal alone. A chosen job adds its public position.
export function readBookmarks(raw) {
  try {
    const keys=JSON.parse(raw)
    if(!Array.isArray(keys)) return []
    return [...new Set(keys.filter(key=>{
      if(typeof key!=='string') return false
      const {id,job}=screenFor('saved-map/'+key)
      if(!id) return false
      const role=job?'/'+(rules.find(r=>r.id===id).jobs.indexOf(job)+1):''
      return key===id+role
    }))]
  } catch { return [] }
}

export function changeType(fact, type) {
  const compatible = ['residency','internship'].includes(fact.type) && ['residency','internship'].includes(type)
  if (compatible && optionsFor(type).includes(fact.name)) return {...fact,type}
  return {type, name:''}
}

export function validate(model) {
  const {mode, goal, facts} = model
  const issues = {}
  if (mode==='target' && !knowsGoal(goal)) issues.goal='Выберите специальность или должность.'
  if(!facts.length) issues.name0='Добавьте образование.'
  const optional = mode==='target' && facts.length===1 && !facts[0].name
  for(const [i,f] of facts.entries()) {
    if(!f.name && !optional) {
      issues['name'+i] = i ? 'Выберите специальность или удалите запись.' : 'Укажите специальность по диплому или месту учёбы.'
    }
    if (f.type==='experience') Object.assign(issues,experienceIssues(f,i,today()))
    else if (f.date && (!isDate(f.date) || (f.inProgress ? f.date<today() : f.date>today()))) {
      issues['date'+i]=f.inProgress ? 'Ожидаемая дата окончания не может быть в прошлом.' :
        'Проверьте дату окончания. Если вы ещё учитесь, отметьте это в анкете.'
    }
    if (needsHours(f) && f.hours!==undefined && (!Number.isInteger(f.hours) || f.hours<=0)) {
      issues['hours'+i]='Укажите положительное целое число часов.'
    }
  }
  return issues
}

// The header can open the navigator without submitting the form. A draft with
// validation errors must not silently produce a partial personal recommendation.
export function navigatorFacts(facts) {
  return Object.keys(validate({mode:'education',facts})).length ? [] : entered(facts)
}

export function factText(f) {
  if(f.type==='experience') return experienceLabel(f)
  return types[f.type] + (f.inProgress?' · учусь'+(f.date?' до '+shortDate(f.date):''):f.date?' · '+shortDate(f.date):'') + (f.hours?' · '+f.hours+' ч':'')
}

export function variant(path) {
  const first=path.steps[0]
  if(first.type==='equivalent') return 'Стаж и переподготовка'
  if(first.type==='higher') return 'По стажу работы'
  if(path.steps.some(s=>s.type==='experience')) return 'С учётом стажа'
  if(path.steps.at(-1).minHours) return 'Переподготовка от '+path.steps.at(-1).minHours+' ч'
  if(path.steps.some(s=>s.type==='retraining')) return 'Переподготовка'
  if(path.steps.length===1) return types[first.type]
  return types[path.steps[1].type]
}

// The planner ranks all job-specific options. Inspecting one of them changes
// the details without changing which path is recommended.
export function routeView(paths, selection=null) {
  const best=paths[0]
  const path=paths.find(p=>p.id===selection) ?? best
  const comparable=paths.every(p=>p.verdict!=='plan' || Number.isFinite(p.months))
  const title=best.verdict==='plan' ? (comparable?'Оптимальный маршрут':'Основной маршрут')
    : best.verdict==='done' ? 'Требования выполнены' : ''
  return {best,path,options:paths,title}
}

export function nextStep(path) {
  if (path.reason) return path.reason
  const first=path.steps[0]
  if(first?.type==='equivalent' && first.state==='missing') {
    const work=path.steps.find(s=>s.type==='experience')
    const training='Нужны высшее образование и ДПО по одному из указанных профилей'
    if(work?.minYearsExclusive && work.state!=='done')
      return training+' и стаж более '+work.minYearsExclusive+' лет по специальности из перечня.'
    return training+'.'
  }
  const issue=path.verdict==='ask' && path.steps.find(item=>
    ['unknown','manual','insufficient','mismatch','short'].includes(item.state) ||
    (['experience','advanced'].includes(item.type) && item.state!=='done'))
  const s = issue || path.steps.find(item=>item.state!=='done')
  if(!s) return status.ready
  if(s.reason) return s.reason
  if(s.state==='ineligible') return 'Дата диплома не подходит'
  if(s.state==='mismatch') return 'Уточните профиль стажа'
  if(s.state==='manual') return 'Сверить условия с приказом'
  if(s.state==='insufficient') return 'Недостаточно часов'
  if(s.state==='unknown' && s.minHours) return 'Уточните объём программы'
  if(s.before && s.before<=today() && s.state==='missing') return 'Проверить ранее полученное образование'
  if(s.type==='experience') return s.state==='short' ? 'Недостаточно стажа' : 'Уточните стаж'
  if(s.state==='unknown') return 'Уточните дату диплома'
  if(s.state==='pending') return 'Завершить обучение'
  if(s.type==='equivalent') return 'Нужны профильное образование и ДПО'
  const names=s.planNames ?? s.names
  const field=names?.length && names.length<=2 ? ' по специальности «'+names.join('» или «')+'»' : ' по профилю'
  if(s.type==='degree') return 'Нужен специалитет'+field
  if(s.type==='college') return 'Нужно СПО'+field
  if(s.type==='bachelor') return 'Нужен бакалавриат'+field
  if(s.type==='master') return 'Магистратура'
  if(s.type==='advanced') return 'Повышение квалификации'
  if(s.type==='higher') return 'Нужно высшее образование'
  if(s.type==='training' || s.type==='residency') return 'Ординатура'+field
  if(s.type==='retraining') return 'Переподготовка'+field
  return status[path.code] || types[s.type]
}

export function pathSummary(path, general) {
  const count=path.steps.length
  if(general) return count===1?'Один этап подготовки':count+(count<5?' этапа подготовки':' этапов подготовки')
  if(path.verdict==='blocked') return path.timing?.limited?'Ограничение по сроку':'Не подходит по анкете'
  if(path.verdict==='ask') return 'Нужно уточнение'
  if(path.code==='ready') return 'Все условия обучения выполнены'
  if(['check','short','other'].includes(path.code)) return nextStep(path)
  if(path.code==='pending') return path.missing===1?'Осталось завершить обучение':'Сначала завершите обучение'
  return 'Выполнено '+(count-path.missing)+' из '+count+' условий'
}

// A graph node always points at a complete evaluated path, never a mix of two alternatives.
export function branches(routes, query='') {
  const q = query.trim().toLocaleLowerCase('ru')
  const result = new Map()
  for(const rule of routes) {
    if(!rule.related) continue
    const byName=rule.name.toLocaleLowerCase('ru').includes(q)
    const job=byName ? rule.paths[0].jobs[0] : rule.jobs.find(j=>j.toLocaleLowerCase('ru')===q)
      || rule.jobs.find(j=>j.toLocaleLowerCase('ru').includes(q))
    if(!job) continue
    const path=byName ? rule.paths[0] : rule.paths.find(p=>p.related && p.jobs.includes(job))
    if(!path) continue
    const label=nextStep(path)
    if(!result.has(label)) result.set(label, {code:path.code,label,rules:[]})
    result.get(label).rules.push({...rule, job, code:path.code, matchJob: byName ? '' : '/'+(rule.jobs.indexOf(job)+1)})
  }
  return Array.from(result.values())
}

export function readModel(raw) {
  try {
    const model = JSON.parse(raw)
    const legacy=['higher','equivalent']
    if (!['target','education'].includes(model.mode) || !Array.isArray(model.facts) ||
        ![...baseTypes,...legacy].includes(model.facts[0]?.type) ||
        (model.goal!=='' && !knowsGoal(model.goal))) return blank()
    for (const f of model.facts) {
      if ((f.type==='experience' && !isExperienceRecord(f)) || (f.inProgress!==undefined && typeof f.inProgress!=='boolean') || (!recordTypes.includes(f.type) && !legacy.includes(f.type)) || (f.name!=='' && !optionsFor(f.type).includes(f.name)) ||
          (f.date && typeof f.date!=='string') || (f.months!==undefined && typeof f.months!=='number') ||
          (f.hours!==undefined && (!Number.isInteger(f.hours) || f.hours<=0))) return blank()
    }
    // An old self-declared qualification is not proof of a particular diploma
    // or course. Keep all real records and ask for the missing documents.
    const facts=model.facts.filter(f=>!legacy.includes(f.type))
    if (!baseTypes.includes(facts[0]?.type)) {
      const index=facts.findIndex(f=>baseTypes.includes(f.type))
      facts.unshift(index<0 ? blank().facts[0] : facts.splice(index,1)[0])
    }
    const migrated=model.facts.some(f=>legacy.includes(f.type)) || model.migrated===true
    const role=typeof model.role==='string' && screenFor('goal/'+model.goal+model.role).job ? model.role : ''
    return {mode:model.mode, goal:model.goal, facts, ...(role?{role}:{}), ...(migrated?{migrated:true}:{})}
  } catch { return blank() }
}
