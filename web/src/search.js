export const normalize = text => text.toLowerCase().replaceAll('ё','е').replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const titles = new Map()
function key(name) {
  if(!titles.has(name)) titles.set(name, normalize(name))
  return titles.get(name)
}
export function findGoals(rules, query) {
  const phraseKey=normalize(query)
  if (!phraseKey && query.trim()) return []
  const terms=phraseKey.split(' ')
  const level=terms.find(word=>word==='во' || word==='спо')
  const words=terms.filter(word=>word!==level)
  const phrase=words.join(' ')
  const matches=[]
  for(const rule of rules) {
    if(level && (rule.level==='spo')!==(level==='спо')) continue
    const name=key(rule.name)
    const byName=words.every(word=>name.includes(word))
    // A role is encoded by its position in the original (unsorted) list.
    const job=byName ? rule.job : rule.jobs.find(j=>key(j)===phrase) ||
      rule.jobs.find(j=>key(j).startsWith(phrase)) ||
      rule.jobs.find(j=>words.every(word=>name.includes(word) || key(j).includes(word)))
    if(!job) continue
    const match=byName ? name : key(job)
    const rank=match===phrase?3:match.startsWith(phrase)?2:byName?1:0
    matches.push({rule,job,role:byName?'':'/'+(rule.jobs.indexOf(job)+1),rank})
  }
  return matches.sort((a,b)=>b.rank-a.rank||a.rule.name.localeCompare(b.rule.name,'ru'))
}
