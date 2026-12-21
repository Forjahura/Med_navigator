import {useEffect, useState} from 'react'
import {ArrowRight, Check, ChevronDown, GraduationCap, Info, Plus, RotateCcw, Signpost,
  Sparkles, Target, Trash2} from 'lucide-react'
import {FactSelect, GoalSelect, Select} from './Common'
import {needsHours, optionsFor, rules, total, types, today} from './routes'
import {completionLabel} from './clarification'
import {baseTypes, blank, changeType, clinicalDegree, entered, exampleFor, hasDate, recordTypes, validate} from './journey'
import './experience.css'

const modes = [
  ['education',Signpost,'Подобрать направления','Узнать, куда я могу пойти с моим образованием.'],
  ['target',Target,'У меня есть цель','Посмотреть, как получить конкретную специальность.'],
]

function ErrorText({message}) {
  return message ? <small className="error" role="alert">{message}</small> : null
}

function ModeChoice({model, update, error, prompt}) {
  const selected=rules.find(r=>r.id===model.goal)
  return <section className="choices" aria-labelledby="question">
    <h2 id="question">С чего начнём?</h2>
    <div role="radiogroup" aria-labelledby="question" className="mode-options">
      {modes.map(([id,Icon,label,description])=>
        <label key={id} className={'choice '+id}>
          <input type="radio" name="mode" value={id} checked={model.mode===id}
            onChange={()=>update({mode:id})}/>
          <span className="choice-art"><Icon size={28} strokeWidth={1.85}/></span>
          <span><strong>{label}</strong><small>{description}</small></span>
          <span className="radio"><Check size={14} strokeWidth={3}/></span>
        </label>)}
    </div>
    {model.mode==='target' && <div className="field goal-field" data-field="goal">
      Моя цель
      {prompt && <small className="field-prompt">{prompt.text}</small>}
      <GoalSelect allowEmpty label="Моя цель" value={model.goal} onChange={(goal,role)=>update({goal,role})} invalid={!!error}/>
      {model.goal && <small>{selected?.closed ? 'Приём на должности прекращён. Доступна справка.' : selected?.jobs[Number(model.role?.slice(1))-1] || selected?.job}</small>}
      <ErrorText message={error}/>
    </div>}
  </section>
}

function Experience({fact:f,index:i,edit,errors}) {
  const byDate = f.start!==undefined
  const change = dates => {
    if (dates!==byDate) edit({type:f.type,name:f.name,...(dates?{start:''}:{})})
  }
  return <div className="work-period">
    <div role="group" aria-label={'Как указать стаж '+i} className="period-mode">
      <button type="button" aria-pressed={!byDate} onClick={()=>change(false)}>В месяцах</button>
      <button type="button" aria-pressed={byDate} onClick={()=>change(true)}>По датам</button>
    </div>
    {byDate ? <>
      <div className="work-dates">
        <label className="field" data-field={'start'+i}>Начало работы
          <input type="date" max={today()} value={f.start} aria-invalid={!!errors['start'+i]}
            onChange={e=>edit({...f,start:e.target.value})}/>
          <ErrorText message={errors['start'+i]}/>
        </label>
        <label className="field" data-field={'date'+i}>Окончание работы
          <input type="date" max={today()} min={f.start || undefined} value={f.date || ''} aria-invalid={!!errors['date'+i]}
            onChange={e=>edit({...f,date:e.target.value})}/>
          <ErrorText message={errors['date'+i]}/>
        </label>
      </div>
      <small>Если продолжаете работать, оставьте окончание пустым. Для другого периода добавьте ещё одну запись о стаже.</small>
    </> : <label className="field" data-field={'months'+i}>Полных месяцев работы
      <input type="number" min="0" max="1200" step="1" placeholder="Например, 48" value={f.months ?? ''}
        aria-invalid={!!errors['months'+i]}
        onChange={e=>edit({...f,months:e.target.value===''?undefined:Number(e.target.value)})}/>
      <ErrorText message={errors['months'+i]}/>
      <small>Укажите общий стаж по этому профилю. Если важны отдельные дни, выберите «По датам».</small>
    </label>}
  </div>
}

function StudyDate({fact:f,index:i,edit,errors,requested}) {
  const dated = hasDate(f)
  const field = <label className="field extra-input" data-field={'date'+i}>
    {f.inProgress?'Ожидаемая дата окончания':requested?completionLabel(f):'Дата окончания программы'}
    <input type="date" max={f.inProgress?undefined:today()} min={f.inProgress?today():undefined}
      value={f.date || ''} aria-invalid={!!errors['date'+i]} onChange={e=>edit({...f,date:e.target.value})}/>
    <ErrorText message={errors['date'+i]}/>
    {requested && !f.inProgress && !f.date && <small>Для будущей даты отметьте «Ещё учусь».</small>}
    {!requested && dated && !f.date && <small>Без даты мы покажем, какое условие нужно проверить.</small>}
  </label>
  if (dated || requested) return field
  return <details className="optional-date" open={!!(f.date || errors['date'+i])}>
    <summary>{f.inProgress?'Планируемое окончание':'Дата окончания'} · необязательно</summary>
    {field}
  </details>
}

function Fact({fact:f, index:i, choices, edit, remove, errors, prompt}) {
  const study = f.type!=='experience'
  const names=optionsFor(f.type)
  const suggestions=prompt?.choices?.filter(name=>names.includes(name))
  const typeLabel = i ? 'Вид подготовки' : 'Уровень образования'
  const nameLabel = f.type==='experience'?'Специальность или должность':'Специальность'
  return <div className={'record'+(i?' extra':'')} data-clarify={prompt?.field}>
    {prompt && <div className="field-prompt" id="clarify-note">
      <strong>{prompt.goalName}</strong>
      <span>{prompt.text}</span>
    </div>}
    <div className="record-fields">
      <div className="field">{typeLabel}
        <Select label={typeLabel+(i?' '+i:'')} value={f.type} onChange={type=>edit(changeType(f,type))}>
          {choices.map(type=><option key={type} value={type}>{type==='college'?'Среднее профессиональное (СПО)':types[type]}</option>)}
        </Select>
      </div>
      <div className="field" data-field={'name'+i}>
        <div className="row">{nameLabel}
          {study && f.name && <label className="checkbox"><input type="checkbox" checked={!!f.inProgress}
            onChange={e=>edit({...f, inProgress:e.target.checked, date:undefined})}/>Ещё учусь</label>}
        </div>
        <FactSelect label={nameLabel+(i?' '+i:'')} value={f.name} invalid={!!errors['name'+i]}
          placeholder={f.type==='experience'?'Профиль или должность':undefined}
          options={suggestions?.length ? suggestions : names}
          onChange={name=>{if (name!==f.name) edit(f.type==='experience'?{...f,name}:{type:f.type,name,inProgress:!!name && f.inProgress})}}/>
        <ErrorText message={errors['name'+i]}/>
      </div>
      {i>0 && <button className="icon trash" aria-label={'Удалить запись '+i} onClick={remove}><Trash2 size={17}/></button>}
    </div>
    {study && f.name && <StudyDate fact={f} index={i} edit={edit} errors={errors} requested={prompt?.field==='date'}/>}
    {needsHours(f) && <label className="field extra-input" data-field={'hours'+i}>Объём программы, акад. ч
      <input type="number" min="1" step="1" placeholder={f.inProgress?'Полный объём курса':'По документу об обучении'} value={f.hours ?? ''}
        aria-invalid={!!errors['hours'+i]} onChange={e=>edit({...f,hours:e.target.value===''?undefined:Number(e.target.value)})}/>
      <ErrorText message={errors['hours'+i]}/>
      {!f.hours && <small>Для некоторых маршрутов приказ устанавливает минимум часов.</small>}
    </label>}
    {f.type==='experience' && <Experience fact={f} index={i} edit={edit} errors={errors}/>}
  </div>
}

function AddRecord({facts, choices, add}) {
  const showMedical = facts.some(clinicalDegree) || (facts[0].type==='degree' && !facts[0].name)
  const quick = showMedical ? ['residency','internship','retraining','experience'] : ['degree','college','retraining','experience']
  return <div className="add-record">
    <span>Добавить к анкете</span>
    <div className="add-options">
      {quick.map(type=><button key={type} onClick={()=>add(type)}><Plus size={15}/>{types[type]}</button>)}
      <label className="more-records">Ещё <ChevronDown size={14}/>
        <select aria-label="Добавить образование или стаж" value="" onChange={e=>add(e.target.value)}>
          <option disabled value="">Вид записи</option>
          {choices.filter(type=>!quick.includes(type)).map(type=><option key={type} value={type}>{types[type]}</option>)}
        </select>
      </label>
    </div>
  </div>
}

function focusField(key) {
  const field=document.querySelector('[data-field="'+key+'"]')
  const input=field?.querySelector('select,input:not([type=checkbox])')
  if (!input) return
  const details=field.closest('details')
  if (details) details.open=true
  if (field.closest('[data-clarify]')) input.setAttribute('aria-describedby','clarify-note')
  field.scrollIntoView({block:'center'})
  input.focus({preventScroll:true})
}

export default function Profile({model, change, build, request}) {
  const [tried, setTried]=useState(false)
  const {facts,mode,goal}=model
  const [prompt,setPrompt]=useState(()=>request && {...request,goalName:rules.find(r=>r.id===goal)?.name})
  const [draft,setDraft]=useState(request?.draft)
  useEffect(()=>{
    if (!request) return
    const frame=requestAnimationFrame(()=>focusField(request.field+(request.index ?? '')))
    return ()=>cancelAnimationFrame(frame)
  },[])
  const clearPrompt=()=>{setPrompt(null); setDraft(null)}
  function update(patch) {
    if ('goal' in patch || 'mode' in patch) clearPrompt()
    change({...model,...patch,...(patch.facts?{migrated:false}:{})})
  }
  function add(fact) {
    clearPrompt()
    update({facts:[...facts,fact]})
  }
  function editDraft(next) {
    // Opening a suggestion alone must never create a diploma or a work record.
    if (!next.name || (next.name===draft.name && !next.date && !next.start &&
        next.months===undefined && !next.inProgress && !next.hours)) {
      setDraft(next)
      return
    }
    setDraft(null)
    setPrompt({...prompt,choices:undefined})
    update({facts:[...facts,next]})
  }
  const hasFacts = !!entered(facts).length || facts.length>1
  const errors = tried ? validate(model) : {}
  function submit() {
    const first = Object.keys(validate(model))[0]
    if (first) {
      setTried(true)
      requestAnimationFrame(()=>focusField(first))
      return
    }
    setTried(false)
    const origin=request?.goal===goal?request.origin:'goal'
    build(mode==='target'?origin+'/'+goal+(model.role || ''):'map')
  }
  function toggleExample() {
    setTried(false)
    clearPrompt()
    if(hasFacts) update({facts:blank().facts})
    else update({facts:exampleFor(model),goal:goal || (mode==='target'?'cardiology':'')})
  }
  return <div className="setup">
    <ModeChoice {...{model,update}} error={errors.goal} prompt={prompt?.field==='goal'?prompt:null}/>
    <section className="panel education-input">
      <div className="row form-head">
        <h2><GraduationCap size={24}/>Моё образование</h2>
        <button className="text-button" onClick={toggleExample}>
          {hasFacts?<><RotateCcw size={15}/>Очистить</>:<><Sparkles size={16}/>Заполнить пример</>}
        </button>
      </div>
      {mode==='target' && !hasFacts && <p className="optional">Можно оставить анкету пустой и посмотреть все требования к цели.</p>}
      {model.migrated && <p className="field-prompt">Уточните уровень и специальность по диплому. Переподготовку и повышение квалификации теперь нужно указать отдельными записями.</p>}
      {(draft?[...facts,draft]:facts).map((fact,i)=><Fact key={i} index={i} {...{fact,errors}}
        prompt={prompt?.index===i?prompt:null}
        choices={!i?baseTypes:recordTypes}
        edit={fact===draft?editDraft:next=>{
          if (prompt?.index===i && (next.type!==fact.type || next.name!==fact.name)) clearPrompt()
          update({facts:facts.map((old,j)=>j===i?next:old)})
        }}
        remove={fact===draft?clearPrompt:()=>{clearPrompt(); update({facts:facts.filter((_,j)=>j!==i)})}}/>)}
      <AddRecord facts={facts} choices={recordTypes} add={type=>add({type,name:''})}/>
      <div className="form-bottom">
        <button className="primary build" onClick={submit}>{mode==='target'?'Показать маршрут':'Показать направления'}<ArrowRight size={19}/></button>
      </div>
    </section>
    <p className="scope"><Info size={16}/>В базе {total} направлений по приказу № 436н. Допуск к работе проверяется отдельно.</p>
  </div>
}
