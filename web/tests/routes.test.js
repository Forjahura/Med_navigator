import assert from 'node:assert/strict'
import test from 'node:test'
import { atDate, compare, evaluate, routesFor } from '../src/routes.js'

const before = '2026-08-31'
const after = '2026-09-01'
const medicine = { type: 'degree', name: 'Лечебное дело' }
const pediatrics = { type: 'degree', name: 'Педиатрия' }
const therapy = { type: 'residency', name: 'Терапия' }
const neurology = { type: 'residency', name: 'Неврология' }
const cardioCourse = { type: 'retraining', name: 'Кардиология' }
const equivalence = { type: 'equivalent', name: 'Терапия' }
const therapyWork = { type: 'experience', name: 'Терапия', months: 37 }

function route(id, facts, date = after) {
  const result = routesFor(facts, date).find(r => r.id === id)
  assert.ok(result, `Нет маршрута ${id} на ${date}`)
  return result
}

test('Список и отдельная цель одинаково отвергают неверную дату или редакцию', () => {
  const rule = atDate(after).find(r => r.id === 'therapy')
  for (const date of ['2027-02-29', '2026-09-31', '2026-10', '2026-1-2', '', undefined, null]) {
    assert.deepEqual(atDate(date), [])
    assert.deepEqual(routesFor([medicine], date), [])
    assert.equal(evaluate(rule, [medicine], date), null, String(date))
    assert.equal(compare('therapy', date, after), null)
  }
  assert.equal(evaluate(rule, [medicine], before), null)
  assert.equal(evaluate(rule, [medicine], rule.until), null)
  assert.equal(evaluate(undefined, [medicine], after), null)
  assert.equal(compare('unknown', before, after), null)
  assert.ok(atDate('2024-02-29').length)
  assert.deepEqual(atDate('2023-08-31'), [])
  assert.deepEqual(atDate('2032-09-01'), [])
})

test('Смена приказа открывает авиационную переподготовку после неврологии, терапия сохраняется', () => {
  const facts = [pediatrics, neurology]
  assert.equal(route('aviation', facts, before).code, 'study')
  assert.equal(route('aviation', facts, after).code, 'retrain')
  for (const date of [before, after]) {
    assert.equal(route('aviation', [pediatrics, therapy], date).code, 'retrain')
  }
  const [old, current] = compare('aviation', before, after)
  assert.equal(old.rule.order, '206н')
  assert.equal(current.rule.order, '436н')
  assert.deepEqual(old.unique, [])
  assert.equal(current.unique.length, 6)
  assert.ok(current.unique.includes('Неврология'))
  assert.ok(!current.unique.includes('Терапия'))
})

test('Гериатрия подходит для переподготовки по кардиологии с 05.04.2024', () => {
  const facts = [medicine, { type: 'residency', name: 'Гериатрия' }]
  assert.equal(route('cardiology', facts, '2024-04-04').code, 'study')
  assert.equal(route('cardiology', facts, '2024-04-05').code, 'retrain')
  const [, revision] = compare('cardiology', '2024-04-04', '2024-04-05')
  assert.deepEqual(revision.unique, ['Гериатрия'])
  const extension = compare('cardiology', '2025-08-30', '2025-08-31')
  assert.ok(extension.every(side => side.unique.length === 0))
})

test('На пути через терапию достаточно одной переподготовки по кардиологии без стажа', () => {
  for (const type of ['internship', 'residency']) {
    const facts = [medicine, { ...therapy, type }]
    assert.equal(route('cardiology', facts).code, 'retrain')
    assert.equal(route('cardiology', [...facts, cardioCourse]).code, 'ready')
  }
  assert.equal(route('cardiology', [medicine, neurology]).code, 'study')
  assert.equal(route('cardiology', [medicine, neurology, cardioCourse]).code, 'study')
  assert.equal(route('cardiology', [therapy, cardioCourse]).code, 'other')
})

test('Интернатура не засчитывается там, где требуется именно ординатура', () => {
  const internship = { type: 'internship', name: 'Кардиология' }
  assert.equal(route('cardiology', [medicine, internship]).code, 'study')
  assert.equal(route('cardiology', [medicine, { ...internship, type: 'residency' }]).code, 'ready')
  assert.equal(route('therapy', [medicine, { ...therapy, type: 'internship' }]).code, 'ready')
})

test('Студент, ординатор и слушатель не получают статус завершённого обучения', () => {
  const student = { ...medicine, inProgress: true }
  assert.equal(route('therapy', [student, therapy]).code, 'pending')
  assert.equal(route('therapy', [medicine, { ...therapy, inProgress: true }]).code, 'pending')
  assert.equal(route('cardiology', [medicine, therapy, { ...cardioCourse, inProgress: true }]).code, 'pending')
  const dated = [medicine, { ...therapy, date: after }]
  assert.equal(route('therapy', dated, before).code, 'pending')
  assert.equal(route('therapy', dated, after).code, 'ready')
  assert.equal(route('therapy', [student, medicine, therapy]).code, 'ready')
})

test('Начатый последний этап важнее новой программы или уточнения альтернативы', () => {
  const studying = { type: 'residency', name: 'Кардиология', inProgress: true }
  const facts = [medicine, studying, therapy, equivalence]
  const result = route('cardiology', facts)
  assert.equal(result.code, 'pending')
  assert.equal(result.paths[0].steps.at(-1).fact, studying)
  assert.deepEqual(result.paths.map(p => p.code), ['pending', 'retrain', 'check'])
  assert.equal(route('cardiology', [medicine, studying, equivalence]).code, 'pending')
  assert.equal(route('cardiology', [...facts, cardioCourse]).code, 'ready')
  const course = { ...cardioCourse, inProgress: true }
  assert.equal(route('cardiology', [medicine, therapy, course, equivalence]).code, 'pending')
})

test('Если после учёбы нужны ещё этапы, доступная сейчас переподготовка остаётся первой', () => {
  const student = { ...medicine, inProgress: true }
  const result = route('cardiology', [student, equivalence, therapyWork])
  assert.equal(result.code, 'retrain')
  assert.equal(result.paths[0].steps[0].type, 'equivalent')
  assert.ok(result.paths.slice(1).every(p => p.code === 'pending' && p.missing > 1))
  const resident = { ...therapy, inProgress: true }
  assert.equal(route('cardiology', [medicine, resident]).code, 'pending')
})

test('Начатая переподготовка не закрывает предыдущие условия', () => {
  const studying = { ...cardioCourse, inProgress: true }
  const result = route('cardiology', [medicine, studying])
  assert.equal(result.code, 'study')
  const viaCourse = result.paths.find(p => p.steps.some(s => s.type === 'training'))
  assert.equal(viaCourse.code, 'study')
  assert.deepEqual(viaCourse.steps.map(s => s.state), ['done', 'missing', 'pending'])
  const facts = [equivalence, studying]
  assert.equal(route('cardiology', facts).code, 'check')
  assert.equal(route('cardiology', [...facts, { ...therapyWork, months: 36 }]).code, 'short')
  assert.equal(route('cardiology', [...facts, therapyWork]).code, 'pending')
  assert.equal(route('cardiology', [studying]).code, 'other')
})

test('Для альтернативы с ДПО 36 месяцев недостаточно, 37 месяцев подходят', () => {
  const facts = [equivalence, cardioCourse]
  assert.equal(route('cardiology', facts).code, 'check')
  for (const months of [0, 36, -1, 37.5, 1201, undefined]) {
    const state = months === 0 || months === 36 ? 'short' : 'unknown'
    const result = route('cardiology', [...facts, { ...therapyWork, months }])
    assert.equal(result.code, state === 'short' ? 'short' : 'check')
    assert.equal(result.paths.flatMap(p => p.steps).find(s => s.type === 'experience').state, state)
  }
  assert.equal(route('cardiology', [...facts, therapyWork]).code, 'ready')
  assert.equal(route('cardiology', [equivalence, therapyWork]).code, 'retrain')
  assert.equal(route('cardiology', [...facts, therapyWork], before).code, 'other')
  assert.notEqual(route('cardiology', [medicine, therapyWork, cardioCourse]).code, 'ready')
})

test('Разные профили ДПО и стажа требуют уточнения, даже если оба входят в перечень', () => {
  for (const name of ['Гериатрия', 'Неврология']) {
    const work = { ...therapyWork, name }
    const facts = [equivalence, work, cardioCourse]
    const result = route('cardiology', facts)
    assert.equal(result.code, 'check')
    assert.equal(result.related, true)
    const [education, experience] = result.paths[0].steps
    assert.equal(education.fact, equivalence)
    assert.equal(experience.state, 'mismatch')
    assert.equal(experience.fact, work)
    assert.equal(route('cardiology', [...facts, medicine, therapy]).code, 'ready')
  }
  const blank = route('cardiology', [equivalence, { type: 'experience', name: '' }])
  assert.equal(blank.paths[0].steps[1].state, 'missing')
})

test('Из нескольких профилей выбирается согласованная пара независимо от порядка записей', () => {
  const otherEducation = { ...equivalence, name: 'Гериатрия' }
  const otherWork = { ...therapyWork, name: 'Гериатрия' }
  const short = { ...therapyWork, months: 36 }
  const unknown = { ...therapyWork, months: undefined }
  const facts = [equivalence, otherEducation, unknown, short, otherWork, cardioCourse]
  for (const supplied of [facts, facts.toReversed()]) {
    const result = route('cardiology', supplied)
    assert.equal(result.code, 'ready')
    assert.deepEqual(result.paths[0].steps.map(s => s.fact), [otherEducation, otherWork, cardioCourse])
    const partial = route('cardiology', supplied.filter(f => f !== otherEducation))
    assert.equal(partial.code, 'short')
    assert.equal(partial.paths[0].steps[1].fact, short)
    const incomplete = route('cardiology', supplied.filter(f => f !== otherEducation && f !== short))
    assert.equal(incomplete.code, 'check')
    assert.equal(incomplete.paths[0].steps[1].state, 'unknown')
  }
  const incompleteEducation = { ...otherEducation, inProgress: true }
  const result = route('cardiology', [incompleteEducation, equivalence, otherWork, cardioCourse])
  assert.equal(result.code, 'check')
  assert.equal(result.paths[0].steps[1].state, 'mismatch')
})

test('Для двух путей к неврологии используются разные списки предшествующих специальностей', () => {
  const name = 'Нейрохирургия'
  const direct = [medicine, { type: 'residency', name }]
  const other = [{ type: 'equivalent', name }, { type: 'experience', name, months: 120 }]
  assert.equal(route('neurology', direct).code, 'retrain')
  assert.equal(route('neurology', other).related, false)
})

test('У провизора граница даты диплома 01.01.2016 исключена только в новой редакции', () => {
  const diploma = { type: 'degree', name: 'Фармация' }
  const cutoff = { ...diploma, date: '2016-01-01' }
  const later = { ...diploma, date: '2016-01-02' }
  assert.equal(route('pharmacy', [cutoff], before).code, 'ready')
  const excluded = route('pharmacy', [cutoff])
  assert.equal(excluded.code, 'other')
  assert.equal(excluded.related, false)
  assert.equal(excluded.paths[0].related, false)
  assert.equal(excluded.paths[0].steps[0].state, 'ineligible')
  const undated = route('pharmacy', [diploma])
  assert.equal(undated.code, 'check')
  assert.equal(undated.related, true)
  assert.equal(route('pharmacy', [cutoff, diploma]).code, 'check')
  assert.equal(route('pharmacy', [later]).code, 'ready')
  assert.equal(route('pharmacy', [cutoff, diploma, later]).code, 'ready')
  assert.equal(route('pharmacy-spo', [later]).code, 'other')
  assert.equal(route('pharmacy-spo', [{ type: 'college', name: 'Фармация' }]).code, 'ready')
})

test('Ошибочную дату диплома нельзя принять за подтверждённое окончание', () => {
  for (const date of ['2019-02-31', '2018', '2018-13-01']) {
    const fact = { type: 'degree', name: 'Фармация', date }
    assert.equal(route('pharmacy', [fact]).code, 'check', date)
  }
})

test('Сестринские маршруты различают СПО, бакалавриат и профильную переподготовку', () => {
  const nurse = { type: 'bachelor', name: 'Сестринское дело' }
  const college = { type: 'college', name: 'Лечебное дело' }
  const course = { type: 'retraining', name: nurse.name }
  assert.equal(route('nursing', [nurse]).code, 'ready')
  assert.equal(route('nursing-spo', [nurse]).code, 'other')
  assert.equal(route('nursing-spo', [college]).code, 'retrain')
  assert.equal(route('nursing-spo', [college, course]).code, 'ready')
  assert.equal(route('nursing-spo', [medicine, course]).code, 'other')
  assert.equal(route('nursing', [college, course]).code, 'other')
})
