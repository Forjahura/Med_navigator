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

test('Для каждой должности сразу видны все варианты, выбор для просмотра сохраняет лучший путь',()=>{
  for(const facts of [[],doctor,[{type:'college',name:'Лабораторная диагностика'}]]) {
    for(const rule of targets(facts)) for(const job of ['',...rule.jobs]) {
      const {paths}=forJob(rule,job)
      const expected=paths.slice()
      const initial=routeView(paths)
      assert.equal(initial.best,expected[0])
      assert.equal(initial.path,initial.best)
      assert.deepEqual(initial.options,expected)
      if(initial.best.verdict==='done') assert.equal(initial.title,'Требования выполнены')
      else if(initial.best.verdict==='plan') assert.match(initial.title,/^(Оптимальный|Основной) маршрут$/)
      else assert.equal(initial.title,'')
      for(const selected of expected) {
        const view=routeView(paths,selected.id)
        assert.equal(view.path,selected)
        assert.equal(view.best,initial.best)
        assert.equal(view.title,initial.title)
        assert.deepEqual(view.options,expected)
      }
    }
  }
})

test('Гериатрия после вирусологии показывает три пути и выделяет прямую ординатуру',()=>{
  const {paths}=targets(doctor).find(r=>r.name==='Гериатрия')
  const {best,title,options}=routeView(paths)
  assert.deepEqual(options.map(p=>p.id),['I.12·1','I.12·2','I.12·3'])
  assert.equal(best.id,'I.12·1')
  assert.equal(best.months,24)
  assert.equal(title,'Оптимальный маршрут')
  const other=routeView(paths,'I.12·2')
  assert.equal(other.path.months.toFixed(1),'27.7')
  assert.equal(other.best,best)
  assert.match(nextStep(options[2]),/высшее образование и ДПО.+стаж более 3 лет/)
  const withTherapy=targets([...doctor,{type:'residency',name:'Терапия'}]).find(r=>r.name==='Гериатрия')
  assert.equal(routeView(withTherapy.paths).best.id,'I.12·2')
})

test('При смене должности устаревший выбор заменяется лучшим из оставшихся путей',()=>{
  const surgery=targets([degree]).find(r=>r.id==='s1-113')
  const previous=routeView(surgery.paths).path
  const head=surgery.jobs.find(job=>job.startsWith('Заведующий'))
  const {paths}=forJob(surgery,head)
  assert.ok(!paths.some(p=>p.id===previous.id))
  const view=routeView(paths,previous.id)
  assert.equal(view.path,paths[0])
  assert.equal(view.best,paths[0])
  assert.deepEqual(view.options,paths)
})

test('При смене нагрузки план с неопределённым сроком не мешает сравнению двух известных сроков',()=>{
  const rule=targets([degree]).find(r=>r.id==='s1-5')
  const previous=routeView(rule.paths).best
  assert.equal(previous.code,'retrain')
  const {paths}=forJob(rule,'',10)
  assert.ok(paths.some(p=>p.verdict==='plan' && p.months===null))
  const view=routeView(paths,previous.id)
  assert.equal(view.best.months,24)
  assert.equal(view.best.id,'I.5·2')
  assert.equal(view.title,'Основной маршрут')
  assert.equal(view.path.id,previous.id)
  assert.ok(view.path.months>view.best.months)
  assert.equal(routeView(paths).path,view.best)
})
