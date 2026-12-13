import {GraduationCap, RotateCcw, Plus, Trash2, ChevronDown, Check, Info} from 'lucide-react'
import {Select} from './Common'
import {basic, types, optionsFor} from './routes'

const diploma = basic.flatMap(type => optionsFor(type).map(name=>({type, name})))
const extraTypes = [...basic, 'residency', 'internship', 'retraining', 'equivalent', 'experience']
const empty = [
  {type: 'degree', name: ''},
  {type: 'residency', name: ''},
  {type: 'retraining', name: ''},
]
export const initial = [
  {type:'degree',name:'Лечебное дело'},
  {type:'residency',name:'Терапия'},
  {type:'retraining',name:''},
]

function FactName({fact, edit, label, none='Выберите специальность'}) {
  return <Select value={fact.name} onChange={name=>edit({type:fact.type,name,inProgress:!!name && fact.inProgress})} label={label}>
    <option value="">{none}</option>
    {optionsFor(fact.type).map(n=><option key={n}>{n}</option>)}
  </Select>
}

function Studying({fact, edit}) {
  if(!fact.name || ['experience','equivalent'].includes(fact.type)) return null
  return <label className="checkbox"><input type="checkbox" checked={!!fact.inProgress}
    onChange={e=>edit({...fact, inProgress:e.target.checked, date:undefined})}/>Ещё учусь</label>
}

function GraduationDate({fact, edit}) {
  if(fact.inProgress || fact.type!=='degree' || fact.name!=='Фармация') return null
  return <label className="field">Дата окончания специалитета
    <input type="date" value={fact.date || ''} onChange={e=>edit({...fact, date:e.target.value})}/></label>
}

export default function Profile({facts, change, date, folded, fold}) {
  const [base, training, retraining]=facts
  const set = index => value => change(facts.map((f,i)=> i===index ? value : f))
  const clear = facts.every(f=>!f.name) && facts.length===3
  return <aside className={"panel profile"+(folded?" folded":"")}>
    <div className="row"><h2><GraduationCap size={24}/>Моё образование</h2>
      <button className="icon" title="Сбросить анкету" aria-label="Сбросить анкету"
        disabled={clear} onClick={()=>{fold(false);change(empty)}}><RotateCcw size={17}/></button>
      <button className="icon profile-fold" aria-expanded={!folded}
        aria-label={folded?'Показать образование':'Свернуть образование'}
        onClick={()=>fold(!folded)}><ChevronDown size={20}/></button>
    </div>
    <div className="field">
      <div className="row">Базовое образование<Studying fact={base} edit={set(0)}/></div>
      <Select label="Базовое образование" value={base.name ? base.type+'/'+base.name : ''}
        onChange={value=>{
          const next=diploma.find(d=>d.type+'/'+d.name===value)
          change([next ? {...next, inProgress:base.inProgress} : empty[0], ...facts.slice(1)])
        }}>
        <option value="">Выберите диплом</option>
        {basic.map(type=><optgroup key={type} label={types[type]}>
          {diploma.filter(d=>d.type===type).map(d=>
            <option key={d.name} value={type+'/'+d.name}>{d.name}{type==='degree' ? '' : ' · '+types[type]}</option>)}
        </optgroup>)}
      </Select>
    </div>
    {(date>='2026-09-01' || base.date) && <GraduationDate fact={base} edit={set(0)}/>}
    {(base.type==='degree' || training.name) && <><div className="field">
      <div className="row">Подготовка<Studying fact={training} edit={set(1)}/></div>
      <Select label="Подготовка" value={training.type} onChange={type=>set(1)({
        type, name:optionsFor(type).includes(training.name) ? training.name : '',
        inProgress:optionsFor(type).includes(training.name) && training.inProgress,
      })}>
        <option value="none">Не проходил(а)</option>
        <option value="residency">Ординатура</option><option value="internship">Интернатура</option>
      </Select>
    </div>
    {training.type!=='none' && <div className="field">Специальность
      <FactName label="Специальность подготовки" fact={training} edit={set(1)} none="Не выбрана"/>
    </div>}</>}
    <div className="field">
      <div className="row">Переподготовка<Studying fact={retraining} edit={set(2)}/></div>
      <FactName label="Переподготовка" fact={retraining} edit={set(2)} none="Нет"/>
    </div>
    {facts.slice(3).map((fact,i)=>{
      const edit=set(i+3)
      return <div key={i} className="extra">
        <div className="row">Дополнительные сведения
          <button className="icon" aria-label="Удалить запись" onClick={()=>change(facts.filter((_,idx)=>idx!==i+3))}><Trash2 size={16}/></button>
        </div>
        <Select label="Вид сведений" value={fact.type} onChange={type=>edit({type,name:''})}>
          {extraTypes.map(type=><option key={type} value={type}>{types[type]}</option>)}
        </Select>
        {fact.type==='equivalent' && <small>Укажите профиль, по которому высшее и дополнительное образование соответствуют квалификационным требованиям.</small>}
        <FactName label="Профиль" fact={fact} edit={edit}/>
        <Studying fact={fact} edit={edit}/>
        {(date>='2026-09-01' || fact.date) && <GraduationDate fact={fact} edit={edit}/>}
        {fact.type==='experience' && <label>Стаж на дату проверки, месяцев
          <input type="number" min="0" max="1200" value={fact.months ?? ''} onChange={e=>edit({...fact,
            months:e.target.value==='' ? undefined : Number(e.target.value)})}/></label>}
      </div>
    })}
    <button className="add" onClick={()=>change([...facts,empty[0]])}><Plus size={17}/>Добавить образование или стаж</button>
    {clear ? <button className="text-button" onClick={()=>change(initial)}>Заполнить пример</button> :
      <p className="auto"><Check size={16}/>Результаты обновляются автоматически</p>}
    <div className="hint"><Info size={16}/>В демо показаны 12 примеров. Проверяется подготовка, без решения о допуске к работе.</div>
    <button className="primary mobile-jump" onClick={()=>fold(true)}>Перейти к результатам</button>
  </aside>
}
