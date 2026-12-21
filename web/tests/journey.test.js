import assert from 'node:assert/strict'
import test from 'node:test'
import {
  blank, branches, changeType, clinicalDegree, entered, example, exampleFor, hasDate, pathSummary,
  nextStep, readBookmarks, readModel, screenFor, validate, variant,
} from '../src/journey.js'
import {routesFor} from '../src/routes.js'

const pharmacy = {type: 'degree', name: 'Фармация'}
const medicine = {type: 'college', name: 'Лечебное дело'}
const neuro = [{type: 'degree', name: 'Педиатрия'}, {type: 'residency', name: 'Неврология'}]

function form(fields = {}) {
  return {...blank(), ...fields}
}

function graph(facts, query = '') {
  return branches(routesFor(entered(facts)), query)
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
  const rule = routesFor(entered(model.facts)).find(r => r.id === model.goal)
  assert.equal(rule.related, false)
  assert.ok(rule.paths.length > 1)
  model.facts = [...example, {type: 'retraining', name: ''}]
  assert.deepEqual(Object.keys(validate(model)), ['name2'])
})

test('Анкета локализует ошибки даты и стажа у конкретной записи', () => {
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
  for (const page of ['library', 'saved']) {
    assert.deepEqual(screenFor('#/' + page), {page})
  }
  for (const origin of ['map', 'goal', 'saved-map']) {
    const target = {page: 'graph', origin, id: 'pharmacy-spo'}
    assert.deepEqual(screenFor('#/' + origin + '/pharmacy-spo'), target)
    assert.deepEqual(screenFor('#' + origin + '/pharmacy-spo'), target)
  }
  assert.deepEqual(screenFor('#/map'), {page: 'graph', origin: 'map'})
  for (const hash of ['', '#/', '#/missing', '#/goal', '#/saved-map/none', '#/compare-map/aviation', '#/compare']) {
    assert.deepEqual(screenFor(hash), {page: 'find'})
  }
})

test('Восстановление сессии сохраняет цель, незавершённое обучение и нулевой стаж', () => {
  const model = form({mode: 'target', goal: 'aviation', facts: [
    neuro[0], {...neuro[1], inProgress: true}, {type: 'experience', name: 'Терапия', months: 0},
  ]})
  assert.deepEqual(readModel(JSON.stringify(model)), model)
  assert.deepEqual(readModel(JSON.stringify({...model,date:'2023-09-01'})), model)
  assert.deepEqual(readModel(JSON.stringify(form())), form())
})

test('Повреждённая или устаревшая сессия безопасно возвращает в пустую анкету', () => {
  for (const raw of [null, '', '{', 'null', '[]']) assert.deepEqual(readModel(raw), blank())
  for (const fields of [
    {mode: 'other'}, {goal: 'removed-specialty'}, {facts: []},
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
  assert.deepEqual(changeType({...resident, name: 'Ортодонтия'}, 'internship'),
    {type: 'internship', name: ''})
  assert.deepEqual(changeType({...pharmacy, date: '2018-05-01'}, 'college'), {type: 'college', name: ''})
  assert.ok(clinicalDegree(neuro[0]))
  assert.equal(clinicalDegree(medicine), false)
  assert.equal(clinicalDegree(pharmacy), false)
})

test('Диплом открывает все прямые пути, ординатура добавляет переподготовку без дублей', () => {
  const degree = {type:'degree', name:'Лечебное дело'}
  const gastro = {type:'residency', name:'Гастроэнтерология'}
  const ids = groups => groups.flatMap(g=>g.rules.map(r=>r.id)).sort()
  const fromDegree = graph([degree])
  assert.equal(ids(fromDegree).length, 78)
  for (const facts of [[degree, gastro], [gastro, degree]]) {
    const all = graph(facts)
    assert.deepEqual(ids(all), ids(fromDegree))
    assert.equal(onlyRule(all, 'gastro').code, 'ready')
    assert.equal(onlyRule(all, 'cardiology').code, 'study')
    const diploma = branches(routesFor(facts, degree))
    const advanced = branches(routesFor(facts, gastro))
    assert.deepEqual(ids(diploma), ids(fromDegree).filter(id=>id!=='s1-33')) // Для косметологии нужна предшествующая подготовка.
    assert.deepEqual(ids(advanced), ['gastro','allergy','s1-11','dietetics','s1-29','s1-46','s1-60','s1-62','s1-35','s1-39','nephrology','s1-67',
      's1-71','s1-72','s1-76','s1-79','s1-81','s1-101','s1-102','s1-109','s1-110','s1-112','s1-116'].sort())
    for (const id of ['allergy','dietetics','nephrology']) {
      assert.equal(onlyRule(all, id).code, 'retrain')
      assert.equal(onlyRule(advanced, id).paths[0].steps[1].fact, gastro)
      assert.equal(onlyRule(diploma, id).code, 'study')
      assert.ok(onlyRule(diploma, id).paths.some(p=>p.code==='retrain'))
    }
  }
})

test('Выбранная ординатура не заменяет диплом или завершение обучения', () => {
  const gastro = {type:'residency', name:'Гастроэнтерология'}
  assert.deepEqual(branches(routesFor([gastro],gastro)), [])
  const pending = {...gastro, inProgress:true}
  assert.deepEqual(branches(routesFor([neuro[0], pending], pending)), [])
  const facts = [...example, gastro]
  assert.equal(onlyRule(branches(routesFor(facts,gastro)), 'dietetics').paths[0].steps[1].fact, gastro)
  assert.equal(onlyRule(graph(facts), 'cardiology').code, 'retrain')
})

test('Поиск по должности учитывает регистр и пробелы, без совпадений возвращает пустую карту', () => {
  const groups = graph(example, '  ВРАЧ-КАРДИОЛОГ  ')
  const rule = onlyRule(groups, 'cardiology')
  assert.equal(groups.flatMap(g => g.rules).length, 1)
  assert.equal(groups[0].code, 'retrain')
  assert.equal(groups[0].label, nextStep(rule.paths[0]))
  assert.equal(variant(rule.paths[0]), 'Переподготовка')
  assert.deepEqual(graph(example, 'Провизор'), [])
})

test('Для одноимённых дипломов СПО и бакалавриата карта показывает разные должности', () => {
  const course = {type: 'retraining', name: 'Сестринское дело'}
  const spo = graph([medicine])
  assert.equal(onlyRule(spo, 'nursing-spo').code, 'retrain')
  assert.ok(spo.flatMap(g=>g.rules).every(r=>r.level==='spo'))
  assert.equal(onlyRule(graph([medicine, course]), 'nursing-spo').code, 'ready')
  for (const [type, id] of [['college', 'nursing-spo'], ['bachelor', 'nursing']]) {
    const group = graph([{type, name: course.name}])
    assert.equal(onlyRule(group,id).code, 'ready')
    assert.deepEqual(group.flatMap(g => g.rules.filter(r=>r.name===course.name).map(r=>r.id)), [id])
  }
})

test('Карта отличает дату диплома провизора от СПО фармацевта', () => {
  const college = {...pharmacy, type: 'college'}
  assert.ok(hasDate(pharmacy))
  assert.equal(hasDate({...pharmacy, inProgress: true}), false)
  assert.equal(hasDate(college), false)
  assert.equal(onlyRule(graph([pharmacy]), 'pharmacy').code, 'check')
  assert.equal(onlyRule(graph([{...pharmacy, inProgress: true}]), 'pharmacy').code, 'pending')
  const excluded = {...pharmacy, date: '2016-01-01'}
  assert.ok(!graph([excluded]).flatMap(g=>g.rules).some(r=>r.id==='pharmacy'))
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

test('Демонстрационная анкета соответствует каждой действующей цели', () => {
  for (const {id:goal} of routesFor([]).filter(r=>!r.closed)) {
    const fields = form({mode:'target', goal})
    const facts = exampleFor(fields)
    assert.deepEqual(validate({...fields, facts}), {})
    assert.ok(onlyRule(graph(facts),goal).related)
  }
})

test('Фильтр по диплому сохраняет уже пройденную переподготовку и различает даты дубликатов', () => {
  const degree = {type:'degree', name:'Лечебное дело'}
  const facts = [degree, {type:'residency', name:'Гастроэнтерология'}, {type:'retraining', name:'Диетология'}]
  assert.equal(onlyRule(branches(routesFor(facts, {...degree})), 'dietetics').code, 'ready')
  const newer = {...pharmacy, date:'2019-06-30'}
  const older = {...pharmacy, date:'2014-06-30'}
  for (const pair of [[older,newer], [newer,older]]) {
    const result = onlyRule(branches(routesFor([degree, ...pair], pair[1])), 'pharmacy')
    assert.equal(result.code, 'ready')
    assert.equal(result.paths[0].steps[0].fact, newer)
  }
})

test('Закладки поддерживают прежние цели и выбранные должности, отбрасывают неверные номера',()=>{
  assert.deepEqual(readBookmarks('["pharmacy-spo","pharmacy-spo/2","pharmacy-spo/2","pharmacy-spo/0","pharmacy-spo/999","old",null]'),
    ['pharmacy-spo','pharmacy-spo/2'])
  assert.deepEqual(readBookmarks('invalid'),[])
})
