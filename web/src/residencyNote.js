import {isDate} from './plannerDates.js'

const training = step => step.type==='residency' || step.type==='training'
const list = new Intl.ListFormat('ru')
const quote = name => '«'+name+'»'

// Check every alternative for the selected job, including unselected paths.
// A matching document can need a date check or a different prerequisite.
// In those cases the profile itself is not the reason the route is incomplete.
export function residencyNote(rule, facts) {
  const best=rule.paths[0]
  const missing=best?.steps.find(s=>training(s) && s.state==='missing')
  if (rule.closed || !missing || best.steps[0].state!=='done') return null
  const completed=[...new Set(facts.filter(f=>f.type==='residency' && f.name && !f.inProgress &&
    (!f.date || (isDate(f.date) && f.date<=rule.day))).map(f=>f.name))]
  if (!completed.length) return null
  if (rule.paths.some(p=>p.steps[0].fact && p.steps.some(s=>training(s) && s.fact))) return null
  const rows=rule.paths.filter(p=>p.steps[0].state==='done')

  const many=completed.length>1
  const subject=(many?'Ординатуры ':'Ординатура ')+list.format(completed.map(quote))
  // Only an explicit condition for the final retraining is an entry profile.
  // An earlier residency inserted to obtain another certificate does not count.
  const prior=rows.flatMap(({steps})=>{
    const last=steps.at(-1)
    if (last.type!=='retraining' || !last.names.includes(rule.name)) return []
    const requirements=steps.slice(1,-1)
    if (requirements.some(s=>s.type==='retraining')) return []
    return requirements.filter(s=>s.residencyGroups || training(s))
  })
  const group=prior.find(s=>s.residencyGroups)
  if (group) {
    const requirement=group.names[0]
    const message=subject+(many?' не зачтены':' не зачтена')+' автоматически. Для зачёта нужна '+
      requirement[0].toLowerCase()+requirement.slice(1)+'.'
    return {message,names:[]}
  }
  const names=[...new Set(prior.flatMap(s=>s.names))]
  if (names.length>1) {
    const message=subject+(many?' не входят':' не входит')+' в перечень оснований для переподготовки по специальности '+
      quote(rule.name)+' с вашим дипломом.'
    return {message,names,label:'Профили ординатуры для переподготовки'}
  }
  const step=prior[0] ?? missing
  const kind=step.type==='training'?'интернатура или ординатура':'ординатура'
  const profiles=step.names.map(quote).join(' или ')
  const message=subject+(many?' не подходят':' не подходит')+' для этого пути.'+
    (prior.length?' Для переподготовки':' По приказу')+' нужна '+kind+' по специальности '+profiles+'.'
  return {message,names:[]}
}
