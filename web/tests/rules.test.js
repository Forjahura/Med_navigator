import assert from 'node:assert/strict'
import test from 'node:test'
import rules from '../src/rules.json' with { type: 'json' }

const pdf = 'https://edu.rosminzdrav.ru/fileadmin/user_upload/documents/mz/2026/436n_14.05.2026_kvalifikacionnye_trebovanija__2_.pdf'
// Позиция в разделе и физическая страница первого фрагмента в PDF Минздрава.
const sources = {
  aviation: [1, 3], cardiology: [27, 36], therapy: [97, 127], neurology: [51, 73],
  allergy: [3, 5], gastro: [9, 18], geriatrics: [12, 21], endocrinology: [115, 154],
  dietetics: [25, 34], nephrology: [55, 76], pharmacy: [108, 143], 'pharmacy-spo': [33, 175],
  nursing: [85, 115], 'nursing-spo': [25, 170],
}
const byId = Object.fromEntries(rules.map(r => [r.id, r]))
const doctors = rules.filter(r => sources[r.id] && r.job.startsWith('Врач'))

test('Для каждой цели опубликована только действующая редакция с точной ссылкой на приказ', () => {
  for (const id of Object.keys(sources)) {
    const r = byId[id]
    const [position, page] = sources[r.id]
    const section = r.id.endsWith('-spo') ? 'II' : 'I'
    assert.deepEqual([r.order, r.from, r.until], ['436н', '2026-09-01', '2032-09-01'], r.id)
    assert.equal(r.url, pdf + '#page=' + page)
    assert.ok(r.reference.startsWith(`Раздел ${section}, позиция ${position} · стр. ${page}`))
    assert.ok(r.name.trim() && r.job.trim())
  }
})

test('Публичные данные не содержат полей и идентификаторов локальной выгрузки', () => {
  const data = JSON.stringify(rules)
  assert.doesNotMatch(data, /"uid"|"CatalogRef"|"base_version"|\/Users\/|file:\/\//i)
  assert.doesNotMatch(data, /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i)
})

test('Условия заполнены и не повторяются', () => {
  for (const r of rules) {
    assert.ok(r.paths.length, r.id)
    assert.equal(new Set(r.paths.map(p => JSON.stringify(p))).size, r.paths.length, r.id)
    for (const path of r.paths) {
      assert.ok(path.length, r.id)
      for (const c of path) {
        const keys = ['type', 'names', 'also', 'residencyGroups', 'after', 'before', 'minHours', 'minYearsExclusive', 'minYears', 'minMonths']
        assert.ok(Object.keys(c).every(k=>keys.includes(k)),r.id)
        if (c.type==='experience') assert.equal(['minYears','minMonths','minYearsExclusive'].filter(k=>k in c).length,1)
        if (c.minHours) assert.equal(c.type,'retraining')
        assert.ok(c.names.length && c.names.every(n => n && n.trim() === n), r.id)
        assert.equal(new Set(c.names).size, c.names.length, r.id)
        if (c.type === 'retraining' && !['s1-21','s1-46','s2-6'].includes(r.id)) assert.deepEqual(c.names, [r.name], r.id)
      }
    }
  }
})

const shape = rule => rule.paths.map(path => path.map(c => c.type))

test('Требование к стажу более трёх лет относится только к третьей ветви у врачей', () => {
  const exclusions = { allergy: 'Дерматовенерология', neurology: 'Нейрохирургия' }
  for (const r of doctors) {
    const first = ['therapy', 'neurology', 'gastro', 'endocrinology'].includes(r.id) ? 'training' : 'residency'
    assert.deepEqual(shape(r), [
      ['degree', first], ['degree', 'training', 'retraining'], ['equivalent', 'experience', 'retraining'],
    ], r.id)
    const [direct, retraining, [equivalent, experience]] = r.paths
    assert.deepEqual(direct[0].names, ['Лечебное дело', 'Педиатрия'])
    assert.deepEqual(direct[1].names, [r.name])
    assert.deepEqual(retraining[0], direct[0])
    assert.equal(experience.minYearsExclusive, 3)
    assert.deepEqual(equivalent.names, retraining[1].names.filter(n => n !== exclusions[r.id]))
    assert.deepEqual(experience.names, equivalent.names)
  }
})

test('Гастроэнтерология открывает дополнительные варианты переподготовки', () => {
  const choices = doctors.filter(r => r.paths[1][1].names.includes('Гастроэнтерология'))
  assert.deepEqual(choices.map(r => r.id).sort(), ['allergy', 'dietetics', 'nephrology'])
})

test('У фармацевтов и сестринских специальностей СПО и высшее образование разделены', () => {
  assert.deepEqual(shape(byId.pharmacy), [['degree']])
  assert.equal(byId.pharmacy.paths[0][0].after, '2016-01-01')
  assert.deepEqual(shape(byId['pharmacy-spo']), [['college'],['college','experience']])
  assert.deepEqual(shape(byId.nursing), [['bachelor'], ['degree']])
  assert.deepEqual(shape(byId['nursing-spo']), [['college'], ['college', 'retraining']])
  assert.deepEqual(byId['nursing-spo'].paths[1][0].names, ['Лечебное дело', 'Акушерское дело'])
  for (const r of rules.filter(r => sources[r.id] && !doctors.includes(r))) assert.deepEqual(r.paths[0][0].names, [r.name])
})
