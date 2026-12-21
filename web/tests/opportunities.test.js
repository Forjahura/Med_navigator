import test from 'node:test'
import assert from 'node:assert/strict'
import {routesFor} from '../src/routes.js'
import {catalog, durationLabel} from '../src/catalog.js'
import {findGoals} from '../src/search.js'

const day='2026-12-21'
const degree={type:'degree',name:'Лечебное дело',date:'2020-06-30'}
const derm={type:'residency',name:'Дерматовенерология',date:'2024-06-30'}
const routes=(...facts)=>routesFor(facts,null,{day})

test('В подборе по диплому каждая цель учитывается один раз по лучшему пути',()=>{
  const {rows,groups,counts,preferred}=catalog(routes(degree))
  assert.equal(rows.length,78)
  assert.equal(new Set(rows.map(r=>r.rule.id)).size,rows.length)
  assert.equal(preferred,'retrain')
  assert.equal(groups.includes('done'),false)
  assert.equal(groups.reduce((n,id)=>n+counts[id],0),rows.filter(r=>r.group!=='done').length)
  assert.ok(rows.some(r=>r.group==='done'))
  for(const id of groups) assert.equal(counts[id],rows.filter(r=>r.group===id).length)
  assert.ok(rows.every(r=>r.path===r.rule.paths[0]))
  assert.equal(rows.find(r=>r.rule.id==='s1-33').group,'multiple')
  assert.equal(rows.find(r=>r.rule.id==='s1-113').group,'retrain')
  assert.equal(rows.find(r=>r.rule.id==='s1-46').group,'residency')
})

test('Сортировка по сроку оставляет неподтверждённые сроки в конце, алфавитная использует название',()=>{
  const matches=routes(degree,derm)
  const byTime=catalog(matches).rows.filter(r=>r.group==='retrain')
  const times=byTime.map(r=>r.path.months ?? Infinity)
  assert.ok(new Set(times).size>2)
  assert.deepEqual(times,[...times].sort((a,b)=>a-b))
  assert.equal(times.at(-1),Infinity)
  assert.equal(durationLabel(byTime.at(-1).path),'')
  assert.match(durationLabel(byTime[0].path),/≈/)
  const titles=catalog(matches,{sort:'name'}).rows.map(r=>r.rule.name)
  assert.deepEqual(titles,[...titles].sort((a,b)=>a.localeCompare(b,'ru')))
})

test('Фильтр ординатуры сохраняет диплом, лучший путь и уже пройденную переподготовку',()=>{
  const course={type:'retraining',name:'Косметология',date:'2025-06-30'}
  const matches=routes(degree,derm,course)
  const all=catalog(matches).rows
  const filtered=catalog(matches,{detail:true}).rows
  assert.ok(filtered.length<all.length)
  for(const row of filtered) assert.equal(row.path,all.find(r=>r.rule.id===row.rule.id).path)
  const cosmetics=filtered.find(r=>r.rule.id==='s1-33')
  assert.equal(cosmetics.group,'done')
  assert.deepEqual(cosmetics.path.steps.map(s=>s.fact),[degree,derm,course])
})

test('Поиск охватывает неподходящие по диплому и закрытые цели даже при активном фильтре',()=>{
  const matches=routes(degree,derm)
  assert.ok(!catalog(matches).rows.some(r=>['Ортодонтия','Сексология'].includes(r.rule.name)))
  const {rows,searching}=catalog(matches,{query:'  ОРТОДОНТИЯ ',detail:true})
  assert.equal(searching,true)
  assert.equal(rows.length,1)
  assert.equal(rows[0].group,'blocked')
  assert.ok(rows[0].path.steps[0].names.includes('Стоматология'))
  assert.equal(durationLabel(rows[0].path),'')
  const closed=catalog(matches,{query:'Сексология'}).rows[0]
  assert.ok(closed.rule.closed)
  assert.equal(closed.group,'blocked')
  assert.equal(findGoals(matches,'Фармация').length,2)
  assert.deepEqual(findGoals(matches,'СПО фармация').map(r=>r.rule.id),['pharmacy-spo'])
  assert.equal(findGoals(matches,'врач хирург')[0].job,'Врач-хирург')
})

test('При поиске должности проверяются её условия и сохраняется номер в исходном списке',()=>{
  const matches=routes({type:'college',name:'Сестринское дело'},
    {type:'retraining',name:'Судебно-медицинская экспертиза'})
  const [goal]=catalog(matches,{query:'Судебно медицинская экспертиза СПО'}).rows
  assert.equal(goal.group,'done')
  const row=catalog(matches,{query:'Медицинский технолог'}).rows.find(r=>r.rule.id===goal.rule.id)
  assert.equal(row.job,'Медицинский технолог')
  assert.equal(row.role,'/'+(row.rule.jobs.indexOf(row.job)+1))
  assert.equal(row.group,'ask')
  assert.match(row.path.reason,/квалификаци/)
  assert.equal(goal.path.verdict,'done')
})

test('Условия I.29, I.46, I.60 и I.62 различают группы ординатуры 31, 32 и 33 и интернатуру',()=>{
  const ids=['I.29·5','I.46·2','I.60·2','I.62·3']
  for(const [record,accepted] of [
    [derm,ids],
    [{...derm,name:'Гигиена питания'},ids.slice(0,3)],
    [{...derm,name:'Фармацевтическая технология'},[]],
    [{...derm,type:'internship'},[]],
  ]) {
    const paths=routes(degree,record).flatMap(r=>r.paths)
    for(const id of ids) {
      const path=paths.find(p=>p.id===id)
      const step=path.steps[1]
      if(accepted.includes(id)) {
        assert.equal(step.state,'done',id)
        assert.equal(step.fact,record)
        assert.ok(step.groupLabel && step.source.url)
        assert.equal(path.code,'retrain')
      } else {
        assert.equal(step.state,'manual',id)
        assert.equal(path.verdict,'ask')
      }
    }
  }
})

test('Поиск отличает пустой список подсказок от запроса из пунктуации',()=>{
  const matches=routes(degree)
  assert.equal(findGoals(matches,'').length,matches.length)
  assert.deepEqual(catalog(matches,{query:' — '}).rows,[])
})
