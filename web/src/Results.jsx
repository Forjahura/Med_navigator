import {useState} from 'react'
import {Bookmark, BookOpen, Check, ChevronRight, CircleDashed, Info, SlidersHorizontal, Search, X} from 'lucide-react'
import {status, types, shortDate} from './routes'
import {Badge, DateControl, Mark, Modal, NoDates, Select, Source} from './Common'

function Save({rule, saved, toggle}) {
  const active = saved.includes(rule.id)
  const label = (active?'Убрать из сохранённых':'Сохранить') + ' · ' + rule.name
  return <button className={'icon save '+(active?'active':'')} aria-label={label} title={label}
    aria-pressed={active} onClick={()=>toggle(rule.id)}><Bookmark size={19} fill={active?'currentColor':'none'}/></button>
}

function Step({item}) {
  const note = {
    done: 'Выполнено', unknown: item.type==='experience'?'Уточните стаж':'Уточните дату окончания',
    ineligible:'Дата не соответствует условию', pending:'Обучение не завершено',
    short:'Недостаточно стажа', missing: item.type==='experience'?'Укажите стаж':'Требуется',
  }[item.state]
  return <li className={item.state}>
    <span className="dot">{item.state==='done'?<Check size={16}/>:<CircleDashed size={17}/>}</span>
    <div><small>{types[item.type]} · {note}</small>
      <strong>{item.fact ? item.fact.name : item.names.join(' или ')}</strong>
      {item.after && <p>Окончание после {shortDate(item.after)}</p>}
      {item.type==='experience' && <p>Более {item.minYearsExclusive} лет по одной из указанных специальностей</p>}
      {item.fact && item.names.length>1 &&
        <details><summary>Все варианты ({item.names.length})</summary><p>{item.names.join(', ')}</p></details>}
    </div>
  </li>
}

function variant(path) {
  const first=path.steps[0]
  if(first.type==='equivalent') return 'По стажу'
  if (path.steps.some(s=>s.type==='retraining')) return 'Переподготовка'
  return path.steps.length===1 ? types[first.type] : types[path.steps[1].type]
}

function RouteDetails({rule, date, saved, toggle, isModal=false}) {
  const [selected, setSelected]=useState(0)
  const path=rule.paths[selected] || rule.paths[0]
  return <article className={'route-detail '+(isModal?'':'panel')}>
    <div className="detail-title">
      <Mark id={rule.id}/><div><h2>{rule.name}</h2><p>{rule.job}</p></div>
      <Save {...{rule,saved,toggle}}/>
    </div>
    {rule.paths.length>1 && <div className="variants" aria-label="Варианты подготовки">
      {rule.paths.map((p,i)=><button key={i} aria-pressed={p===path} onClick={()=>setSelected(i)}>{variant(p)}</button>)}
    </div>}
    <div className="path-head"><Badge code={path.code}/><small>На {shortDate(date)}</small></div>
    <ol className="steps">{path.steps.map((item,i)=><Step key={i} item={item}/>)}</ol>
    <p className="callout"><Info size={17}/>{rule.note || 'Повышение квалификации требуется не реже одного раза в пять лет. Здесь проверяется образовательный маршрут. Условия допуска к работе проверяются отдельно.'}</p>
    <Source rule={rule}/>
  </article>
}

function RouteList({list, saved, toggle, date, filter, setFilter}) {
  const [search, setSearch]=useState(null)
  const [selected, show]=useState(null)
  const query = search?.trim().toLowerCase()
  const filtered = list.filter(r=> (!filter || r.code===filter) &&
    (!query || (r.name+' '+r.job).toLowerCase().includes(query)))
  return <>
    <div className="tools">
      {search!==null ? <div className="searchbox"><Search size={18}/><input aria-label="Поиск специальности" autoFocus
          value={search} onKeyDown={e=>{if(e.key==='Escape')setSearch(null)}} onChange={e=>setSearch(e.target.value)}
          placeholder="Название специальности или должности"/><button className="icon" aria-label="Закрыть поиск" onClick={()=>setSearch(null)}><X size={18}/></button></div>
        : <>
        <div className="filters">
          <button aria-pressed={!filter} onClick={()=>setFilter('')}>Все</button>
          {Object.keys(status).filter(code=>list.some(r=>r.code===code)).map(code=>
            <button key={code} aria-pressed={filter===code} onClick={()=>setFilter(code)}>{status[code]}</button>)}
        </div>
        <button className="icon search" aria-label="Искать направление" title="Поиск" onClick={()=>{setSearch(''); setFilter('')}}><Search size={19}/></button>
      </>}
    </div>
    <div className="results">
      {filtered.map(rule=><article key={rule.id} className="route panel">
        <button className="route-button" onClick={()=>show(rule)} aria-haspopup="dialog">
          <Mark id={rule.id}/>
          <span className="route-name"><strong>{rule.name}</strong><small>{rule.job}</small></span>
          <Badge code={rule.code}/><ChevronRight className="chevron" size={19}/>
        </button>
        <Save {...{rule,saved,toggle}}/>
      </article>)}
      {!filtered.length && <div className="panel blank"><SlidersHorizontal/><h3>Совпадений нет</h3>
        <button className="text-button" onClick={()=>{setFilter(''); setSearch(null)}}>Показать все направления</button></div>}
    </div>
    {selected && <Modal label={selected.name} close={()=>show(null)}><RouteDetails rule={selected} isModal {...{date,saved,toggle}}/></Modal>}
  </>
}

export function Results({routes, mode, goal, setGoal, date, setDate, saved, toggle, filter, setFilter, clear}) {
  const byGoal = mode==='target'
  const favorites = mode==='saved'
  const list=routes.filter(r=>favorites?saved.includes(r.id):r.related)
  const rule=routes.find(r=>r.id===goal)
  const title=byGoal?'Моя цель':favorites?'Сохранённые':'Подходящие направления'
  return <section className="right">
    <div className="row top">
      <h2>{title}{!byGoal && <span className="count" aria-live="polite">{list.length}</span>}</h2>
      <DateControl {...{date,setDate}}/>
    </div>
    {!routes.length?<NoDates reset={setDate}/> : byGoal ? <>
      <div className="goal">
        <Select label="Выберите цель" value={goal} onChange={setGoal}>
          {[...routes].sort((a,b)=>a.name.localeCompare(b.name,'ru')).map(r=>
            <option key={r.id} value={r.id}>{r.name} · {r.job}</option>)}
        </Select>
      </div>
      <RouteDetails key={rule.id+date+JSON.stringify(rule.paths)} {...{rule,date,saved,toggle}}/>
    </> : !list.length ?
      <div className="blank panel">{favorites?<Bookmark/>:<BookOpen/>}
        <h3>{favorites?'Нет сохранённых направлений':'Укажите своё образование'}</h3>
        <p>{favorites?'Нажмите на закладку в карточке направления, чтобы вернуться к нему позже.':'Выберите основное образование или посмотрите требования по цели.'}</p>
        <button onClick={clear} className="text-button">{favorites?'Перейти к подбору':'Выбрать цель'}</button>
      </div> :
      <RouteList {...{list,saved,toggle,date,filter,setFilter}}/>}
  </section>
}
