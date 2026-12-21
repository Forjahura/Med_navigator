import test from 'node:test'
import assert from 'node:assert/strict'
import {routesFor} from '../src/routes.js'

const day='2026-12-21'
const degree={type:'degree',name:'Лечебное дело',date:'2010-06-30'}
const residency=(name,date='2012-06-30')=>({type:'residency',name,date})
const pp=(name,date='2015-06-30')=>({type:'retraining',name,date})
const advanced=name=>({type:'advanced',name,date:'2017-06-30'})
const work=(name,months=37)=>({type:'experience',name,months})
const row=(facts,goal='Гериатрия')=>routesFor(facts,null,{day}).find(rule=>rule.name===goal && rule.level==='vo')
  .paths.find(path=>path.steps[0].type==='equivalent')
const therapy=pp('Терапия')
const emergency=residency('Скорая медицинская помощь')
const experience=work('Терапия')

test('I.12·3 засчитывает подтверждённую переподготовку по терапии и стаж по тому же профилю',()=>{
  const base=[degree,emergency,therapy]
  for (const facts of [base,base.toReversed()]) {
    const plan=row([...facts,experience])
    assert.equal(plan.code,'retrain')
    assert.equal(plan.steps[0].fact.sourceFact,therapy)
    assert.equal(row([...facts,work('Терапия',36)]).code,'short')
    assert.equal(row([...facts,work('Кардиология')]).steps[1].state,'mismatch')
    assert.equal(row([...facts,experience,pp('Гериатрия','2022-06-30')]).verdict,'done')
    assert.equal(row([...facts,experience,pp('Гериатрия','2013-06-30')]).verdict,'ask')
  }
})

test('Одного диплома, стажа, незавершённого или неподтверждённого ДПО недостаточно',()=>{
  for (const facts of [[degree],[experience],[degree,experience],[degree,therapy,experience],
    [{...degree,type:'college'},emergency,therapy,experience],[{...degree,name:'Стоматология'},emergency,therapy,experience],
    [{...degree,inProgress:true},emergency,therapy,experience],[degree,emergency,{...therapy,inProgress:true},experience],
    [degree,emergency,pp('Терапия','2027-01-01'),experience],[degree,emergency,pp('Терапия','2024-02-30'),experience],
    [degree,emergency,pp('Терапия','2011-01-01'),{...therapy,date:undefined},experience]]) {
    const path=row(facts)
    assert.equal(path.verdict,'ask')
    assert.notEqual(path.steps[0].state,'done')
  }
  assert.equal(row([degree]).steps[0].fact,undefined)
  assert.equal(row([experience]).steps[0].fact,undefined)
  assert.equal(row([degree,therapy,experience]).steps[0].clarify.type,'residency')
  assert.equal(row([degree,residency('Терапия'),experience]).steps[0].clarify.type,'advanced')
})

test('Предыдущая квалификация и стаж по датам проверяются к дате целевой переподготовки',()=>{
  const base=[degree,emergency,{...therapy,date:undefined}]
  assert.equal(row([...base,experience,pp('Гериатрия','2011-01-01')]).verdict,'ask')
  const period={type:'experience',name:'Терапия',start:'2016-01-01'}
  const early=pp('Гериатрия','2018-06-01')
  const late=pp('Гериатрия','2021-01-01')
  const missing=row([...base,period,early])
  assert.equal(missing.verdict,'ask')
  assert.match(missing.reason,/стаж.*01\.06\.2018/)
  const done=row([...base,period,early,late])
  assert.equal(done.verdict,'done')
  assert.equal(done.steps.at(-1).fact,late)
})

test('Повышение квалификации засчитывается только после профильного обучения',()=>{
  const name='Нейрохирургия'
  const course=advanced(name)
  const check=records=>row([degree,...records,work(name)],'Радиология')
  assert.equal(check([residency(name),course]).code,'retrain')
  assert.equal(check([residency(name)]).verdict,'ask')
  assert.equal(check([residency('Терапия'),course]).verdict,'ask')
  assert.equal(check([residency(name,'2019-01-01'),course]).verdict,'ask')
  assert.equal(check([residency(name),advanced('Терапия')]).verdict,'ask')
})

test('Минимальный объём профильной ПП сохраняется при автоматической проверке основания',()=>{
  const name='Хирургия'
  const check=hours=>row([degree,{...pp(name),hours},work(name)],'Авиационная и космическая медицина')
  for (const hours of [undefined,1295]) {
    const path=check(hours)
    assert.equal(path.verdict,'ask')
    assert.equal(path.steps[0].clarify.field,'hours')
    assert.equal(path.steps[0].clarify.fact.name,name)
  }
  assert.equal(check(1296).code,'retrain')
})

test('Последовательные ПП требуют независимого исходного профиля, цикл сам себя не подтверждает',()=>{
  const cardio=pp('Кардиология','2020-06-30')
  const facts=[degree,therapy,experience,cardio,work('Кардиология')]
  const check=records=>row(records,'Детская кардиология')
  for (const order of [facts,facts.toReversed()]) {
    assert.equal(check(order).verdict,'ask')
    assert.equal(check([...order,emergency]).code,'retrain')
    assert.equal(check([...order,pp('Гериатрия'),work('Гериатрия')]).verdict,'ask')
  }
})

test('Профиль без собственной позиции в действующем приказе требует сверки документов',()=>{
  const name='Лабораторная микология'
  const path=row([degree,residency(name),advanced(name),work(name)],'Бактериология')
  assert.equal(path.verdict,'ask')
  assert.match(path.steps[0].reason,/Лабораторная микология/)
})
