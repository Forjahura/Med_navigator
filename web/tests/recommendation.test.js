import test from 'node:test'
import assert from 'node:assert/strict'
import {routesFor,forJob} from '../src/routes.js'
import {routeView,navigatorFacts,nextStep} from '../src/journey.js'
import {catalog} from '../src/catalog.js'

const day='2026-12-21'
const degree={type:'degree',name:'Лечебное дело',date:'2022-10-22'}
const doctor=[degree,{type:'residency',name:'Вирусология'}]
const targets=facts=>routesFor(facts,null,{day})

test('Без анкеты навигатор открывает каталог, незаконченная анкета не даёт персональных советов',()=>{
  for(const records of [[{type:'degree',name:''}],[degree,{type:'residency',name:''}],[{...degree,date:'2035-01-01'}]]) {
    assert.deepEqual(navigatorFacts(records),[])
  }
  assert.deepEqual(navigatorFacts(doctor),doctor)
  const routes=targets([])
  const {groups,rows}=catalog(routes)
  assert.deepEqual(groups,[])
  assert.equal(rows.length,routes.length)
  assert.ok(rows.every(({path})=>path.verdict==='catalog'))
  assert.equal(catalog(routes,{query:'Гериатрия'}).rows[0].rule.name,'Гериатрия')
})

test('Для каждой должности в свёрнутом виде остаётся только первое применимое основание',()=>{
  for(const facts of [[],doctor,[{type:'college',name:'Лабораторная диагностика'}]]) {
    for(const rule of targets(facts)) for(const job of ['',...rule.jobs]) {
      const {paths}=forJob(rule,job)
      const selected=paths.at(-1)
      const closed=routeView(paths,false,selected.id)
      assert.equal(closed.path,paths[0])
      assert.equal(closed.alternatives.length,0)
      const open=routeView(paths,true,selected.id)
      assert.equal(open.path,selected)
      assert.deepEqual([open.best,...open.alternatives],paths)
      if(paths[0].verdict!=='plan') assert.equal(closed.title,'')
    }
  }
})

test('Гериатрия после вирусологии открывается с прямой ординатурой, альтернативы и стаж раскрываются отдельно',()=>{
  const {paths}=targets(doctor).find(r=>r.name==='Гериатрия')
  const collapsed=routeView(paths)
  assert.equal(collapsed.best.id,'I.12·1')
  assert.equal(collapsed.best.months,24)
  assert.equal(collapsed.title,'Оптимальный маршрут')
  const expanded=routeView(paths,true,'I.12·2')
  assert.equal(expanded.path.months.toFixed(1),'27.7')
  assert.deepEqual(expanded.alternatives.map(p=>p.id),['I.12·2','I.12·3'])
  assert.match(nextStep(expanded.alternatives[1]),/высшее образование и ДПО.+стаж более 3 лет/)
  assert.equal(routeView(paths,false,expanded.path.id).path.id,'I.12·1')
  const withTherapy=targets([...doctor,{type:'residency',name:'Терапия'}]).find(r=>r.name==='Гериатрия')
  assert.equal(routeView(withTherapy.paths).best.id,'I.12·2')
})

test('При смене нагрузки план с неопределённым сроком не мешает сравнению двух известных сроков',()=>{
  const rule=targets([degree]).find(r=>r.id==='s1-5')
  assert.equal(routeView(rule.paths).best.code,'retrain')
  const {paths}=forJob(rule,'',10)
  assert.ok(paths.some(p=>p.verdict==='plan' && p.months===null))
  assert.equal(routeView(paths).best.months,24)
  assert.equal(routeView(paths).best.id,'I.5·2')
  assert.equal(routeView(paths).title,'Основной маршрут')
})
