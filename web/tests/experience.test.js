import assert from 'node:assert/strict'
import test from 'node:test'
import rules from '../src/rules.json' with {type:'json'}
import {routesFor, needsHours} from '../src/routes.js'
import {blank, readModel, validate} from '../src/journey.js'
import {
  additionalExperienceNames, assessExperience, experienceIssues, experienceLabel, isExperienceRecord,
} from '../src/experience.js'

const day = '2026-12-21'
const period = (start,date,name='Терапия') => ({type:'experience',name,start,date})
const entry = (id,path) => rules.find(r=>r.id===id).paths[path]
const diet = entry('dietetics',2).find(s=>s.type==='experience')
const sixMonths = entry('s1-103',2).find(s=>s.type==='experience')
const dietWork = (...records) => assessExperience(diet,records,day)

test('Для стажа более трёх лет важен один день, для полугода достаточно даты границы',()=>{
  assert.equal(dietWork(period('2023-01-01','2026-01-01')).state,'short')
  assert.equal(dietWork(period('2023-01-01','2026-01-02')).state,'done')
  assert.equal(dietWork(period('2023-12-21','')).state,'short')
  assert.equal(dietWork(period('2023-12-20','')).state,'done')
  assert.equal(dietWork(period('2023-12-21','2027-01-01')).state,'short')
  const pharmacy = date => assessExperience(sixMonths,[period('2023-08-31',date,sixMonths.names[0])],day)
  assert.equal(pharmacy('2024-02-28').state,'short')
  assert.equal(pharmacy('2024-02-29').state,'done')
})

test('Пересечения и дубли не увеличивают стаж, периоды разных профилей не смешиваются',()=>{
  const first=period('2022-01-01','2024-01-01')
  const overlap=period('2023-01-01','2025-01-01')
  const tail=period('2025-01-01','2025-01-02')
  assert.equal(dietWork(first,first,overlap).state,'short')
  assert.equal(dietWork(tail,first,overlap).state,'done')
  assert.equal(dietWork(first,overlap,{...tail,name:'Гастроэнтерология'}).state,'short')
  assert.equal(dietWork(first,tail).state,'unknown')
  assert.equal(dietWork(first,{type:'experience',name:'Терапия',months:24}).state,'unknown')
  assert.equal(dietWork(first,{type:'experience',name:'Терапия',months:37}).state,'done')
})

test('Перерыв от пяти лет нельзя скрыть десятью годами работы на должности',()=>{
  const condition=entry('s1-106',2).find(s=>s.type==='review')
  const first=period('2001-01-01','2011-01-01','Провизор-технолог')
  const second=start=>period(start,'2023-01-01','Провизор-технолог')
  assert.ok(additionalExperienceNames.includes(first.name))
  for (const records of [[first], [first,second('2020-01-01')], [second('2016-01-01'),first]]) {
    const step=assessExperience(condition,records,day)
    assert.equal(step.state,'manual')
    assert.match(step.reason,/перерыв не менее пяти лет/)
  }
  const before=assessExperience(condition,[first,second('2015-12-31')],day)
  assert.equal(before.state,'manual')
  assert.doesNotMatch(before.reason,/перерыв не менее пяти лет/)
  assert.equal(assessExperience(condition,[{...first,name:'Провизор-аналитик'}],day).reason,undefined)
})

test('Недостоверные даты не подтверждают стаж и указывают на конкретное поле анкеты',()=>{
  const ongoing = period('2023-01-01','')
  assert.ok(isExperienceRecord(ongoing))
  assert.match(experienceLabel(ongoing),/01.01.2023/)
  assert.deepEqual(experienceIssues(ongoing,2,day),{})
  for(const start of ['', '2023-02-29', '2027-01-01']) {
    const record=period(start,'')
    assert.ok(experienceIssues(record,2,day).start2)
    assert.equal(dietWork(record).state,'unknown')
  }
  for(const end of ['2022-01-02','2023-02-29','2027-01-01']) {
    assert.ok(experienceIssues(period('2023-01-01',end),2,day).date2)
  }
  assert.equal(isExperienceRecord({...ongoing,months:120}),false)
  assert.equal(isExperienceRecord({...ongoing,start:123}),false)
  assert.equal(isExperienceRecord({...ongoing,date:[]}),false)
})

test('В анкете провизора с длительным перерывом сохраняется причина ручной сверки I.106·3',()=>{
  const model={...blank(),facts:[
    {type:'degree',name:'Фармация',date:'2000-06-30'},
    period('2001-01-01','2011-01-01','Провизор-технолог'),
    period('2020-01-01','2023-01-01','Провизор-технолог'),
    {type:'retraining',name:'Фармацевтическая технология',date:'2024-01-01'},
  ]}
  assert.deepEqual(validate(model),{})
  const restored=readModel(JSON.stringify(model))
  assert.deepEqual(restored,model)
  const result=routesFor(restored.facts,null,{day}).find(r=>r.id==='s1-106')
  const path=result.paths.find(p=>p.id==='I.106·3')
  assert.equal(path.verdict,'ask')
  assert.match(path.steps[1].reason,/перерыв/)
})

test('Даты дополнительных программ и часы незаконченной ПП проходят проверку при заполнении',()=>{
  const pp={type:'retraining',name:'Хирургия',inProgress:true,hours:100,date:'2099-01-01'}
  const model={...blank(),facts:[{type:'degree',name:'Лечебное дело'},pp]}
  assert.ok(needsHours(pp))
  assert.deepEqual(validate(model),{})
  assert.deepEqual(readModel(JSON.stringify(model)),model)
  const invalid={...model,facts:[model.facts[0],{...pp,date:'2020-01-01',hours:-1}]}
  assert.ok(validate(invalid).date1)
  assert.ok(validate(invalid).hours1)
})
