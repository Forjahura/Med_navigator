import test from 'node:test'
import assert from 'node:assert/strict'
import entries from '../src/rules.json' with {type:'json'}
import {jobRestriction} from '../src/jobRules.js'
import {forJob, routesFor} from '../src/routes.js'

const degree = {type:'degree', name:'Лечебное дело'}
const get = (id, facts) => routesFor(facts).find(r => r.id === id)

test('Закрытая для приёма позиция сохраняет предупреждение для всех должностей', () => {
  const closed = entries.find(r => r.id === 's1-83')
  assert.ok(closed.jobs.every(job => jobRestriction(closed, job)))
})

test('II.32. Образование для лаборанта не подтверждает квалификацию медицинского технолога', () => {
  for (const name of ['Сестринское дело', 'Лабораторная диагностика']) {
    const facts = [{type:'college', name}, {type:'retraining', name:'Судебно-медицинская экспертиза'}]
    const goal = get('s2-32', facts)
    for (const job of ['Медицинский технолог', 'Старший медицинский технолог']) {
      const result = forJob(goal, job)
      assert.equal(result.code, 'check')
      assert.match(result.paths[0].reason, /квалификаци/)
    }
    assert.equal(forJob(goal, 'Лаборант').code, 'ready')
    assert.equal(goal.code, 'ready')
  }
})

test('I.68. Участковый педиатр, отдельная работа в образовании и приёмное отделение различаются', () => {
  const goal = get('s1-68', [{type:'degree', name:'Педиатрия', date:'2020-06-30'}])
  const education = goal.jobs.find(j => j.startsWith('Врач-педиатр ('))
  assert.equal(forJob(goal, 'Врач-педиатр участковый').code, 'ready')
  assert.notEqual(forJob(goal, 'Врач-педиатр').code, 'ready')
  const limited = forJob(goal, education)
  assert.equal(limited.paths.length, 1)
  assert.equal(limited.code, 'check')
  assert.match(limited.paths[0].reason, /образовательн/)
  const admitting = forJob(goal, 'Врач приемного отделения')
  assert.ok(admitting.paths.every(p => p.code !== 'ready'))
  assert.ok(admitting.paths.some(p => /специализированн/.test(p.reason)))
})

test('I.113 и I.5. Путь с прямой переподготовкой не заменяет варианты для заведующего', () => {
  for (const [id, name] of [['s1-113','Хирургия'], ['s1-5','Анестезиология-реаниматология']]) {
    const goal = get(id, [degree, {type:'retraining', name, hours:1296}])
    const chief = goal.jobs.find(job => job.startsWith('Заведующий'))
    const result = forJob(goal, chief)
    assert.equal(forJob(goal, goal.job).code, 'ready')
    assert.notEqual(result.code, 'ready')
    assert.ok(result.paths.length > 0)
    assert.ok(result.paths.every(p => p.jobs.includes(chief)))
    assert.ok(result.paths.some(p => p.steps.some(s => s.type === 'training' && s.names.includes(name))))
    assert.equal(goal.code, 'ready')
  }
})
