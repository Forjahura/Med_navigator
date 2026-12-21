import test from 'node:test'
import assert from 'node:assert/strict'
import {routesFor, forJob, optionsFor, needsHours} from '../src/routes.js'
import {catalog} from '../src/catalog.js'
import {clarificationFor} from '../src/clarification.js'
import {baseTypes, readModel, recordTypes, navigatorFacts} from '../src/journey.js'

const day='2026-12-21'
const doctor={type:'degree',name:'Лечебное дело'}
const routes=facts=>routesFor(facts,null,{day})
const ask=(facts,id,pathId)=>{
  const rule=routes(facts).find(r=>r.id===id)
  const path=pathId?rule.paths.find(p=>p.id===pathId):rule.paths[0]
  return clarificationFor(path,rule,facts)
}

test('Для лечебного дела у трёх строк разные поля. Просмотр подсказки ничего не добавляет',()=>{
  const facts=[doctor]
  const rows=catalog(routes(facts)).rows.filter(r=>r.group==='ask')
  assert.deepEqual(rows.map(r=>r.rule.name),['Бактериология','Вирусология','Лечебное дело'])
  const [b,v,d]=rows.map(r=>clarificationFor(r.path,r.rule,facts))
  assert.equal(d.field,'date')
  assert.equal(d.index,0)
  assert.match(d.text,/дату окончания специалитета/)
  assert.equal(d.draft,undefined)
  for (const [hint,name] of [[b,'Бактериология'],[v,'Вирусология']]) {
    assert.deepEqual(hint.draft,{type:'residency',name})
    assert.match(hint.text,/дату окончания ординатуры.*01\.09\.2028/)
    assert.equal(hint.index,1)
    assert.equal(hint.field,'date')
  }
  assert.deepEqual(facts,[doctor])
  const training={...b.draft,inProgress:true}
  const current=ask([doctor,training],'s1-6')
  assert.equal(current.index,1)
  assert.equal(current.draft,undefined)
  assert.match(current.text,/ожидаемую дату/)
  assert.equal(ask([doctor,{...training,date:'2028-08-31'}],'s1-6'),null)
  const dentist=ask([{type:'degree',name:'Стоматология'}],'s1-6')
  assert.equal(dentist.draft.name,'Клиническая лабораторная диагностика')
})

test('Объём программы, профиль диплома и ошибочная дата ведут к своей записи',()=>{
  for(const hours of [undefined,500]){
    const hint=ask([doctor,{type:'retraining',name:'Нутрициология',hours}],'s1-56')
    assert.equal(hint.index,1)
    assert.equal(hint.field,'hours')
    assert.match(hint.text,/576/)
  }
  const facts=[{type:'degree',name:'Клиническая психология'}]
  const rule=routes(facts).find(r=>r.name==='Нейропсихология')
  const hint=clarificationFor(rule.paths[0],rule,facts)
  assert.equal(hint.field,'name')
  assert.equal(hint.index,0)
  const time=ask([{...doctor,date:'2021-01-01'},{type:'residency',name:'Дерматовенерология',date:'2023-01-01'},
    {type:'retraining',name:'Косметология',date:'2022-01-01'}],'s1-33')
  assert.equal(time.field,'date')
  assert.equal(time.index,1)
  assert.match(time.text,/порядок дат/)
})

test('Переход из поиска учитывает должность, продолжительность и способ ввода стажа',()=>{
  const diploma={type:'college',name:'Фармация'}
  const work={type:'experience',name:'Фармацевт'}
  const prompt=(...extra)=>{
    const facts=[diploma,...extra]
    const [row]=catalog(routes(facts),{query:'СПО Директор аптечной организации'}).rows
    assert.equal(row.role,'/2')
    return clarificationFor(row.path,row.rule,facts)
  }
  const initial=prompt()
  assert.equal(initial.draft.type,'experience')
  assert.equal(initial.field,'name')
  assert.ok(initial.choices.includes(work.name))
  assert.match(initial.text,/стаж.*60 месяцев\.$/)
  assert.equal(prompt(work).field,'months')
  assert.equal(prompt({...work,months:12}).index,1)
  assert.equal(prompt({...work,start:'2024-01-01'}).field,'start')
  assert.equal(prompt({...work,months:60}),null)
})

test('Профильное ДПО и стаж запрашиваются отдельно. Кнопка ведёт к реальной записи',()=>{
  const therapy={type:'residency',name:'Терапия'}
  const course={type:'advanced',name:'Терапия'}
  const work={type:'experience',name:'Терапия',months:37}
  const hint=(...extra)=>ask([doctor,therapy,...extra],'geriatrics','I.12·3')
  const education=hint(work)
  assert.equal(education.draft.type,'advanced')
  assert.deepEqual(education.choices,['Терапия'])
  const experience=hint(course)
  assert.equal(experience.field,'months')
  assert.deepEqual(experience.draft,{type:'experience',name:'Терапия'})
  assert.match(experience.text,/стаж.*Терапия.*более 3 лет/)
  assert.equal(hint(course,{...work,name:'Кардиология'}).field,'name')
  assert.equal(hint(course,work),null)
  const regular=routes([doctor,{type:'experience',name:'Зоолог',months:120}])
  const zoology=regular.find(r=>r.name==='Медицинская зоология')
  assert.ok(zoology.related)
  assert.equal(zoology.verdict,'ask')
  const both=routes([doctor,{type:'experience',name:'Эмбриолог',months:120}])
    .find(r=>r.name==='Медицинская эмбриология')
  assert.equal(both.verdict,'plan')
  assert.ok(both.paths.some(p=>p.steps[0].type==='higher' && p.related && p.verdict==='ask'))
})

test('Старая анкета сохраняет реальные документы и должность, не выдаёт общее условие за диплом',()=>{
  const old={type:'equivalent',name:'Терапия'}
  const work={type:'experience',name:'Терапия',months:48}
  const restore=facts=>readModel(JSON.stringify({mode:'target',goal:'pharmacy-spo',role:'/2',facts}))
  const missing=restore([old,work])
  assert.ok(missing.migrated)
  assert.deepEqual(missing.facts,[{type:'degree',name:''},work])
  assert.deepEqual(navigatorFacts(missing.facts),[])
  const kept=restore([{type:'higher',name:optionsFor('higher')[0]},work,doctor,old])
  assert.equal(kept.role,'/2')
  assert.deepEqual(kept.facts,[doctor,work])
  assert.deepEqual(readModel(JSON.stringify(kept)),kept)
})

test('Подсказки всех должностей в подборе ведут к доступным полям анкеты',()=>{
  const samples=baseTypes.flatMap(type=>optionsFor(type).map(name=>[{type,name}]))
  samples.push([doctor,{type:'retraining',name:'Хирургия'}],[doctor,{type:'experience',name:'Терапия'}])
  for(const facts of samples) for(const rule of routes(facts).filter(r=>r.related)){
    for (const job of rule.jobs) {
      const path=forJob(rule,job).paths[0]
      if(path.verdict!=='ask') continue
      const {text,field,index,draft}=clarificationFor(path,rule,facts)
      assert.doesNotMatch(text,/undefined|NaN|\.\./,path.id)
      if(field==='goal') continue
      const record=draft ?? facts[index]
      assert.ok(recordTypes.includes(record.type),path.id)
      assert.ok(!record.name || optionsFor(record.type).includes(record.name),path.id)
      if(field==='hours') assert.ok(needsHours(record),path.id)
      if(field==='date') assert.ok(record.name && record.type!=='experience',path.id)
      if(field==='start' || field==='months') assert.equal(record.type,'experience',path.id)
    }
  }
})
