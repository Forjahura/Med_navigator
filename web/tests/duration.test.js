import test from 'node:test'
import assert from 'node:assert/strict'
import courses from '../src/retraining.json' with {type:'json'}
import education from '../src/education.json' with {type:'json'}
import entries from '../src/rules.json' with {type:'json'}
import {isDate, routesFor} from '../src/routes.js'
import {remainingPeriod, estimate, formatMonths, monthlyLoad, hasClassroomRule, period, studyOptions, totalMonths} from '../src/duration.js'

const byId=Object.fromEntries(entries.map(r=>[r.id,r]))
function course(id,index) {
  const rule=byId[id]
  const step=rule.paths[index].at(-1)
  return period(rule,step,step.names[0])
}

test('У программ есть документ, уровень образования и проверяемая длительность',()=>{
  assert.equal(new Set(courses.map(c=>c.order)).size,142)
  assert.equal(courses.length,145)
  assert.equal(new Set(education.map(c=>c.type+c.name)).size,136)
  for(const c of [...education,...courses]) {
    assert.ok(c.reference && c.order && c.url.startsWith('https://'))
    if(c.hours) {
      assert.ok(isDate(c.from))
      assert.ok(Number.isInteger(c.hours) && c.hours>=250 && ['vo','spo'].includes(c.level))
      assert.ok(c.officialUrl.startsWith('https://publication.pravo.gov.ru/'))
    } else assert.ok(c.years>0 || c.months11>0)
  }
})

test('Учебные месяцы рассчитываются без округления промежуточных недель',()=>{
  assert.equal(monthlyLoad(36),156)
  assert.equal(monthlyLoad(24),104)
  assert.equal(formatMonths(estimate(504,36)),'3,2 мес.')
  assert.equal(formatMonths(estimate(504,24)),'4,8 мес.')
  assert.equal(formatMonths(estimate(576,36)),'3,7 мес.')
  assert.equal(formatMonths(estimate(1296,36)),'8,3 мес.')
  assert.equal(formatMonths(estimate(762,36)),'4,9 мес.')
  for(const load of [0,NaN,-8,169,1.5]) assert.equal(estimate(504,load),null)
  assert.equal(estimate(0,36),null)
  assert.ok(hasClassroomRule('2026-12-15') && !hasClassroomRule('2031-09-01'))
})

test('Приказы и приложения для ВО и СПО сопоставлены с нужным путём',()=>{
  assert.equal(course('dietetics',1).sources[0].order,'62н')
  assert.equal(course('s2-8',0).sources[0].order,'232н')
  assert.equal(course('dietetics',1).hours,504)
  assert.equal(course('s1-5',0).hours,1296)
  assert.equal(course('s1-5',2).hours,576)
  assert.equal(course('s1-100',0).hours,1296)
  assert.equal(course('s1-100',2).hours,576)
  assert.equal(course('s1-68',3).sources.length,2)
  assert.ok(course('s1-56',2).minimum)
  assert.equal(course('s1-56',2).hours,576)
  assert.equal(course('s2-19',0).hours,1296)
  assert.equal(course('s2-14',0),null)
})

test('Сроки ординатуры и СПО берутся из отдельных стандартов, общей константы нет',()=>{
  const years=name=>period({}, {type:'residency',names:[name]},name)?.years
  assert.equal(years('Гастроэнтерология'),2)
  assert.equal(years('Нейрохирургия'),3)
  assert.equal(years('Пластическая хирургия'),5)
  assert.equal(years('Детская онкология-гематология'),undefined)
  const spo=period({}, {type:'college',names:['Лечебное дело']},'Лечебное дело')
  assert.equal(formatMonths(spo.months9),'46 мес.')
  assert.equal(formatMonths(spo.months11),'34 мес.')
  const vars=byId.cardiology.paths[0].map(s=>studyOptions(byId.cardiology,s))
  assert.equal(totalMonths(vars.map(row=>row.options[row.initial].info)),'96 мес.')
  assert.equal(totalMonths([null,{years:2}]),null)
  assert.equal(totalMonths([{hours:504},{years:2}],36),'≈ 27,2 мес.')
  assert.equal(totalMonths([{hours:504},{years:2}],0),null)
  assert.equal(totalMonths([{months11:22,months9:34},{hours:504}],36),null)
})

test('После гастроэнтерологии новый профиль ординатуры считается полностью, переподготовка проверяется отдельно',()=>{
  const facts=[{type:'degree',name:'Лечебное дело'}, {type:'residency',name:'Гастроэнтерология'}]
  const routes=routesFor(facts)
  const cardiology=routes.find(r=>r.id==='cardiology')
  const diet=routes.find(r=>r.id==='dietetics')
  assert.equal(cardiology.code,'study')
  assert.equal(remainingPeriod(cardiology,cardiology.paths[0],36),'24 мес.')
  assert.equal(remainingPeriod(cardiology,cardiology.paths[1],36),'')
  assert.equal(remainingPeriod(diet,diet.paths[0],36),'≈ 3,2 мес.')
  assert.equal(remainingPeriod(diet,diet.paths[0],24),'≈ 4,8 мес.')
  assert.equal(remainingPeriod(diet,diet.paths[1],24),'24 мес.')
  const completed=routesFor([...facts,{type:'residency',name:'Кардиология'}]).find(r=>r.id==='cardiology')
  assert.equal(completed.code,'ready')
  assert.equal(remainingPeriod(completed,completed.paths[0],36),'')
})
