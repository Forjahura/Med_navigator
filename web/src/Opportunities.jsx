import {BookOpen, CalendarClock, ChevronDown, ChevronRight, CircleHelp, Clock3,
  GraduationCap, Layers3, ListChecks, ListFilter, LockKeyhole, Pencil, Search, Signpost, X} from 'lucide-react'
import {defaultLoad} from './duration'
import {catalog, categories, durationLabel} from './catalog'
import {nextStep} from './journey'
import {clarificationFor} from './clarification'
import {Save} from './Common'
import './catalog.css'

const icons = {all:Layers3, pending:Clock3, retrain:ListChecks, residency:GraduationCap,
  multiple:Signpost, other:BookOpen, ask:CircleHelp, blocked:LockKeyhole}
const portion=6
const categoryTitle=id=>id==='all'?'Все направления':categories[id]
export const initialView={category:'',query:'',limit:portion,sort:'time',detail:false}

function Categories({active, select, groups, counts, total}) {
  const ids=['all',...groups]
  const count=id=>id==='all'?total:counts[id]
  return <>
    <label className="category-picker"><ListFilter size={17}/>
      <select aria-label="Этапы подготовки" value={active} onChange={e=>select(e.target.value)}>
        {ids.map(id=><option key={id} value={id}>{categoryTitle(id)} · {count(id)}</option>)}
      </select><ChevronDown size={17}/>
    </label>
    <div className="category-list panel" role="group" aria-label="Этапы подготовки">
      {ids.map(id=>{
        const Icon=icons[id]
        return <button key={id} className={'kind '+id} aria-pressed={id===active} onClick={()=>select(id)}>
          <Icon size={19}/><span>{categoryTitle(id)}</span><b>{count(id)}</b>
        </button>
      })}
    </div>
  </>
}

function ResultRow({entry, facts, open, clarify, saved, toggle, showGroup}) {
  const {rule,path,group,job,role}=entry
  const duration=durationLabel(path)
  const warning=rule.closed || ['blocked','ask'].includes(group)
  const outcome=rule.closed?'Приём закрыт':group==='done'?'Условия выполнены':categories[group]
  const request=clarificationFor(path,rule,facts)
  const route=()=>open(rule.id,role)
  return <li className={'catalog-row '+group}>
    <button className="result-link" onClick={request?()=>clarify(rule.id,role,request):route}>
      <span className="result-name"><strong>{rule.name}</strong>
        <small>{rule.level==='spo'?'СПО':'ВО'} · {job}</small>
        {warning && <span className="catalog-hint">{rule.closed?rule.note:request?.text || nextStep(path)}</span>}
        {request && <span className="edit-hint"><Pencil size={13}/>Уточнить в анкете</span>}
      </span>
      {!request && <span className="result-due">
        {duration ? <b>{duration}</b> : path.verdict==='plan' && <small>Срок уточняется</small>}
        {showGroup && outcome && <small>{outcome}</small>}
      </span>}{!request && <ChevronRight size={17}/>}
    </button>
    <Save {...{rule,role,job,saved,toggle}}/>
    {request && <button className="text-button route-link" aria-label={'Маршрут · '+rule.name} onClick={route}>
      Маршрут<ChevronRight size={16}/></button>}
  </li>
}

export function Opportunities({routes,facts,view,setView,edit,clarify,open,saved,toggle,incomplete}) {
  const {query,detail,limit,category,sort}=view
  const {rows,counts,groups,preferred,searching}=catalog(routes,view)
  const active=searching?'all':(counts[category]||category==='all'?category:preferred || 'all')
  const list=active==='all'?rows:rows.filter(r=>r.group===active)
  const change=patch=>setView({...view,limit:portion,...patch})
  const filterable=facts.some(f=>!f.inProgress&&['residency','internship'].includes(f.type))
  const personal=facts.length>0
  const showCategories=!searching && groups.length>0
  const header=searching?'Результаты поиска':categoryTitle(active)
  const loadVisible=list.some(r=>r.path.verdict==='plan' && r.path.steps.some(s=>s.type==='retraining' && s.state!=='done'))
  return <>
    <div className="catalog-heading">
      <div>
        <h1>{personal?'Направления по анкете':'Каталог направлений'}</h1>
        <p className="catalog-profile">{personal?facts.map(f=>f.name+(f.inProgress?' (учусь)':'')).join(' · '):
          incomplete?'В анкете есть незаполненные поля или ошибки. Пока показаны общие требования.':
          'Выберите специальность или заполните анкету для подбора по образованию.'}</p>
      </div>
      <button className="text-button" onClick={edit}><Pencil size={15}/>{personal||incomplete?'Изменить анкету':'Заполнить анкету'}</button>
    </div>
    <div className="catalog-bar">
      <div className="searchbox">
        <Search size={18}/>
        <input aria-label="Найти специальность или должность" placeholder="Поиск по всему каталогу" value={query}
          onChange={e=>change({query:e.target.value})} onKeyDown={e=>{if(e.key==='Escape') change({query:''})}}/>
        {query && <button className="icon" aria-label="Очистить поиск" onClick={()=>change({query:''})}><X size={17}/></button>}
      </div>
      {!searching && filterable && <label className="filter-training">
        <input type="checkbox" checked={detail} onChange={e=>change({detail:e.target.checked,category:''})}/>
        Только пути, где зачтена {facts.some(f=>f.type==='residency' && !f.inProgress)
          ? facts.some(f=>f.type==='internship' && !f.inProgress) ? 'ординатура или интернатура' : 'ординатура'
          : 'интернатура'}
      </label>}
      {searching && <button className="text-button" onClick={()=>change({query:''})}>{personal?'Вернуться к подбору':'Вернуться к каталогу'}</button>}
    </div>
    <div className={'catalog-layout'+(showCategories?'':' is-search')}>
      {showCategories && <Categories active={active} select={id=>change({category:id})} groups={groups} counts={counts} total={rows.length}/>}
      <section className="results-list panel">
        <div className="results-header">
          <h2 aria-live="polite">{header} <span className="count">{list.length}</span></h2>
          {personal && list.length>1 && <label className="catalog-sort">
            <select aria-label="Сортировка направлений" value={sort} onChange={e=>change({sort:e.target.value})}>
              <option value="time">По сроку</option><option value="name">По алфавиту</option>
            </select><ChevronDown size={15}/>
          </label>}
        </div>
        {loadVisible && <div className="catalog-load"><CalendarClock size={15}/>Переподготовка рассчитана при {defaultLoad} акад. ч в неделю</div>}
        {!list.length ? <div className="blank">
          <Signpost size={29}/><h3>{searching?'Совпадений нет':'Нет подходящих направлений'}</h3>
          <p>{searching?'Попробуйте другое название должности или специальности.':'Измените анкету или найдите специальность в полном каталоге.'}</p>
          <button className="text-button" onClick={searching?()=>change({query:''}):detail?()=>change({detail:false,category:''}):edit}>
            {searching?'Сбросить поиск':detail?'Все направления':'Изменить анкету'}
          </button>
        </div> : <ul>
          {list.slice(0,limit).map(entry=><ResultRow key={entry.rule.id} showGroup={active==='all'} {...{entry,facts,open,clarify,saved,toggle}}/>)}
        </ul>}
        {list.length>portion && <button className="load-more" onClick={()=>change({limit:limit<list.length?limit+portion:portion})}>
          {limit<list.length?'Показать ещё '+Math.min(list.length-limit,portion):'Свернуть список'}<ChevronDown size={16}/>
        </button>}
      </section>
    </div>
  </>
}
