import assert from 'node:assert/strict'
import test from 'node:test'
import clinical from '../src/rules.json' with { type: 'json' }
import care from '../src/care.json' with { type: 'json' }
import aviation from '../../navigator-ai/examples/aviation.json' with { type: 'json' }

const rules = [...clinical, ...care]
const versions = Object.groupBy(rules, rule => rule.id)
const change = '2026-09-01'
const starts = ['2023-09-01', '2024-04-05', '2025-08-31', change]
const positions = {
  aviation: 1, cardiology: 27, therapy: 97, neurology: 51,
  allergy: 3, gastro: 9, geriatrics: 12, endocrinology: 115,
  pharmacy: 108, 'pharmacy-spo': 33, nursing: 85, 'nursing-spo': 25,
}

function priorTraining(rule) {
  const paths = rule.paths.filter(p => p.some(c => c.type === 'retraining') && p.some(c => c.type === 'degree'))
  assert.equal(paths.length, 1, rule.id)
  return paths[0].find(c => c.type === 'training').names
}

test('Каждая цель имеет одну версию на каждую дату без пробелов или пересечений', () => {
  assert.deepEqual(Object.keys(versions).sort(), Object.keys(positions).sort())
  for (const [id, series] of Object.entries(versions)) {
    const ordered = series.toSorted((a, b) => a.from.localeCompare(b.from))
    const expected = clinical.includes(ordered[0]) ? starts : [starts[0], change]
    assert.deepEqual(ordered.map(r => r.from), expected, id)
    assert.deepEqual(ordered.map(r => r.until), [...expected.slice(1), '2032-09-01'], id)
    assert.equal(new Set(ordered.map(r => r.name)).size, 1, id)
    for (const r of ordered) {
      const historicalOrder = id.endsWith('-spo') ? '83н' : '206н'
      assert.equal(r.order, r.from === change ? '436н' : historicalOrder, id)
    }
  }
})

test('Ссылки на основания указывают на страницу или на заголовок исходной редакции', () => {
  for (const r of rules) {
    const url = new URL(r.url)
    assert.equal(url.protocol, 'https:')
    assert.ok(r.name.trim() && r.job.trim() && r.reference.trim())
    if (r.order === '436н') {
      assert.equal(url.href.split('#')[0], aviation.source.url)
      const section = r.id.endsWith('-spo') ? 'II' : 'I'
      assert.match(r.reference, new RegExp(`^Раздел ${section}, позиция ${positions[r.id]}\\b`))
    }
    if (url.hostname === 'www.garant.ru') {
      assert.equal(r.from, '2023-09-01')
      assert.equal(r.order, '206н')
      assert.match(url.hash, /^#\d+$/)
    } else {
      assert.equal(url.hostname, 'edu.rosminzdrav.ru')
      assert.match(url.hash, /^#page=[1-9]\d*$/)
      assert.equal(url.hash, '#page=' + r.reference.match(/стр\. (\d+)/)[1])
    }
  }
})

test('Публичные данные не содержат полей и идентификаторов локальной выгрузки', () => {
  const data = JSON.stringify(rules)
  assert.doesNotMatch(data, /"uid"|"CatalogRef"|"base_version"|\/Users\/|file:\/\//i)
  assert.doesNotMatch(data, /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i)
})

test('Каждая альтернатива содержит только поддерживаемые условия без повторов', () => {
  const types = new Set(['degree', 'bachelor', 'college', 'residency', 'internship', 'training',
    'equivalent', 'experience', 'retraining'])
  for (const r of rules) {
    const label = `${r.id} ${r.from}`
    assert.ok(r.paths.length, label)
    assert.equal(new Set(r.paths.map(p => JSON.stringify(p))).size, r.paths.length, label)
    for (const path of r.paths) {
      assert.ok(path.length, label)
      for (const c of path) {
        assert.ok(types.has(c.type), label)
        const keys = ['type', 'names']
        if (c.type === 'experience') keys.push('minYearsExclusive')
        if (r.id === 'pharmacy' && r.order === '436н' && c.type === 'degree') keys.push('after')
        assert.deepEqual(Object.keys(c).sort(), keys.sort(), label)
        assert.ok(Array.isArray(c.names) && c.names.length, label)
        assert.ok(c.names.every(n => n && n.trim() === n), label)
        assert.equal(new Set(c.names).size, c.names.length, label)
        if (c.type === 'retraining') assert.deepEqual(c.names, [r.name], label)
      }
    }
  }
})

test('Авиационная медицина согласована с эталонной ячейкой ИИ-модуля', () => {
  const quoted = [...aviation.text.matchAll(/«([^»]+)»/g)].map(m => m[1])
  const updated = quoted.slice(2, -1) // два базовых диплома и целевая переподготовка
  assert.equal(aviation.baseline.length, 5)
  assert.equal(updated.length, 11)
  for (const r of versions.aviation) {
    assert.equal(r.name, aviation.target)
    const isNew = r.from === aviation.source.effective_date
    assert.deepEqual(priorTraining(r), isNew ? updated : aviation.baseline)
    if (isNew) assert.equal(r.url, aviation.source.url + '#page=' + aviation.source.page)
  }
})

test('№ 72н добавил гериатрию в три перечня, № 515н не изменил пути', () => {
  for (const id of new Set(clinical.map(r => r.id))) {
    const [original, amended, prolonged] = versions[id].toSorted((a, b) => a.from.localeCompare(b.from))
    const expected = [...priorTraining(original)]
    if (['cardiology', 'therapy', 'endocrinology'].includes(id)) expected.push('Гериатрия')
    assert.deepEqual(priorTraining(amended), expected, id)
    assert.deepEqual(prolonged.paths, amended.paths, id)
  }
})

test('У врачей стаж свыше трёх лет относится только к отдельной ветви № 436н', () => {
  const exclusions = { allergy: 'Дерматовенерология', neurology: 'Нейрохирургия' }
  for (const r of clinical) {
    const label = `${r.id} ${r.from}`
    const first = ['aviation', 'cardiology', 'allergy', 'geriatrics'].includes(r.id) ? 'residency' : 'training'
    const shapes = [['degree', first], ['degree', 'training', 'retraining']]
    if (r.order === '436н') shapes.push(['equivalent', 'experience', 'retraining'])
    assert.deepEqual(r.paths.map(p => p.map(c => c.type)), shapes, label)
    for (const path of r.paths.slice(0, 2)) {
      assert.deepEqual(path[0].names, ['Лечебное дело', 'Педиатрия'], label)
    }
    assert.deepEqual(r.paths[0][1].names, [r.name], label)
    if (r.order !== '436н') continue
    const [equivalent, experience] = r.paths[2]
    assert.equal(experience.minYearsExclusive, 3, label)
    const names = priorTraining(r)
    if (exclusions[r.id]) assert.ok(names.includes(exclusions[r.id]), label)
    assert.deepEqual(equivalent.names, names.filter(n => n !== exclusions[r.id]), label)
    assert.deepEqual(experience.names, equivalent.names, label)
  }
})

test('У фармацевтов и сестринских специальностей СПО и высшее образование разделены', () => {
  for (const r of care) {
    const shapes = r.paths.map(p => p.map(c => c.type))
    if (r.id === 'pharmacy') {
      assert.deepEqual(shapes, [['degree']])
      assert.equal(r.paths[0][0].after, r.order === '436н' ? '2016-01-01' : undefined)
    }
    if (r.id === 'pharmacy-spo') assert.deepEqual(shapes, [['college']])
    if (r.id === 'nursing') assert.deepEqual(shapes, [['bachelor'], ['degree']])
    if (r.id === 'nursing-spo') {
      assert.deepEqual(shapes, [['college'], ['college', 'retraining']])
      assert.deepEqual(r.paths[1][0].names, ['Лечебное дело', 'Акушерское дело'])
    }
    assert.deepEqual(r.paths[0][0].names, [r.name])
  }
})

test('Сводка сохранённого запуска отражает только проверенную ветвь авиации', async () => {
  const {default: summary} = await import('../src/preview.json', {with: {type: 'json'}})
  const before = priorTraining(versions.aviation.find(r => r.until === change))
  const after = priorTraining(versions.aviation.find(r => r.from === change))
  assert.deepEqual(summary, {
    status: 'unresolved', id: 'aviation', from: change, before: before.length, after: after.length,
    added: after.filter(n => !before.includes(n)), verifiedRules: 1, documentComplete: false,
  })
})
