import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import entries from '../src/rules.json' with {type:'json'}
import {jobRestriction} from '../src/jobRules.js'

// Read only the data embedded in the reference document, never its scripts.
const html = readFileSync(new URL('../../docs/atlas-436n.html', import.meta.url), 'utf8')
const atlas = JSON.parse(html.match(/<script id="data" type="application\/json">([\s\S]+?)<\/script>/)[1])

// The navigator uses short titles. Ignore punctuation and the spelling of
// «передачи» in the atlas, but retain the specialty and job qualifiers.
function titleKey(title) {
  return title.toLowerCase().replaceAll('ё', 'е')
    .replace('структурного подразделения (отдела, отделения, лаборатории, кабинета, отряда и другое) медицинской организации', 'подразделения')
    .replace('передачи их', 'передаче их')
    .replace(/[\s,()-]/g, '')
}

// II.22·1 groups several staff titles in parentheses after a single post.
// The atlas also splits the last title of the first group onto its own line.
function separatePosts(row) {
  if (row.id !== 'II.22·1') return row.jobs
  return row.jobs.flatMap(job => {
    if (job === 'медицинская сестра (медицинский брат)') {
      return ['заведующий фельдшерско-акушерским пунктом - ' + job]
    }
    const group = job.match(/^(заведующий .+ - )фельдшер \((.+)$/)
    return group ? [group[1] + 'фельдшер', group[1] + group[2]] : [job]
  })
}

test('Каждая должность и оговорка относится к своей строке атласа № 436н', () => {
  const byPosition = new Map(entries.map(r => [(r.level === 'vo' ? 'I.' : 'II.') + r.pos, r]))
  assert.equal(byPosition.size, 155)
  let variants = 0, conditions = 0, restrictions = 0
  for (const position of atlas) {
    const rule = byPosition.get(position.id)
    assert.equal(rule?.name, position.name, position.id)
    assert.equal(rule.paths.length, position.rows.length, position.id)
    byPosition.delete(position.id)
    for (const [index, row] of position.rows.entries()) {
      assert.equal(row.id, position.id + '·' + (index + 1))
      assert.equal(rule.paths[index].length, row.cs.length, row.id)
      variants++
      conditions += row.cs.length
      const expected = new Map()
      for (const title of separatePosts(row)) {
        const stop = title.match(/\(прием на данную должность не осуществляется с 1 сентября (\d{4}) г\.\)/)
        if (stop) {
          const until = stop[1] + '-09-01'
          // Closed titles are absent unless the whole entry is reference only.
          if (!rule.closed && until <= rule.from) continue
          if (!rule.closed) assert.equal(rule.until, until, row.id)
        }
        const job = title.split(/ \((?:для лиц,|наименование должности |прием на данную )/)[0]
        const limited = /\(для лиц,|\(для оказания|\(наименование должности/.test(title)
        if (limited) restrictions++
        expected.set(titleKey(job), limited || Boolean(stop && rule.closed))
      }
      const jobs = rule.pathJobs?.[index] ?? rule.jobs
      const actual = new Map(jobs.map(job => [titleKey(job), Boolean(jobRestriction(rule, job))]))
      assert.equal(actual.size, jobs.length, row.id)
      assert.deepEqual(actual, expected, row.id)
    }
  }
  assert.equal(byPosition.size, 0)
  assert.equal(variants, 413)
  assert.equal(conditions, 1004)
  assert.equal(restrictions, 109)
})
