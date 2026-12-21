import entries from './rules.json' with {type:'json'}
import {isDate, shortDate} from './plannerDates.js'

// These role groups from section I of the atlas have additional restrictions.
// A job match can explain a review, but never clears the review automatically.
const withHeads = names => [...names, ...names.map(n=>'Заведующий подразделением — '+n.toLowerCase())]
const laboratory = ['Врач-бактериолог','Врач-вирусолог','Врач-клинический миколог',
  'Врач-лабораторный миколог','Врач-паразитолог']
const biology = withHeads([...laboratory, 'Биолог','Врач-генетик','Врач-дезинфектолог',
  'Врач клинической лабораторной диагностики','Врач-лаборант','Врач-лабораторный генетик',
  'Врач по санитарно-гигиеническим лабораторным исследованиям','Химик-эксперт медицинской организации'])
const roles = {
  4:biology,
  21:['Врач-детский онколог','Врач-гематолог'],
  28:withHeads(['Инструктор-методист по лечебной физкультуре']),
  29:withHeads(['Врач клинической лабораторной диагностики']),
  40:biology,
  43:withHeads(['Зоолог','Биолог','Энтомолог']),
  46:withHeads(laboratory),
  47:[...withHeads(['Медицинский психолог']),'Врач-психиатр','Врач-психиатр участковый',
    'Врач-психиатр детский','Врач-психиатр детский участковый','Врач-психиатр подростковый',
    'Врач-психиатр подростковый участковый','Врач-психиатр-нарколог','Врач-психиатр-нарколог участковый',
    'Врач-психотерапевт','Врач-судебно-психиатрический эксперт','Врач-сексолог'],
  48:withHeads(['Медицинский физик','Эксперт-физик по контролю за источниками ионизирующих и неионизирующих излучений']),
  49:withHeads(['Эмбриолог']),
  77:withHeads(['Врач-радиолог']),
  93:withHeads(['Врач-судебно-медицинский эксперт','Судебный эксперт (эксперт-биолог, эксперт-биохимик, эксперт-генетик, эксперт-химик)']),
  106:['Провизор-технолог'],
  107:['Провизор-аналитик'],
}
export const additionalExperienceNames = [...new Set(Object.values(roles).flat())]
const reviewGroups = new Map()
for (const rule of entries) {
  if (rule.level!=='vo' || !roles[rule.pos]) continue
  for (const step of rule.paths.flat()) {
    if (step.type==='review' && /стаж/i.test(step.names[0])) {
      reviewGroups.set(step.names[0], {names:roles[rule.pos], checkGap:![21,77].includes(rule.pos)})
    }
  }
}

const validMonths = n => Number.isInteger(n) && n>=0 && n<=1200
export function isExperienceRecord(f) {
  if (f.start===undefined) return !f.date && (f.months===undefined || validMonths(f.months))
  return f.months===undefined && (f.start==='' || isDate(f.start)) &&
    (f.date===undefined || f.date==='' || isDate(f.date))
}

export function experienceIssues(f,i,day) {
  const issues = {}
  if (f.start!==undefined) {
    if (!isDate(f.start) || f.start>day) issues['start'+i]='Укажите дату начала не позже сегодняшнего дня.'
    if (f.date && (!isDate(f.date) || f.date>day || f.date<f.start)) {
      issues['date'+i]='Окончание должно быть между началом работы и сегодняшним днём.'
    }
  } else if (f.months!==undefined && !validMonths(f.months)) {
    issues['months'+i]='Укажите целое число месяцев от 0 до 1200.'
  }
  return issues
}

export function experienceLabel(f) {
  if (f.start) return 'Стаж · '+shortDate(f.start)+' — '+(f.date?shortDate(f.date):'сейчас')
  return f.months===undefined?'Стаж не указан':'Стаж · '+f.months+' мес.'
}

// Calendar anniversaries use the last valid day of the destination month.
function afterMonths(iso,count) {
  const [year,month,day] = iso.split('-').map(Number)
  const last = new Date(Date.UTC(year,month+count,0)).getUTCDate()
  return new Date(Date.UTC(year,month-1+count,Math.min(day,last))).toISOString().slice(0,10)
}

// End is a boundary, as in the simulator. Merge overlapping and touching intervals.
function periods(records,day) {
  const ranges = []
  const dated = records.filter(f=>f.start && f.start<=day && (!f.date || f.date>=f.start) && isExperienceRecord(f))
  for (const fact of dated.sort((a,b)=>a.start.localeCompare(b.start))) {
    const last = ranges.at(-1)
    const end = fact.date && fact.date<day ? fact.date : day
    if (!last || last.end<fact.start) ranges.push({start:fact.start,end,fact})
    else if (end>last.end) last.end=end
  }
  return ranges
}

function reviewReason(group,records,day) {
  const ranges = periods(records,day)
  if (group.checkGap) {
    const gap = ranges.find((r,i)=>afterMonths(r.end,60)<=(ranges[i+1]?.start || day))
    if (gap) return 'С '+shortDate(gap.end)+' по анкете есть перерыв не менее пяти лет. Проверьте периоды и должности по приказу.'
  }
  return 'Сверьте точное название должности и периоды работы с условиями этой строки.'
}

function assessProfile(condition,records,day) {
  const required = condition.minMonths ?? 12*(condition.minYears ?? condition.minYearsExclusive)
  const strict = condition.minYearsExclusive!==undefined
  const enough = (value,limit) => strict ? value>limit : value>=limit
  const dated = periods(records,day)
  const range = dated.find(r=>enough(r.end,afterMonths(r.start,required)))
  if (range) {
    const reason = 'Учтён период с '+shortDate(range.start)+' по '+shortDate(range.end)+'.'
    return {fact:range.fact,state:'done',reason}
  }
  const months = records.filter(f=>validMonths(f.months) && isExperienceRecord(f))
  const full = months.find(f=>enough(f.months,required))
  if (full) return {fact:full,state:'done'}
  // The monthly field represents a total, not an extra non-overlapping interval.
  if (dated.length>1 || (dated.length && months.length)) {
    return {fact:records[0],state:'unknown',reason:'Сверьте раздельные периоды и укажите общий стаж в месяцах без двойного учёта.'}
  }
  const fact = dated[0]?.fact || months[0]
  if (!fact) return {fact:records[0],state:'unknown'}
  if (strict && dated.length && dated[0].end===afterMonths(dated[0].start,required)) {
    return {fact,state:'short',reason:'Ровно три года. Для этого варианта нужно более трёх лет.'}
  }
  return {fact,state:'short'}
}

export function assessExperience(condition,facts,day) {
  const group = condition.type==='review' && reviewGroups.get(condition.names[0])
  if (!group && condition.type!=='experience') return null
  const profiles = new Map()
  for (const f of facts) {
    if (f.type!=='experience' || !(group || condition).names.includes(f.name)) continue
    if (!profiles.has(f.name)) profiles.set(f.name,[])
    profiles.get(f.name).push(f)
  }
  if (group) {
    const matched = [...profiles.values()].flat()
    const reason = matched.length ? reviewReason(group,matched,day) : undefined
    return {...condition,state:'manual',reason,workNames:group.names,workFact:matched[0]}
  }
  const results = [...profiles.values()].map(records=>assessProfile(condition,records,day))
  const best = results.find(s=>s.state==='done') || results.find(s=>s.state==='short') || results[0]
  return {...condition,...(best || {state:'missing'})}
}
