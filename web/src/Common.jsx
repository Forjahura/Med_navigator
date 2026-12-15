import {Apple, Droplets, Plane, HeartPulse, Stethoscope, Brain, Flower2, Activity, Pill, PillBottle, Hospital,
  PersonStanding, ClipboardPlus, Dna, ArrowUpRight, ChevronDown, CircleCheck,
  CircleHelp, Clock3, GraduationCap, ListChecks, BookOpen} from 'lucide-react'
import {rules, status} from './routes'

const art = {
  dietetics: [Apple, 'mint'], nephrology: [Droplets, 'sky'],
  cardiology: [HeartPulse, 'coral'], neurology: [Brain, 'purple'], aviation: [Plane, 'sky'],
  therapy: [Stethoscope, 'mint'], gastro: [Activity, 'orange'], allergy: [Flower2, 'purple'],
  geriatrics: [PersonStanding, 'sky'], endocrinology: [Dna, 'mint'], pharmacy: [PillBottle, 'purple'],
  'pharmacy-spo': [Pill, 'orange'], nursing: [Hospital, 'sky'], 'nursing-spo': [ClipboardPlus, 'mint'],
}

export function Mark({id}) {
  const [Icon, tint] = art[id] ?? [Stethoscope, 'mint']
  return <span aria-hidden="true" className={'specialty ' + tint}><Icon size={28} strokeWidth={1.8}/></span>
}

export function Badge({code, children}) {
  const Icon = {ready: CircleCheck, retrain: ListChecks, study: GraduationCap,
    short: Clock3, check: CircleHelp, pending: Clock3, other: BookOpen}[code]
  return <span className={'badge ' + code}><Icon size={15}/>{children || status[code]}</span>
}

export function Source({rule}) {
  return <a className="source" href={rule.url} target="_blank" rel="noopener noreferrer">
    <BookOpen size={19}/><span>Приказ Минздрава № {rule.order}<small>{rule.reference}</small></span><ArrowUpRight size={17}/>
  </a>
}

export function Select({label, value, onChange, children, invalid=false}) {
  return <span className="select">
    <select aria-label={label} aria-invalid={invalid || undefined} value={value} onChange={e => onChange(e.target.value)}>
      {children}
    </select><ChevronDown size={17} aria-hidden="true"/>
  </span>
}

const goals = [...rules].sort((a,b)=>a.name.localeCompare(b.name,'ru'))

export function GoalSelect({allowEmpty, ...props}) {
  return <Select {...props}>
    {allowEmpty && <option value="">Выберите специальность или должность</option>}
    {goals.map(r=><option key={r.id} value={r.id}>{r.name} · {r.job}</option>)}
  </Select>
}
