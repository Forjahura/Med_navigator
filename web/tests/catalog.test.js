import test from 'node:test'
import assert from 'node:assert/strict'
import entries from '../src/rules.json' with {type:'json'}
import {activeRules, isDate, routesFor, types} from '../src/routes.js'
import {branches, hasDate, screenFor, validate} from '../src/journey.js'

const forDay = day => activeRules(entries,day)
const get = (id,facts) => routesFor(facts).find(r=>r.id===id)
const degree = {type:'degree',name:'Лечебное дело'}

test('Номенклатура № 435н и ссылки на позиции № 436н полны в обоих разделах', ()=>{
  assert.equal(new Set(entries.map(r=>r.id)).size,155)
  assert.equal(entries.flatMap(r=>r.paths).length,413)
  for (const [level,size,sec] of [['vo',118,'I'],['spo',37,'II']]) {
    const list=entries.filter(r=>r.level===level)
    assert.deepEqual(list.map(r=>r.pos),Array.from({length:size},(_,i)=>i+1))
    assert.equal(new Set(list.map(r=>r.name)).size,size)
    for (const r of list) {
      assert.ok(isDate(r.from) && isDate(r.until) && r.from<r.until)
      assert.equal(r.order,'436н')
      const page=Number(new URL(r.url).hash.split('=')[1])
      assert.ok(page>=(level==='vo'?3:159) && page<=(level==='vo'?158:177))
      assert.equal(r.reference,'Раздел '+sec+', позиция '+r.pos+' · стр. '+page+' PDF')
      assert.ok(r.jobs.includes(r.job))
      if (r.pathJobs) {
        assert.equal(r.pathJobs.length,r.paths.length)
        assert.deepEqual(new Set(r.pathJobs.flat()),new Set(r.jobs))
      }
      for (const s of r.paths.flat()) {
        assert.ok(types[s.type],r.id)
        if (s.before || s.after) assert.ok(isDate(s.before ?? s.after))
      }
    }
  }
})

test('Пять переходных позиций меняют состав каталога строго в день перехода', ()=>{
  for(const [day,count] of Object.entries({
    '2026-08-31':0,'2026-09-01':154,'2026-12-15':154,'2027-02-28':154,'2027-03-01':153,
    '2027-08-31':153,'2027-09-01':154,'2028-08-31':154,'2028-09-01':151,'2032-09-01':0,
  })) assert.equal(forDay(day).length,count,day)
  assert.ok(!forDay('2026-12-15').some(r=>r.pos===65))
  assert.equal(forDay('2026-12-15').find(r=>r.pos===83).closed,true)
  assert.ok(!branches(routesFor([degree])).flatMap(g=>g.rules).some(r=>r.closed))
})

test('В специальности по СПО дата определяет должности и применимое название программы',()=>{
  const medic={type:'college',name:'Лечебное дело'}
  assert.ok(hasDate(medic))
  const track=date=>get('s2-12',[{...medic,date}])
  assert.equal(track('2026-09-01').code,'other')
  assert.ok(!track('2026-08-31').paths[0].jobs.some(j=>j==='Фельдшер скорой медицинской помощи'))
  assert.ok(track('2026-09-02').paths[0].jobs.some(j=>j==='Фельдшер скорой медицинской помощи'))
  const lab={type:'college',name:'Лабораторная диагностика'}
  const course={type:'retraining',name:'Гистология'}
  assert.equal(get('s2-6',[lab,course]).code,'check')
  assert.equal(get('s2-6',[lab,{...course,date:'2026-08-01'}]).code,'ready')
  assert.notEqual(get('s2-6',[lab,{...course,date:'2026-10-01'}]).code,'ready')
})

test('Стаж для руководителя аптеки и стаж для управления фармацией проверяются отдельно',()=>{
  const college={type:'college',name:'Фармация'}
  const experience={type:'experience',name:'Фармацевт'}
  const role=screenFor('#/goal/pharmacy-spo/2').job
  const boss=months=>get('pharmacy-spo',[college,{...experience,months}]).paths.find(p=>p.jobs.includes(role))
  assert.ok(role.startsWith('Директор'))
  assert.equal(boss(59).code,'short')
  assert.equal(boss(60).code,'ready')
  const manager=months=>get('s1-103',[{type:'degree',name:'Фармация'},
    {type:'experience',name:'Специалист с высшим фармацевтическим образованием',months},
    {type:'retraining',name:'Управление и экономика фармации'}])
  assert.equal(manager(6).code,'ready')
  assert.notEqual(manager(5).code,'ready')
})

test('Радиология для медицинского биофизика проверена по скану на стр. 103',()=>{
  const facts=[{type:'degree',name:'Медицинская биофизика'},{type:'residency',name:'Рентгенология'}]
  assert.equal(get('s1-76',facts).code,'retrain')
  assert.equal(get('s1-76',[...facts,{type:'retraining',name:'Радиология'}]).code,'ready')
})

test('Нутрициология требует разного объёма на разных путях, неизвестное число часов требует проверки',()=>{
  const course={type:'retraining',name:'Нутрициология'}
  const nurse={type:'bachelor',name:'Сестринское дело'}
  const check=(first,hours)=>get(first.type==='college'?'s2-19':'s1-56',[first,{...course,hours}])
  assert.equal(check(degree).code,'check')
  assert.equal(check(degree,575).paths[0].steps[1].state,'insufficient')
  assert.equal(check(degree,576).code,'ready')
  assert.equal(check(nurse,576).code,'check')
  assert.equal(check(nurse,1296).code,'ready')
  assert.equal(check({...nurse,type:'college'},1295).code,'check')
  assert.equal(check({...nurse,type:'college'},1296).code,'ready')
  assert.ok(validate({mode:'education',facts:[nurse,{...course,hours:-1}]}).hours1)
})

test('Исключения с обязательной сверкой никогда не дают автоматического подтверждения',()=>{
  const paths=routesFor([degree]).flatMap(r=>r.paths).filter(p=>p.steps.some(s=>s.type==='review'))
  assert.ok(paths.length>20)
  for (const path of paths) assert.ok(path.code!=='ready' && path.steps.some(s=>s.state==='manual'))
})
