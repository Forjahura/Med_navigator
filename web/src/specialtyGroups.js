import education from './education.json' with {type:'json'}

// Only the residency itself carries this code. Never infer an internship or
// a retraining course's classification from a similarly named residency.
const codes = new Map(education.filter(e=>e.type==='residency')
  .map(e=>[e.name,e.reference.match(/\b(\d{2})\.08\.\d{2}\b/)?.[1]]))
export function resolveGroup(condition, facts) {
  const groups=condition.residencyGroups
  if (!groups) return condition
  const names=[...new Set(facts.filter(f=>f.type==='residency' && groups.includes(codes.get(f.name))).map(f=>f.name))]
  if(!names.length) return condition
  return {type:'residency',names,groupLabel:condition.names[0],
    source:{name:'Группы специальностей ординатуры',reference:'Приложение № 6 к приказу № 1061',
      url:'https://base.garant.ru/70480868/7dede6ac8f25be619ed07c17ed1c62c9/'}}
}
