import test from 'node:test'
import assert from 'node:assert/strict'
import {forJob, needsHours, routesFor} from '../src/routes.js'
import {createPlanner} from '../src/planner.js'
import {remainingPeriod, studyOptions} from '../src/duration.js'

const day='2026-12-21'
const degree={type:'degree',name:'Лечебное дело',date:'2020-06-30'}
const residency=(name,date,extra={})=>({type:'residency',name,date,...extra})
const pp=(name,date,extra={})=>({type:'retraining',name,date,...extra})
const results=(facts, options={})=>routesFor(facts,null,{day,...options})
const goal=(id,facts,options)=>results(facts,options).find(r=>r.id===id)
const row=(id,facts,options)=>results(facts,options).flatMap(r=>r.paths).find(p=>p.id===id)

test('Пустая анкета сохраняет строки в порядке источника. Неподходящий диплом не превращается в план',()=>{
  for(const rule of results([])) {
    assert.equal(rule.related,false)
    assert.ok(rule.paths.every((p,i)=>p.verdict==='catalog' && p.id.endsWith('·'+(i+1))))
  }
  assert.equal(row('I.33·1',[{type:'degree',name:'Стоматология'}]).verdict,'blocked')
  assert.equal(row('I.33·1',[residency('Дерматовенерология')]).verdict,'ask')
})

test('I.33. Зачёт ординатуры, её завершение и поиск промежуточного шага дают разные результаты',()=>{
  const name='Дерматовенерология'
  const path=row('I.33·1',[degree])
  assert.equal(path.verdict,'plan')
  assert.equal(path.code,'study')
  assert.equal(path.steps[1].source.name,name)
  assert.ok(path.months>24)
  assert.equal(row('I.33·1',[degree,residency(name,'2027-06-30',{inProgress:true})]).code,'pending')
  assert.equal(row('I.33·1',[degree,residency(name,'2024-06-30')]).code,'retrain')
  assert.equal(row('I.33·1',[degree,pp(name,'2024-06-30')]).code,'study')
  const early=pp('Косметология','2023-06-30')
  for (const training of [[],[residency(name,'2027-06-30',{inProgress:true})],[residency(name,'2024-06-30')]]) {
    const check=row('I.33·1',[degree,...training,early,pp('Косметология')])
    assert.equal(check.verdict,'ask')
    assert.equal(check.steps.at(-1).state,'manual')
  }
  const earlier=residency(name,'2022-06-30')
  const valid=row('I.33·1',[degree,residency(name,'2024-06-30'),earlier,early])
  assert.equal(valid.verdict,'done')
  assert.equal(valid.steps[1].fact,earlier)
})

test('I.21. Два отдельных требования ординатуры не навязывают порядок получения',()=>{
  const completed=[residency('Детская онкология','2022-01-01'),residency('Гематология','2025-01-01')]
  assert.equal(row('I.21·3',[degree,...completed]).verdict,'done')
  assert.equal(row('I.21·3',[{...degree,date:'2023-01-01'},...completed]).verdict,'ask')
})

test('I.27. Профиль ВО с ДПО должен подходить одновременно и к стажу, и к дате ПП',()=>{
  const therapy={type:'equivalent',name:'Терапия',date:'2022-06-30'}
  const geriatrics={type:'equivalent',name:'Гериатрия',date:'2025-06-30'}
  const work=({name})=>({type:'experience',name,months:40})
  const facts=[therapy,geriatrics,work(geriatrics),pp('Кардиология','2024-12-31')]
  assert.equal(row('I.27·3',facts).verdict,'ask')
  for (const order of [facts,facts.toReversed()]) {
    const valid=row('I.27·3',[...order,work(therapy)])
    assert.equal(valid.verdict,'done')
    assert.equal(valid.steps[0].fact,therapy)
  }
})

test('I.46. Прямая ординатура надёжнее двух ПП без основания и без запаса до окончания действия позиции',()=>{
  const microbiology=goal('s1-46',[degree])
  assert.equal(microbiology.paths[0].id,'I.46·1')
  const alternative=microbiology.paths.find(p=>p.id==='I.46·3')
  assert.equal(alternative.verdict,'blocked')
  assert.ok(alternative.timing.limited)
  assert.match(alternative.reason,/01.09.2028/)
  assert.deepEqual(alternative.steps.map(s=>s.type),['degree','training','retraining','retraining'])
  assert.ok(!studyOptions(microbiology,alternative.steps[2]).options.some(o=>o.name==='Паразитология'))
  const prep=pp('Бактериология','2022-01-01')
  const cert=pp('Медицинская микробиология','2024-01-01')
  const later=pp('Вирусология','2025-01-01')
  for(const records of [[prep,cert],[later,prep,cert],[cert,prep,later],[later,prep,cert,pp('Медицинская микробиология')]]) {
    const path=row('I.46·3',[degree,...records])
    assert.equal(path.verdict,'done')
    assert.equal(path.steps[1].fact,prep)
    assert.equal(path.steps[2].fact,cert)
  }
  assert.equal(row('I.46·3',[degree,later,cert]).verdict,'ask')
})

test('I.113. Для программы в процессе тоже нужен достаточный объём',()=>{
  const course=pp('Хирургия','2027-01-01',{inProgress:true,hours:100})
  assert.ok(needsHours(course))
  const short=row('I.113·1',[degree,course])
  assert.equal(short.steps[1].state,'insufficient')
  assert.equal(short.verdict,'ask')
  assert.equal(row('I.113·1',[degree,{...course,hours:1296}]).code,'pending')
  assert.equal(row('I.113·1',[degree,{...course,hours:undefined}]).verdict,'ask')
})

test('Даты в пути ограничивают план. Документ, выданный раньше предела, по-прежнему можно зачесть',()=>{
  const training=date=>residency('Бактериология',date,{inProgress:true})
  assert.equal(row('I.6·1',[degree,training('2028-08-31')]).verdict,'plan')
  assert.equal(row('I.6·1',[degree,training('2028-09-01')]).verdict,'blocked')
  assert.equal(row('I.6·1',[degree]).verdict,'blocked')
  assert.equal(row('I.6·1',[degree,training(undefined)]).verdict,'ask')
  assert.equal(row('I.6·1',[degree],{day:'2028-09-01'}),undefined)
  const before={type:'college',name:'Лабораторная диагностика'}
  assert.equal(row('II.6·1',[before]).verdict,'ask')
  assert.equal(row('II.6·1',[before,pp('Гистология','2026-08-31')]).verdict,'done')
  assert.equal(row('II.6·1',[before,pp('Гистология','2026-09-01')]).verdict,'blocked')
})

test('Порядок меняется при смене нагрузки и должности, неподтверждённый срок не равен нулю',()=>{
  const surgery=goal('s1-113',[degree])
  assert.equal(surgery.paths[0].code,'retrain')
  assert.equal(forJob(surgery,'',10).paths[0].code,'study')
  const head=surgery.jobs.find(j=>j.startsWith('Заведующий'))
  const filtered=forJob(surgery,head)
  assert.equal(filtered.paths.length,1)
  assert.equal(forJob(filtered,'',36).paths[0].code,'retrain')
  const course=goal('s1-56',[degree])
  assert.equal(course.paths[0].months,null)
  assert.equal(row('I.56·3',[degree],{day:'2032-08-01'}).verdict,'blocked')
  const bacteriology=goal('s1-6',[degree])
  assert.equal(remainingPeriod(bacteriology,bacteriology.paths[0],36),'')
})

test('Циклическая ссылка на недостающий документ не порождает план из самого себя',()=>{
  const retraining=name=>({type:'retraining',names:[name]})
  const make=(id,prior)=>({id,name:id,level:'vo',paths:[[
    {type:'degree',names:[degree.name]},retraining(prior),retraining(id),
  ]]})
  const a=make('А','Б'), b=make('Б','А')
  const expand=createPlanner([a,b],[degree],day)
  assert.equal(expand(a,a.paths[0])[1].state,'manual')
  assert.equal(expand(b,b.paths[0])[1].state,'manual')
})
