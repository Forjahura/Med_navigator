import {useState} from 'react'
import {ArrowRight, Check, ChevronDown, GraduationCap, Info, Plus, RotateCcw, Signpost,
  Sparkles, Target, Trash2} from 'lucide-react'
import {DateControl, Select} from './Common'
import {atDate, optionsFor, types, today} from './routes'
import {baseTypes, blank, changeType, clinicalDegree, entered, exampleFor, hasDate, recordTypes, validate} from './journey'

const modes = [
  ['education',Signpost,'Подобрать направления','Узнать, куда я могу пойти с моим образованием.'],
  ['target',Target,'У меня есть цель','Посмотреть, как получить конкретную специальность.'],
]

function ErrorText({message}) {
  return message ? <small className="error" role="alert">{message}</small> : null
}

function ModeChoice({model, update, error}) {
  const rules = atDate(model.date)
  const options = rules.length ? rules : atDate(today())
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
      <Select label="Моя цель" value={model.goal} onChange={goal=>update({goal})} invalid={!!error}>
        <option value="">Выберите специальность или должность</option>
        {options.sort((a,b)=>a.name.localeCompare(b.name,'ru')).map(r=>
          <option key={r.id} value={r.id}>{r.name} · {r.job}</option>)}
      </Select>
      {model.goal && <small>{options.find(r=>r.id===model.goal)?.job}</small>}
      <ErrorText message={error}/>
    </div>}
  </section>
}

function Fact({fact:f, index:i, choices, edit, remove, errors, date}) {
  const study = !['equivalent','experience'].includes(f.type)
  const typeLabel = i ? 'Вид подготовки' : 'Уровень образования'
  const nameLabel = f.type==='experience'?'Специальность по стажу':'Специальность'
  return <div className={'record'+(i?' extra':'')}>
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
        <Select label={nameLabel+(i?' '+i:'')} value={f.name} invalid={!!errors['name'+i]}
          onChange={name=>edit({type:f.type,name,inProgress:!!name && f.inProgress})}>
          <option value="">Выберите специальность</option>
          {optionsFor(f.type).map(n=><option key={n}>{n}</option>)}
        </Select>
        <ErrorText message={errors['name'+i]}/>
      </div>
      {i>0 && <button className="icon trash" aria-label={'Удалить запись '+i} onClick={remove}><Trash2 size={17}/></button>}
    </div>
    {f.type==='equivalent' && <small>Укажите профиль, по которому высшее и дополнительное профессиональное образование соответствуют требованиям.</small>}
    {hasDate(f) && (date>='2026-09-01' || f.date) &&
      <label className="field extra-input" data-field={'date'+i}>Дата окончания специалитета
        <input type="date" max={today()} value={f.date || ''} onChange={e=>edit({...f,date:e.target.value})}/>
        <ErrorText message={errors['date'+i]}/>
        {!f.date && <small>Без даты мы покажем, какое условие нужно проверить.</small>}
      </label>}
    {f.type==='experience' && <label className="field extra-input" data-field={'months'+i}>Стаж на дату проверки, месяцев
      <input type="number" min="0" max="1200" placeholder="Например, 48" value={f.months ?? ''}
        onChange={e=>edit({...f,months:e.target.value===''?undefined:Number(e.target.value)})}/>
      <ErrorText message={errors['months'+i]}/>
    </label>}
  </div>
}

function AddRecord({facts, choices, add}) {
  const showMedical = facts.some(clinicalDegree) || (facts[0].type==='degree' && !facts[0].name)
  const quick = showMedical ? ['residency','internship','retraining'] :
    facts.some(f=>f.type==='equivalent') ? ['experience','retraining'] : ['degree','college','retraining']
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

export default function Profile({model, change, build}) {
  const [tried, setTried]=useState(false)
  const {facts,mode,date,goal}=model
  const update = patch=>change({...model,...patch})
  const hasFacts = !!entered(facts).length || facts.length>1
  const errors = tried ? validate(model) : {}
  const clinical = facts.some(clinicalDegree) || (!facts[0].name && facts[0].type==='degree')
  const choices = recordTypes.filter(t=>clinical || !['residency','internship'].includes(t))
  function submit() {
    const first = Object.keys(validate(model))[0]
    if (first) {
      setTried(true)
      requestAnimationFrame(()=>document.querySelector('[data-field="'+first+'"] :is(select,input:not([type=checkbox]))')?.focus())
      return
    }
    setTried(false)
    build(mode==='target'?'goal/'+goal:'map')
  }
  function toggleExample() {
    setTried(false)
    if(hasFacts) update({facts:blank().facts})
    else update({facts:exampleFor(model),goal:goal || (mode==='target'?'cardiology':'')})
  }
  return <div className="setup">
    <ModeChoice {...{model,update}} error={errors.goal}/>
    <section className="panel education-input">
      <div className="row form-head">
        <h2><GraduationCap size={24}/>Моё образование</h2>
        <button className="text-button" onClick={toggleExample}>
          {hasFacts?<><RotateCcw size={15}/>Очистить</>:<><Sparkles size={16}/>Заполнить пример</>}
        </button>
      </div>
      {mode==='target' && !hasFacts && <p className="optional">Можно оставить анкету пустой и посмотреть все требования к цели.</p>}
      {facts.map((fact,i)=><Fact key={i} index={i} {...{date,fact,errors}}
        choices={!i?baseTypes:choices.includes(fact.type)?choices:[...choices,fact.type]}
        edit={next=>update({facts:facts.map((old,j)=>j===i?next:old)})}
        remove={()=>update({facts:facts.filter((_,j)=>j!==i)})}/>)}
      {!clinical && facts.some(f=>['residency','internship'].includes(f.type)) &&
        <p className="optional">Для врачебных маршрутов добавьте специалитет по лечебному делу или педиатрии.</p>}
      {facts.some(f=>f.type==='experience') && !facts.some(f=>f.type==='equivalent') &&
        <p className="optional">Чтобы учесть стаж, в разделе «Ещё» добавьте профильное высшее образование и ДПО.</p>}
      <AddRecord {...{facts,choices}} add={type=>update({facts:[...facts,{type,name:''}]})}/>
      <div className="row form-bottom">
        <div data-field="date"><DateControl date={date} label="Требования на" setDate={value=>update({date:value})}/>
          <ErrorText message={errors.date}/>
        </div>
        <button className="primary build" onClick={submit}>{mode==='target'?'Показать маршрут':'Построить карту'}<ArrowRight size={19}/></button>
      </div>
    </section>
    <p className="scope"><Info size={16}/>В демоверсии 12 направлений. Условия допуска к работе проверяются отдельно.</p>
  </div>
}
