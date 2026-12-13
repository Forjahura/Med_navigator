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

test('Для альтернативы с ДПО 36 месяцев недостаточно, 37 месяцев подходят', () => {
  const education = { type: 'equivalent', name: 'Терапия' }
  const experience = { type: 'experience', name: 'Терапия' }
  const facts = [education, cardioCourse]
  assert.equal(route('cardiology', facts).code, 'check')
  for (const [months, state] of [[36, 'short'], [-1, 'unknown'], [37.5, 'unknown'], [undefined, 'unknown']]) {
    const result = route('cardiology', [...facts, { ...experience, months }])
    assert.notEqual(result.code, 'ready')
    assert.equal(result.paths.flatMap(p => p.steps).find(s => s.type === 'experience').state, state)
  }
  const sufficient = { ...experience, months: 37 }
  assert.equal(route('cardiology', [...facts, sufficient]).code, 'ready')
  assert.equal(route('cardiology', [education, sufficient]).code, 'retrain')
  assert.equal(route('cardiology', [...facts, sufficient], before).code, 'other')
  assert.notEqual(route('cardiology', [...facts, { ...sufficient, name: 'Неврология' }]).code, 'ready')
  assert.notEqual(route('cardiology', [medicine, sufficient, cardioCourse]).code, 'ready')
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
  assert.equal(route('pharmacy', [cutoff]).code, 'other')
  assert.equal(route('pharmacy', [diploma]).code, 'check')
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
