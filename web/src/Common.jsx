import {useEffect, useRef} from 'react'
import {Plane, HeartPulse, Stethoscope, Brain, Flower2, Activity, Pill, PillBottle, Hospital,
  PersonStanding, ClipboardPlus, Dna, ArrowUpRight, ChevronDown, X, CalendarDays, CircleCheck,
  CircleHelp, Clock3, GraduationCap, ListChecks, BookOpen} from 'lucide-react'
import {status, today} from './routes'

const art = {
  cardiology: [HeartPulse, 'coral'], neurology: [Brain, 'purple'], aviation: [Plane, 'sky'],
  therapy: [Stethoscope, 'mint'], gastro: [Activity, 'orange'], allergy: [Flower2, 'purple'],
  geriatrics: [PersonStanding, 'sky'], endocrinology: [Dna, 'mint'], pharmacy: [PillBottle, 'purple'],
  'pharmacy-spo': [Pill, 'orange'], nursing: [Hospital, 'sky'], 'nursing-spo': [ClipboardPlus, 'mint'],
}

export function Mark({id}) {
  const [Icon, tint] = art[id]
  return <span aria-hidden="true" className={'specialty ' + tint}><Icon size={28} strokeWidth={1.8}/></span>
}

export function Badge({code}) {
  const Icon = {ready: CircleCheck, retrain: ListChecks, study: GraduationCap,
    check: CircleHelp, pending: Clock3, other: BookOpen}[code]
  return <span className={'badge ' + code}><Icon size={15}/>{status[code]}</span>
}

export function Source({rule}) {
  return <a className="source" href={rule.url} target="_blank" rel="noopener noreferrer">
    <BookOpen size={19}/><span>Приказ Минздрава № {rule.order}<small>{rule.reference}</small></span><ArrowUpRight size={17}/>
  </a>
}

export function Select({label, value, onChange, children, disabled=false}) {
  return <span className="select">
    <select aria-label={label} value={value} onChange={e => onChange(e.target.value)} disabled={disabled}>
      {children}
    </select><ChevronDown size={17} aria-hidden="true"/>
  </span>
}

export function DateControl({date, setDate, label='На дату'}) {
  return <label className="date">{label}
    <span><CalendarDays size={16}/><input aria-label={label} type="date" min="2023-09-01" max="2032-08-31"
      value={date} onChange={e=>setDate(e.target.value)} /></span>
  </label>
}

export function NoDates({reset}) {
  return <div className="panel blank"><CalendarDays/><h3>Нет правил на эту дату</h3>
    <p>Выберите дату с 01.09.2023 по 31.08.2032. Для других дат в демо нет данных.</p>
    <button className="text-button" onClick={()=>reset(today())}>Вернуться к сегодняшней дате</button></div>
}

export function Modal({close, children, label}) {
  const ref = useRef()
  useEffect(()=>{
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  },[])
  return <dialog ref={ref} onCancel={close} aria-label={label}
    onClick={e=>{ if(e.target === ref.current) close() }}>
    <div className="sheet"><button className="icon close" onClick={close} aria-label="Закрыть"><X/></button>
      {children}
    </div>
  </dialog>
}
