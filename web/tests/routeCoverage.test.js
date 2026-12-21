import test from 'node:test'
import assert from 'node:assert/strict'
import entries from '../src/rules.json' with {type:'json'}
import {rules, routesFor, optionsFor, forJob} from '../src/routes.js'
import {baseTypes, recordTypes, exampleFor, navigatorFacts, routeView} from '../src/journey.js'
import {catalog} from '../src/catalog.js'

const university=['degree','bachelor','master']
const pathsOf=routes=>routes.flatMap(rule=>rule.paths)
const ids=paths=>paths.map(p=>p.id).sort()

test('В анкете доступны все названия из действующих условий, а служебных уровней нет даже в примерах',()=>{
  assert.deepEqual(new Set(baseTypes),new Set([...university,'college']))
  assert.deepEqual(new Set(recordTypes),new Set([...baseTypes,'residency','internship','retraining','advanced','experience']))
  for(const rule of rules) {
    const facts=exampleFor({mode:'target',goal:rule.id})
    assert.ok(baseTypes.includes(facts[0].type),rule.id)
    for(const {type,name} of facts) assert.ok(recordTypes.includes(type) && optionsFor(type).includes(name),rule.id)
    for(const step of rule.paths.flat()) {
      if(['review','higher'].includes(step.type)) continue
      const types=step.type==='equivalent'?['advanced','experience']:
        step.type==='training'?['internship','residency']:[step.type,...(step.also ?? [])]
      for(const type of types) for(const name of step.names) {
        assert.ok(optionsFor(type).includes(name),[rule.id,type,name].join(' · '))
      }
    }
  }
})

test('Все 413 маршрутов из исходных строк видны для своих должностей, включая переходные позиции',()=>{
  const seen=new Set()
  const facts=[{type:'degree',name:'Лечебное дело'}, {type:'advanced',name:'Терапия'}, {type:'experience',name:'Терапия',months:48}]
  for(const day of ['2026-09-01','2027-03-01','2027-09-01','2028-09-01']) {
    const expected=entries.filter(r=>r.from<=day && day<r.until)
    const routes=routesFor(facts,null,{day})
    assert.deepEqual(ids(routes),ids(expected),day)
    for(const rule of expected) {
      const result=routes.find(r=>r.id===rule.id)
      const prefix=(rule.level==='vo'?'I.':'II.')+rule.pos+'·'
      for(const job of ['',...rule.jobs]) {
        const required=rule.paths.flatMap((_,i)=>!job || (rule.pathJobs?.[i] ?? rule.jobs).includes(job)?[prefix+(i+1)]:[])
        const {options}=routeView(forJob(result,job).paths)
        assert.deepEqual(ids(options),required.sort(),[day,rule.id,job].join(' · '))
        for(const path of options) seen.add(path.id)
      }
    }
  }
  assert.equal(seen.size,413)
})

test('Для диплома вне списка сохраняются все 15 путей по стажу с обязательной сверкой',()=>{
  const day='2026-12-21'
  const generic=routes=>pathsOf(routes).filter(path=>path.steps[0].type==='higher')
  const original=routesFor([{type:'higher',name:'Любой профиль высшего образования'}],null,{day})
  const visible=routes=>catalog(routes).rows.map(row=>row.rule.id).sort()
  assert.equal(generic(original).length,15)
  assert.equal(visible(original).length,8)
  for(const type of university) {
    const name='Другая специальность'
    assert.ok(optionsFor(type).includes(name),type)
    const routes=routesFor(navigatorFacts([{type,name}]),null,{day})
    assert.deepEqual(visible(routes),visible(original),type)
    for(const path of generic(routes)) {
      assert.equal(path.steps[0].state,'done',path.id)
      assert.equal(path.verdict,'ask',path.id)
    }
  }
  const spo=routesFor([{type:'college',name:'Лечебное дело'}],null,{day})
  assert.ok(generic(spo).every(p=>p.steps[0].state!=='done'))
})

test('Все 72 пути по профильному образованию, ДПО и стажу достижимы из обычных записей анкеты',()=>{
  for(const [day,count] of [['2026-12-21',71],['2027-09-01',72]]) {
    const sources=entries.filter(r=>r.level==='vo' && r.from<=day && day<r.until)
    const profiles=new Set(pathsOf(sources).filter(([s])=>s.type==='equivalent').flatMap(([s])=>s.names))
    const related=facts=>pathsOf(routesFor(facts,null,{day})).filter(p=>p.steps[0].type==='equivalent' && p.related)
    const reached=new Set()
    for(const name of profiles) {
      const source=sources.find(r=>r.name===name && !r.closed)
      // Use the source specialty's actual diploma and residency requirements.
      // An absent or closed source must stay visible for document review.
      const direct=source?.paths.find(p=>p.length===2 && !p[0].before &&
        ['training','residency'].includes(p[1].type) && p[1].names.includes(name))
      if(source) assert.ok(direct,name)
      const work={type:'experience',name,months:48}
      const facts=[
        {type:'degree',name:direct?.[0].names[0] ?? 'Лечебное дело',date:'2012-06-30'},
        {type:'residency',name,date:'2014-06-30'},
        {type:'advanced',name,date:'2021-06-30'}, work,
      ]
      const old=related([{type:'equivalent',name},work])
      const current=related(navigatorFacts(facts))
      assert.ok(old.length,name)
      assert.deepEqual(ids(current),ids(old),name)
      for(const path of current) {
        assert.equal(path.code,direct?'retrain':'check',name+' · '+path.id)
        if(path.code==='retrain') reached.add(path.id)
      }
    }
    assert.equal(reached.size,count,day)
  }
})
