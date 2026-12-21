import {assessSteps, evidenceDate} from './plannerFacts.js'

// An "equivalent" condition refers to the qualification requirements of
// another specialty. Use completed documents only, never a planned route.
const university = f => ['degree','bachelor','master','higher'].includes(f.type)
const course = f => ['retraining','advanced'].includes(f.type)
const completed = s => s.state==='done'

function coursesFor(rule, records) {
  const paths=[]
  for (const path of rule?.paths ?? []) {
    const last=path.at(-1)
    if (last.type==='retraining' && last.names.includes(rule.name) && records.some(f=>f.type==='retraining')) {
      // I.21 accepts two programmes, but only the given profile can serve
      // as evidence of retraining in this specialty.
      paths.push([...path.slice(0,-1),{...last,names:[rule.name]}])
    }
    if (records.some(f=>f.type==='advanced')) {
      paths.push([...path,{type:'advanced',names:[rule.name]}])
    }
  }
  return paths
}

function proofFor(steps) {
  const sourceFact=steps.at(-1).fact
  const qualifiedSince=steps.filter(s=>s.fact && s.type!=='experience')
    .map(s=>evidenceDate(s.fact)).sort().at(-1)
  const priorTraining=steps.some(s=>['internship','residency'].includes(s.fact?.type) || s.fact?.priorTraining)
  return {type:'equivalent',name:sourceFact.name,sourceFact,date:sourceFact.date,qualifiedSince,priorTraining}
}

function clarification(name, fact, steps) {
  const ask=(reason,record=fact,field='name')=>
    ({state:'manual',fact,reason,clarify:{type:record.type,name:record.name,field,fact:record}})
  const add=(reason,type,choices)=>
    ({state:'manual',fact,reason,clarify:{type,name:'',field:'name',choices}})
  const label='«'+name+'»'
  if (!steps) return ask('Проверьте по документам, соответствует ли образование требованиям по профилю '+label+'.')
  const missing=steps.find(s=>!completed(s))
  const input=missing.fact?.sourceFact ?? missing.fact
  if (input && course(input) && missing.minHours && ['unknown','insufficient'].includes(missing.state)) {
    return ask('Уточните объём переподготовки по профилю '+label+'. Нужно не менее '+missing.minHours+' акад. ч.',input,'hours')
  }
  if (input && missing.state==='pending') {
    return ask('Обучение по специальности «'+input.name+'» ещё не завершено. Уточните ожидаемую дату окончания.',input,'date')
  }
  if (input && missing.type!=='experience') {
    return ask('Проверьте дату окончания обучения по специальности «'+input.name+'» для подтверждения профиля '+label+'.',input,'date')
  }
  if (missing.type==='degree') {
    return add('Уточните специальность в дипломе специалитета для подтверждения профиля '+label+'.','degree',missing.names)
  }
  if (['training','residency'].includes(missing.type) || missing.residencyGroups) {
    const kind=missing.type==='residency'?'ординатуру':'интернатуру или ординатуру'
    const profiles=missing.names.length===1 && !missing.residencyGroups ? ' по специальности «'+missing.names[0]+'»' : ''
    return add('Укажите '+kind+profiles+' для подтверждения профиля '+label+'.','residency',missing.residencyGroups?undefined:missing.names)
  }
  if (missing.type==='retraining') {
    return add('Укажите предшествующую переподготовку для подтверждения профиля '+label+'.','retraining',missing.names)
  }
  if (missing.type==='experience') {
    const prompt='Уточните стаж для подтверждения профиля '+label+'.'
    return input?ask(prompt,input,input.start!==undefined?'start':'months'):add(prompt,'experience',missing.names)
  }
  return ask('Сверьте документы по профилю '+label+' с условиями приказа.')
}

export function qualificationEvidence(rules, facts, day) {
  const records=facts.filter(f=>f.name && (course(f) || f.type==='experience'))
  if (!records.length || !facts.some(university)) return facts
  const byName=new Map(rules.filter(r=>r.level==='vo' && !r.closed).map(r=>[r.name,r]))
  const profiles=new Set(rules.flatMap(r=>r.paths.flatMap(([first])=>first.type==='equivalent'?first.names:[])))
  const pending=new Map()
  for (const name of profiles) {
    const related=records.filter(f=>f.name===name)
    if (!related.length) continue
    const rule=byName.get(name)
    const paths=coursesFor(rule,related)
    pending.set(name,{related,rule,paths})
  }

  // A completed PP can itself have a previous qualification as a prerequisite.
  // Each pass removes proven profiles. A cycle with no independent starting
  // qualification can never supply its own evidence.
  const verified=[]
  const byDate=(a,b)=>String(evidenceDate(a)).localeCompare(String(evidenceDate(b)))
  const ordered=facts.slice().sort(byDate)
  let changed
  do {
    changed=false
    for (const [name,item] of pending) {
      const candidates=item.paths.map(path=>assessSteps(path,ordered,day))
      const proof=candidates.filter(steps=>steps.every(completed)).map(proofFor).sort(byDate)[0]
      if (!proof) {
        const count=steps=>steps.filter(s=>!completed(s)).length
        item.best=candidates.filter(steps=>steps[0].type!=='equivalent' || completed(steps[0]))
          .sort((a,b)=>count(a)-count(b))[0]
        continue
      }
      verified.push(proof)
      ordered.push(proof)
      pending.delete(name)
      changed=true
    }
  } while (changed && pending.size)

  // Keep unresolved profile hints outside the proof loop. They can explain
  // a missing prerequisite but must never fulfil it in a neighbouring row.
  const hints=[]
  for (const [name,{related,rule,best}] of pending) {
    const document=related.find(course)
    if (document) hints.push(clarification(name,document,best))
    else {
      const certified=rule?.paths.some(path=>assessSteps(path,ordered,day).every(completed))
      const canRetrain=rule?.paths.some(path=>path.at(-1).type==='retraining' && path.at(-1).names.includes(name))
      const type=certified || !canRetrain?'advanced':'retraining'
      const kind=canRetrain?'переподготовку или повышение квалификации':'повышение квалификации'
      const reason='Укажите '+kind+' по специальности «'+name+'».'
      hints.push({state:'manual',fact:related[0],reason,clarify:{type,name,field:'name'}})
    }
  }
  return [...facts,...verified,...hints.map(hint=>({type:'equivalent',name:hint.fact.name,hint}))]
}
