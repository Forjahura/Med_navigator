import {useId, useLayoutEffect, useRef, useState} from 'react'
import {Bookmark, Apple, Droplets, Plane, HeartPulse, Stethoscope, Brain, Flower2, Activity, Pill, PillBottle, Hospital,
  PersonStanding, ClipboardPlus, Dna, ArrowUpRight, ChevronDown, CircleCheck,
  CircleHelp, Clock3, GraduationCap, ListChecks, BookOpen, Search, Check, X} from 'lucide-react'
import {otherSpecialty, rules, status} from './routes'
import './goal-select.css'
import {findGoals,normalize} from './search.js'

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
const level = rule => rule.level==='spo'?'СПО':'ВО'

export function GoalSelect({value,onChange,...props}) {
  const selected=goals.find(r=>r.id===value)
  const search=text=>findGoals(goals,text).map(({rule,job,role})=>({
    id:rule.id, name:rule.name, level:level(rule), job, role,
  }))
  return <SearchSelect {...props} value={value} display={selected && level(selected)+' · '+selected.name}
    searchOptions={search} placeholder="Специальность или должность" onChange={onChange}/>
}

export function FactSelect({options,placeholder='Найти специальность',...props}) {
  const search=text=>{
    const q=normalize(text)
    if(!q && text.trim()) return []
    const words=q.split(' ')
    const matches=options.filter(n=>words.every(word=>normalize(n).includes(word)))
    if (!matches.length && options.includes(otherSpecialty)) matches.push(otherSpecialty)
    return matches
      .map(name=>({id:name,name,rank:normalize(name)===q?2:normalize(name).startsWith(q)?1:0}))
      .sort((a,b)=>b.rank-a.rank)
  }
  return <SearchSelect {...props} display={props.value} searchOptions={search}
    placeholder={placeholder} allowEmpty simple/>
}

function SearchSelect({value,display,searchOptions,placeholder,onChange,label,invalid=false,allowEmpty=false,simple=false}) {
  const listId = useId()
  const input = useRef(null)
  const popup = useRef(null)
  // A draft never changes the route until the user confirms an option.
  const [query, setQuery] = useState(null)
  const [index, setIndex] = useState(-1)
  const open = query!==null
  const options = open ? searchOptions(query) : []
  const active = options[index]

  function search(text) {
    setQuery(text)
    setIndex(text ? 0 : searchOptions(text).findIndex(r=>r.id===value))
  }
  function choose(id) {
    setQuery(null)
    onChange(id,options.find(o=>o.id===id)?.role || '')
    input.current.focus({preventScroll:true})
    setQuery(null)
  }
  function keyDown(e) {
    if (e.nativeEvent.isComposing) return
    if (e.key==='Escape' && open) setQuery(null)
    else if (e.key==='Enter' && active) choose(active.id)
    else if (e.key==='ArrowDown' || e.key==='ArrowUp') {
      if (!open) search('')
      else if (e.key==='ArrowDown') setIndex(Math.min(options.length-1,index+1))
      else setIndex(index<0 ? options.length-1 : Math.max(0,index-1))
    } else if (open && e.key==='Home') setIndex(0)
    else if (open && e.key==='End') setIndex(options.length-1)
    else return
    e.preventDefault()
  }

  useLayoutEffect(()=>{
    if (!open) return
    const view = window.visualViewport
    function place() {
      const {top,bottom} = input.current.getBoundingClientRect()
      const above = top-(view?.offsetTop || 0)
      const below = (view?.height || window.innerHeight)-above-(bottom-top)
      const up = below<300 && above>below
      popup.current.toggleAttribute('data-up',up)
      popup.current.style.maxHeight = Math.max(120,Math.min(330,(up?above:below)-16))+'px'
    }
    place()
    view?.addEventListener('resize',place)
    return ()=>view?.removeEventListener('resize',place)
  },[open])
  useLayoutEffect(()=>{
    if (active) popup.current.querySelector('[data-active]')?.scrollIntoView({block:'nearest'})
  },[query,index,active?.id])

  return <div className={simple?'goal-select fact-select':'goal-select'}>
    <Search size={17} aria-hidden="true"/>
    <input ref={input} role="combobox" aria-label={label} aria-invalid={invalid || undefined}
      aria-expanded={open} aria-controls={open?listId:undefined} aria-autocomplete="list"
      aria-activedescendant={active?listId+'-'+index:undefined}
      autoComplete="off" placeholder={placeholder}
      value={query ?? (display || '')}
      onFocus={()=>search('')} onClick={()=>!open && search('')} onBlur={()=>setQuery(null)}
      onChange={e=>search(open ? e.target.value : e.nativeEvent.data || '')} onKeyDown={keyDown}/>
    {allowEmpty && value && !query ?
      <button type="button" aria-label={simple?'Очистить поле «'+label+'»':'Очистить цель'} onMouseDown={e=>e.preventDefault()} onClick={()=>{choose('');search('');setIndex(-1)}}><X size={17}/></button> :
      <ChevronDown size={17} aria-hidden="true"/>}
    {open && <div className="goal-popup" ref={popup} onMouseDown={e=>e.preventDefault()}>
      {options.length>0 && <div className="match-count" role="status">Найдено {options.length}</div>}
      <div id={listId} role="listbox" aria-label={label}>
        {options.map((r,i)=><div key={r.id} role="option" id={listId+'-'+i}
          aria-selected={value===r.id} data-active={i===index || undefined} onClick={()=>choose(r.id)}>
          {r.level && <span className="goal-level">{r.level}</span>}
          <span>{r.name}{r.job && <small>{r.job}</small>}</span>
          {value===r.id && <Check size={16} aria-hidden="true"/>}
        </div>)}
      </div>
      {!options.length && <div role="status">Ничего не найдено. Попробуйте другое название.</div>}
    </div>}
  </div>
}

export function Save({rule, saved, toggle, job=rule.job, role=''}) {
  const key=rule.id+role
  const active = saved.includes(key)
  const label = (active?'Убрать из сохранённых':'Сохранить') + ' · ' + rule.name + ' · ' + job
  return <button className={'icon save '+(active?'active':'')} aria-label={label} title={label}
    aria-pressed={active} onClick={()=>toggle(key)}><Bookmark size={19} fill={active?'currentColor':'none'}/></button>
}
