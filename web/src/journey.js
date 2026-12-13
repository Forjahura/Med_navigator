import {atDate, basic, isDate, optionsFor, rules, shortDate, status, today, types} from './routes.js'

export const blank = () => ({mode:'education', goal:'', date:today(), facts:[{type:'degree', name:''}]})
export const example = [
  {type:'degree', name:'Лечебное дело'},
  {type:'residency', name:'Терапия'},
]
export function exampleFor({mode,goal}) {
  if(mode==='education') return example
  switch(goal) {
    case 'nursing': return [{type:'bachelor', name:'Сестринское дело'}]
    case 'nursing-spo': return [{type:'college', name:'Лечебное дело'}]
    case 'pharmacy': return [{type:'degree', name:'Фармация', date:'2021-06-30'}]
    case 'pharmacy-spo': return [{type:'college', name:'Фармация'}]
    case 'aviation': return [{type:'degree',name:'Педиатрия'}, {type:'residency',name:'Неврология'}]
    default: return example
  }
}
export const baseTypes = [...basic, 'equivalent']
export const recordTypes = [...baseTypes, 'residency', 'internship', 'retraining', 'experience']
export const clinicalDegree = f => f.type==='degree' && ['Педиатрия','Лечебное дело'].includes(f.name)
export const hasDate = f => f.type==='degree' && f.name==='Фармация' && !f.inProgress
export const entered = facts => facts.filter(f => f.name)
export const knowsGoal = id => rules.some(r=>r.id===id)

// Only the screen and optional public specialty code appear in the URL.
export function screenFor(hash) {
  const [page, id] = hash.replace(/^#\/?/, '').split('/')
  if (['compare','library','saved'].includes(page)) return {page}
  if (['map','goal','saved-map','compare-map'].includes(page)) {
    if (knowsGoal(id)) return {page:'graph', origin:page, id}
    if (page==='map') return {page:'graph', origin:page}
  }
  return {page:'find'}
}

export function changeType(fact, type) {
  const compatible = ['residency','internship'].includes(fact.type) && ['residency','internship'].includes(type)
  if (compatible && optionsFor(type).includes(fact.name)) return {...fact,type}
  return {type, name:''}
}

export function validate(model) {
  const {mode, goal, facts, date} = model
  const issues = {}
  if (mode==='target' && !knowsGoal(goal)) issues.goal='Выберите специальность или должность.'
  if(!facts.length) issues.name0='Добавьте образование.'
  const optional = mode==='target' && facts.length===1 && !facts[0].name
  for(const [i,f] of facts.entries()) {
    if(!f.name && !optional) {
      issues['name'+i] = i ? 'Выберите специальность или удалите запись.' : 'Укажите специальность по диплому или месту учёбы.'
    }
    if(f.type==='experience' && f.months!==undefined &&
      (!Number.isInteger(f.months) || f.months<0 || f.months>1200)) {
      issues['months'+i]='Укажите целое число месяцев от 0 до 1200.'
    }
    if (hasDate(f) && f.date && (f.date>today() || !isDate(f.date))) {
      issues['date'+i]='Проверьте дату окончания. Если вы ещё учитесь, отметьте это в анкете.'
    }
  }
  if(!atDate(date).length) issues.date='Выберите дату с 01.09.2023 по 31.08.2032.'
  return issues
}

export function factText(f) {
  if(f.type==='experience') return f.months===undefined?'Стаж не указан':'Стаж · '+f.months+' мес.'
  return types[f.type] + (f.inProgress?' · учусь':f.date?' · '+shortDate(f.date):'')
}

export function variant(path) {
  const first=path.steps[0]
  if(first.type==='equivalent') return 'Стаж и переподготовка'
  if(path.steps.some(s=>s.type==='retraining')) return 'Переподготовка'
  if(path.steps.length===1) return types[first.type]
  return types[path.steps[1].type]
}

export function nextStep(path) {
  const s = path.steps.find(item=>item.state!=='done')
  if(!s) return status.ready
  if(s.state==='ineligible') return 'Дата диплома не подходит'
  if(s.state==='mismatch') return 'Уточните профиль стажа'
  if(s.type==='experience') return s.state==='short' ? 'Недостаточно стажа' : 'Уточните стаж'
  if(s.state==='unknown') return 'Уточните дату диплома'
  if(s.state==='pending') return 'Завершить обучение'
  if(s.type==='equivalent') return 'Нужны профильное образование и ДПО'
  if(s.type==='degree') return 'Нужен специалитет по профилю'
  if(s.type==='college') return 'Нужно СПО по профилю'
  if(s.type==='bachelor') return 'Нужен бакалавриат по профилю'
  if(s.type==='training') return 'Интернатура или ординатура'
  return status[path.code] || types[s.type]
}

export function pathSummary(path, general) {
  const count=path.steps.length
  if(general) return count===1?'Один этап подготовки':count+' этапа подготовки'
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
    if(!rule.related || !(rule.name+' '+rule.job).toLocaleLowerCase('ru').includes(q)) continue
    const label=nextStep(rule.paths[0])
    if(!result.has(label)) result.set(label, {code:rule.code,label,rules:[]})
    result.get(label).rules.push(rule)
  }
  return Array.from(result.values())
}

export function readModel(raw) {
  try {
    const model = JSON.parse(raw)
    if (!['target','education'].includes(model.mode) || !Array.isArray(model.facts) ||
        !baseTypes.includes(model.facts[0]?.type) || typeof model.date!=='string' ||
        (model.goal!=='' && !knowsGoal(model.goal))) return blank()
    for (const f of model.facts) {
      if ((f.inProgress!==undefined && typeof f.inProgress!=='boolean') || !recordTypes.includes(f.type) || (f.name!=='' && !optionsFor(f.type).includes(f.name)) ||
          (f.date && typeof f.date!=='string') || (f.months!==undefined && typeof f.months!=='number')) return blank()
    }
    return model
  } catch { return blank() }
}
