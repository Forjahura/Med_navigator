import {diplomaName, optionsFor, reviewCourses, shortDate} from './routes.js'
import {requiresTechnologistDiploma} from './jobRules.js'

const program = {
  degree:'специалитета', bachelor:'бакалавриата', master:'магистратуры', college:'программы СПО',
  training:'ординатуры или интернатуры', residency:'ординатуры', internship:'интернатуры',
  advanced:'повышения квалификации', retraining:'переподготовки',
}
export const completionLabel=f=>'Дата окончания '+program[f.type]

function experienceHint(s, first) {
  const work=s.workFact ?? s.fact
  const names=s.workNames ?? s.names
  const name=first.type==='equivalent' && first.state==='done' ? first.fact.name : names.length===1 ? names[0] : ''
  const profile=name?' по профилю «'+name+'»':''
  const threshold=s.minYearsExclusive?'более '+s.minYearsExclusive+' лет':
    'не менее '+(s.minMonths ?? s.minYears*12)+' месяцев'
  if (s.state==='mismatch') return {field:'name',fact:work,text:'Уточните профиль стажа. Образование указано по специальности «'+name+'».'}
  const field=work?.start!==undefined?'start':work || name?'months':'name'
  const text=s.workNames
    ? work ? 'Проверьте стаж и периоды работы. '+s.reason : 'Укажите должность и периоды работы для проверки стажа по приказу.'
    : s.reason || (s.state==='short'?'Проверьте стаж':'Уточните стаж')+profile+'. Требуется '+threshold+'.'
  return {type:'experience',name,fact:work,field,text,choices:names}
}

// The prompt and the field come from the very same job-specific path.
// A suggested record is a draft. It is never evidence just because the row was opened.
export function clarificationFor(path, rule, facts) {
  if (path.verdict!=='ask') return null
  const {steps,issue,timing}=path
  const first=steps[0]
  function target({text,field='name',fact,type,name='',choices}) {
    const record=fact?.sourceFact ?? fact
    const index=facts.indexOf(record)
    if (index>=0) return {text,field,index}
    const value=field!=='name' && optionsFor(type).includes(name)?name:''
    return {text,index:facts.length,field:value?field:'name',draft:{type,name:value},choices:choices || (name?[name]:undefined)}
  }
  if (path.restrictedJob) {
    if (requiresTechnologistDiploma(path.restrictedJob)) {
      const diploma=facts.find(f=>f.type==='college' && f.name==='Лабораторная диагностика')
      return target({text:path.reason,type:'college',fact:diploma,choices:['Лабораторная диагностика']})
    }
    return {text:path.reason,field:'goal'}
  }
  if (issue?.clarify) return target({...issue.clarify,text:issue.reason})
  if (first.type==='equivalent' && !first.fact) {
    if (!facts.some(f=>['degree','bachelor','master'].includes(f.type))) {
      return target({type:'degree',text:'Если есть диплом о высшем образовании, укажите уровень и специальность.'})
    }
    const work=steps.find(s=>s.type==='experience')
    return target({type:'advanced',choices:first.names,text:'Уточните профиль переподготовки или повышения квалификации.'+
      (work?.minYearsExclusive?' Нужен стаж более '+work.minYearsExclusive+' лет по профилю.':'')})
  }
  if (timing) {
    const {end,step}=timing
    const s=steps.find(s=>s.state==='pending' && !s.fact?.date) ?? step
    const names=s.planNames ?? s.names
    const name=s.fact?.name ?? (names.length===1?names[0]:'')
    const label=program[s.fact?.type ?? s.type]
    const profile=name && name!==rule.name?' по специальности «'+name+'»':''
    const limit=end?' Срок по приказу — до '+shortDate(end)+'.':''
    const text=s.fact ? (s.fact.date?'Проверьте':'Укажите')+' ожидаемую дату окончания '+label+profile+'.'
      : 'Если уже поступили, укажите дату окончания '+label+profile+'.'
    return target({text:text+limit,field:'date',fact:s.fact,type:s.type==='training'?'residency':s.type,name,choices:names})
  }

  const s=issue ?? steps.find(s=>s.state!=='done')
  if (s.type==='experience' || s.workNames) return target(experienceHint(s,first))
  if (s.type==='review') {
    if (s.residencyGroups) return target({type:'residency',text:'Уточните специальность ординатуры или интернатуры.'})
    const kinds=reviewCourses(s)
    if (!kinds.length) return {text:s.names[0],field:'goal'}
    const fact=facts.find(f=>kinds.includes(f.type) && f.name===rule.name)
    const label=kinds.length>1?'переподготовки или повышения квалификации':program[kinds[0]]
    return target({type:kinds[0],name:rule.name,fact,field:'date',text:'Уточните дату окончания '+label+
      (s.before?'. Нужен документ до '+shortDate(s.before)+'.':'.')+' Профиль нужно сверить по приказу.'})
  }
  const fact=s.fact?.sourceFact ?? s.fact
  if (s.minHours && ['unknown','insufficient'].includes(s.state)) {
    return target({fact,field:'hours',text:'Уточните объём программы «'+fact.name+'». Требуется не менее '+s.minHours+' акад. ч.'})
  }
  if (fact?.type==='degree' && !s.names.includes(fact.name) && s.names.some(n=>diplomaName(n)===fact.name)) {
    return target({fact,text:'Выберите в анкете специальность «'+fact.name+'» с профилем из диплома.'})
  }
  if (s.type==='advanced' && !fact) return target({type:'advanced',text:'Укажите программу повышения квалификации.',choices:s.names})
  const label=program[fact?.type ?? s.type]
  const name=fact?.name ?? (s.names.length===1?s.names[0]:'')
  const title=name?' «'+name+'»':''
  const text=s.reason && fact ? s.reason+' Проверьте дату окончания '+label+title+'.' :
    'Укажите дату окончания '+label+title+'.'+(s.before?' Нужен документ до '+shortDate(s.before)+'.':'')
  return target({text,field:'date',fact,name,type:s.type==='training'?'residency':s.type,choices:s.names})
}
