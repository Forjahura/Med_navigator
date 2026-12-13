import assert from 'node:assert/strict'
import test from 'node:test'
import {
  blank, branches, changeType, clinicalDegree, entered, example, exampleFor, hasDate, pathSummary,
  nextStep, readModel, screenFor, validate, variant,
} from '../src/journey.js'
import {routesFor} from '../src/routes.js'

const before = '2026-08-31'
const after = '2026-09-01'
const pharmacy = {type: 'degree', name: 'Фармация'}
const medicine = {type: 'college', name: 'Лечебное дело'}
const neuro = [{type: 'degree', name: 'Педиатрия'}, {type: 'residency', name: 'Неврология'}]

function form(fields = {}) {
  return {...blank(), date: after, ...fields}
}

function graph(facts, date = after, query = '') {
  return branches(routesFor(entered(facts), date), query)
}

function onlyRule(groups, id) {
  const found = groups.flatMap(group => group.rules).filter(rule => rule.id === id)
  assert.equal(found.length, 1, id)
  return found[0]
}

test('Первый визит и сброс оставляют пустую анкету без чужих результатов', () => {
  const model = form()
  assert.equal(model.mode, 'education')
  assert.ok(validate(model).name0)
  assert.notDeepEqual(validate(form({facts: []})), {})
  assert.deepEqual(graph(model.facts), [])
  model.facts[0].name = 'Педиатрия'
  assert.deepEqual(entered(blank().facts), [])
  assert.deepEqual(validate(form({facts: example})), {})
  assert.equal(onlyRule(graph(example), 'therapy').code, 'ready')
})

test('Для поиска по цели достаточно цели. Пустая дополнительная запись требует исправления', () => {
  const model = form({mode: 'target'})
  assert.ok(validate(model).goal)
  assert.ok(validate({...model, goal: 'unknown'}).goal)
  model.goal = 'cardiology'
  assert.deepEqual(validate(model), {})
  const rule = routesFor(entered(model.facts), model.date).find(r => r.id === model.goal)
  assert.equal(rule.related, false)
  assert.ok(rule.paths.length > 1)
  model.facts = [...example, {type: 'retraining', name: ''}]
  assert.deepEqual(Object.keys(validate(model)), ['name2'])
})

test('Анкета локализует ошибки даты и стажа у конкретной записи', () => {
  for (const date of ['', '2023-08-31', '2032-09-01', '2025-02-29']) {
    assert.deepEqual(Object.keys(validate(form({date, facts: example}))), ['date'])
  }
  for (const date of ['2023-09-01', '2024-02-29', '2032-08-31']) {
    assert.deepEqual(validate(form({date, facts: example})), {})
  }
  const experience = months => validate(form({
    facts: [...example, {type: 'experience', name: 'Терапия', months}],
  }))
  for (const n of [-1, 0.5, 1201]) assert.ok(experience(n).months2)
  for (const n of [undefined, 0, 1200]) assert.deepEqual(experience(n), {})
  for (const date of ['2016', '2019-02-31', '2999-01-01']) {
    assert.ok(validate(form({facts: [{...pharmacy, date}]})).date0)
  }
})

test('Переходы по ссылке сохраняют исходный экран и публичный идентификатор', () => {
  for (const page of ['compare', 'library', 'saved']) {
    assert.deepEqual(screenFor('#/' + page), {page})
  }
  for (const origin of ['map', 'goal', 'saved-map', 'compare-map']) {
    const target = {page: 'graph', origin, id: 'pharmacy-spo'}
    assert.deepEqual(screenFor('#/' + origin + '/pharmacy-spo'), target)
    assert.deepEqual(screenFor('#' + origin + '/pharmacy-spo'), target)
  }
  assert.deepEqual(screenFor('#/map'), {page: 'graph', origin: 'map'})
  for (const hash of ['', '#/', '#/missing', '#/goal', '#/saved-map/none', '#/compare-map/none']) {
    assert.deepEqual(screenFor(hash), {page: 'find'})
  }
})

test('Восстановление сессии сохраняет цель, дату, незавершённое обучение и нулевой стаж', () => {
  const model = form({mode: 'target', goal: 'aviation', date: before, facts: [
    neuro[0], {...neuro[1], inProgress: true}, {type: 'experience', name: 'Терапия', months: 0},
  ]})
  assert.deepEqual(readModel(JSON.stringify(model)), model)
  assert.deepEqual(readModel(JSON.stringify(form())), form())
})

test('Повреждённая или устаревшая сессия безопасно возвращает в пустую анкету', () => {
  for (const raw of [null, '', '{', 'null', '[]']) assert.deepEqual(readModel(raw), blank())
  for (const fields of [
    {mode: 'other'}, {date: 2020}, {goal: 'removed-specialty'}, {facts: []},
    {facts: [{...neuro[0], inProgress: 'false'}]},
    {facts: [neuro[1]]}, {facts: [{type: 'degree', name: 'Несуществующая специальность'}]},
    {facts: [...example, {type: 'obsolete', name: ''}]},
    {facts: [...example, {type: 'experience', name: 'Терапия', months: '7'}]},
  ]) {
    assert.deepEqual(readModel(JSON.stringify(form(fields))), blank())
  }
})

test('При смене вида подготовки сохраняется только допустимая специальность', () => {
  const resident = {...example[1], inProgress: true}
  assert.deepEqual(changeType(resident, 'internship'), {...resident, type: 'internship'})
  assert.deepEqual(changeType({...resident, name: 'Авиационная и космическая медицина'}, 'internship'),
    {type: 'internship', name: ''})
  assert.deepEqual(changeType({...pharmacy, date: '2018-05-01'}, 'college'), {type: 'college', name: ''})
  assert.ok(clinicalDegree(neuro[0]))
  assert.equal(clinicalDegree(medicine), false)
  assert.equal(clinicalDegree(pharmacy), false)
})

test('Смена даты перемещает авиационную медицину в другую ветвь карты ровно один раз', () => {
  const old = onlyRule(graph(neuro, before), 'aviation')
  const current = onlyRule(graph(neuro, after), 'aviation')
  assert.equal(old.code, 'study')
  assert.equal(current.code, 'retrain')
  assert.equal(current.paths[0].steps[1].fact.name, 'Неврология')
  assert.equal(current.paths[0].steps.at(-1).state, 'missing')
  for (const day of [before, after]) {
    assert.equal(onlyRule(graph(example, day), 'aviation').code, 'retrain')
  }
})

test('Поиск по должности учитывает регистр и пробелы, без совпадений возвращает пустую карту', () => {
  const groups = graph(example, after, '  ВРАЧ-КАРДИОЛОГ  ')
  const rule = onlyRule(groups, 'cardiology')
  assert.equal(groups.flatMap(g => g.rules).length, 1)
  assert.equal(groups[0].code, 'retrain')
  assert.equal(groups[0].label, nextStep(rule.paths[0]))
  assert.equal(variant(rule.paths[0]), 'Переподготовка')
  assert.deepEqual(graph(example, after, 'Провизор'), [])
  assert.deepEqual(graph(example, ''), [])
})

test('Для одноимённых дипломов СПО и бакалавриата карта показывает разные должности', () => {
  const course = {type: 'retraining', name: 'Сестринское дело'}
  const spo = graph([medicine])
  assert.deepEqual(spo.flatMap(g => g.rules.map(r => r.id)), ['nursing-spo'])
  assert.equal(spo[0].code, 'retrain')
  assert.equal(onlyRule(graph([medicine, course]), 'nursing-spo').code, 'ready')
  for (const [type, id] of [['college', 'nursing-spo'], ['bachelor', 'nursing']]) {
    const group = graph([{type, name: course.name}])
    assert.deepEqual(group.flatMap(g => g.rules.map(r => r.id)), [id])
    assert.equal(group[0].code, 'ready')
  }
})

test('Карта отличает дату диплома провизора от даты проверки и от СПО фармацевта', () => {
  const college = {...pharmacy, type: 'college'}
  assert.ok(hasDate(pharmacy))
  assert.equal(hasDate({...pharmacy, inProgress: true}), false)
  assert.equal(hasDate(college), false)
  assert.equal(onlyRule(graph([pharmacy], before), 'pharmacy').code, 'ready')
  assert.equal(onlyRule(graph([pharmacy]), 'pharmacy').code, 'check')
  assert.equal(onlyRule(graph([{...pharmacy, inProgress: true}]), 'pharmacy').code, 'pending')
  const excluded = {...pharmacy, date: '2016-01-01'}
  assert.deepEqual(graph([excluded]), [])
  const qualified = {...pharmacy, date: '2016-01-02'}
  assert.equal(onlyRule(graph([qualified]), 'pharmacy').code, 'ready')
  assert.deepEqual(graph([college]).flatMap(g => g.rules.map(r => r.id)), ['pharmacy-spo'])
})

test('Карта различает уточнение профиля стажа, его длительности и завершённый этап', () => {
  const profile = {type: 'equivalent', name: 'Терапия'}
  const experience = {type: 'experience', name: 'Терапия', months: 37}
  const step = fact => onlyRule(graph([profile, fact]), 'cardiology').paths[0]
  const unknown = step({...experience, months: undefined})
  const mismatch = step({...experience, name: 'Ревматология'})
  const short = step({...experience, months: 36})
  assert.equal(unknown.code, 'check')
  assert.equal(mismatch.code, 'check')
  assert.notEqual(nextStep(mismatch), nextStep(unknown))
  assert.equal(short.code, 'short')
  assert.equal(step(experience).code, 'retrain')
})

test('Подпись узла отличает условия, которые выполнены, от общих требований', () => {
  const [course, residency] = onlyRule(graph(example), 'cardiology').paths
  assert.match(pathSummary(course, false), /2 из 3/)
  assert.match(pathSummary(residency, false), /1 из 2/)
  assert.doesNotMatch(pathSummary(course, true), /ыполнено/)
  assert.match(pathSummary(onlyRule(graph(example), 'therapy').paths[0], false), /выполнены/)
})

test('Демонстрационная анкета соответствует выбранной цели при обоих приказах', () => {
  for (const date of [before, after]) {
    for (const {id:goal} of routesFor([],date)) {
      const fields = form({mode:'target', date, goal})
      const facts = exampleFor(fields)
      assert.deepEqual(validate({...fields, facts}), {})
      assert.ok(onlyRule(graph(facts,date),goal).related)
    }
  }
})
