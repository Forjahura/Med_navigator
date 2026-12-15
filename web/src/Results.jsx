import {useState} from 'react'
import {ArrowLeft, Bookmark, Check, ChevronDown, ChevronRight, CircleAlert,
  GraduationCap, Info, Pencil, Search, X, ArrowRight, Signpost, CheckCheck,
  ListChecks, Clock3, CircleHelp} from 'lucide-react'
import {routesFor, types, shortDate} from './routes'
import {Badge, GoalSelect, Mark, Source} from './Common'
import {Network} from './Network'
import {branches, factText, nextStep, pathSummary, variant} from './journey'

function Save({rule, saved, toggle}) {
  const active = saved.includes(rule.id)
  const label = (active?'Убрать из сохранённых':'Сохранить') + ' · ' + rule.name + ' · ' + rule.job
  return <button className={'icon save '+(active?'active':'')} aria-label={label} title={label}
    aria-pressed={active} onClick={()=>toggle(rule.id)}><Bookmark size={19} fill={active?'currentColor':'none'}/></button>
}

function Step({item, n, general}) {
  const note = {
    done: 'Выполнено', unknown: item.type==='experience'?'Уточните стаж':'Уточните дату окончания',
    ineligible:'Дата не соответствует условию', pending:'Обучение не завершено',
    mismatch:'Уточните профиль стажа', short:'Недостаточно стажа',
    missing: general?'Требование':item.type==='experience'?'Укажите стаж':'Требуется',
  }[item.state]
  const shortList = item.names.length<=2
  const warning = ['mismatch','unknown','short','ineligible'].includes(item.state)
  return <li className={item.state}>
    <div className="step-state">
      <span className="dot">{item.state==='done'?<Check size={16}/>:warning?<CircleAlert size={16}/>:n}</span>{note}
    </div>
    <strong>{types[item.type]}</strong>
    {(item.fact || shortList) && <p>{item.fact ? item.fact.name : item.names.join(' или ')}</p>}
    {item.after && <p>Окончание после {shortDate(item.after)}</p>}
    {item.type==='experience' && <p>Более {item.minYearsExclusive} лет по профилю. При вводе целых месяцев — от {item.minYearsExclusive*12+1}.</p>}
    {item.state==='mismatch' && <p>Стаж и образование указаны по разным специальностям.</p>}
    {((item.fact && item.names.length>1) || !shortList) &&
      <details><summary>{item.fact?'Все варианты':'Одна из специальностей'} ({item.names.length})</summary>
        <ul>{item.names.map(name=><li key={name}>{name}</li>)}</ul></details>}
  </li>
}

function Start({facts, edit}) {
  return <div className="node start" data-node="start">
    <strong><GraduationCap size={21}/>{facts.length?'Моё образование':'Отправная точка'}</strong>
    {facts.length ? facts.map((fact,i)=>
      <div key={i}><small>{factText(fact)}</small><b>{fact.name}</b></div>) :
      <p>Вы смотрите общие требования без учёта образования.</p>}
    <button className="text-button" onClick={edit}><Pencil size={14}/>{facts.length?'Изменить анкету':'Заполнить анкету'}</button>
  </div>
}

function RuleButton({rule, open, parent, ...props}) {
  return <article className="node destination" data-node={'to-'+rule.id} data-from={parent}>
    <button className="destination-link" onClick={()=>open(rule.id)}>
      <Mark id={rule.id}/><span><strong>{rule.name}</strong><small>{rule.job}</small></span><ChevronRight size={17}/>
    </button>
    <Save rule={rule} {...props}/>
  </article>
}

function Branch({group, expanded, collapse, ...props}) {
  const Icon={ready:CheckCheck, retrain:ListChecks, pending:Clock3, short:Clock3, study:GraduationCap, check:CircleHelp}[group.code] || Signpost
  const id='group-'+group.rules[0].id
  return <div className="branch">
    <button className={'node hub '+group.code} data-node={id} data-from="start"
      aria-expanded={expanded} aria-controls={id} onClick={collapse}>
      <span><Icon size={20}/></span><strong>{group.label}</strong><b>{group.rules.length}</b><ChevronDown size={16}/>
    </button>
    <div className="leaves" id={id} hidden={!expanded}>
      {expanded && group.rules.map(rule=><RuleButton key={rule.id} rule={rule} parent={id} {...props}/>)}
    </div>
  </div>
}

function Overview({routes, facts, basis, chooseBasis, query, search, edit, open, saved, toggle}) {
  const [hidden, hide]=useState([])
  const groups=branches(routes,query)
  const qualifications = facts.filter(f => !f.inProgress && !['experience','retraining'].includes(f.type))
  const filters = [...new Map(qualifications.map(f=>[f.type+':'+f.name, f])).values()]
  const excluded=routes.filter(r=>r.paths.some(p=>p.steps.some(s=>s.state==='ineligible')) && !r.related)
  const count=groups.reduce((sum,g)=>sum+g.rules.length,0)
  return <>
    {filters.length > 1 && <div className="basis" role="group" aria-label="С какого образования начать">
      {[null, ...filters].map(f => <button key={f ? f.type+f.name : 'all'} aria-pressed={basis===f}
        onClick={()=>{chooseBasis(f); hide([]); search('')}}>
        {basis===f && <Check size={16}/>}
        {f ? types[f.type]+' · '+f.name : 'Все направления'}
      </button>)}
    </div>}
    <div className="row map-tools">
      <h2>Направления <span className="count" aria-live="polite">{count}</span></h2>
      <div className="searchbox"><Search size={17}/>
        <input aria-label="Найти специальность или должность" value={query} onChange={e=>{hide([]); search(e.target.value)}}
          onKeyDown={e=>{if(e.key==='Escape')search('')}} placeholder="Специальность или должность"/>
        {query && <button className="icon" aria-label="Очистить поиск" onClick={()=>search('')}><X size={17}/></button>}
      </div>
    </div>
    {count>0 ? <Network variant="overview">
      <Start facts={facts} edit={edit}/>
      <div className="branch-list">
        {groups.map(g=><Branch group={g} key={g.label} expanded={!hidden.includes(g.label)}
          collapse={()=>hide(hidden.includes(g.label)?hidden.filter(x=>x!==g.label):[...hidden,g.label])}
          {...{open,saved,toggle}}/>)}
      </div>
    </Network> :
    <div className="blank panel"><Signpost/><h3>{query?'Ничего не найдено':basis?'По этому образованию нет подходящих направлений':'Для анкеты нет подходящих направлений'}</h3>
      <p>{query?'Попробуйте другое название специальности или должности.':'В демонстрационной базе есть только часть специальностей.'}</p>
      <button className="text-button" onClick={query?()=>search(''):basis?()=>chooseBasis(null):edit}>{query?'Сбросить поиск':basis?'Показать все направления':'Изменить анкету'}</button>
    </div>}
    {!query && !basis && excluded.map(rule=><button key={rule.id} className="callout exclusion" onClick={()=>open(rule.id)}>
      <Info size={18}/>{rule.name} · {rule.job}. Дата выдачи диплома не соответствует требованиям. Посмотреть условия<ArrowRight size={16}/>
    </button>)}
  </>
}

function PathOption({path, index, active, id, general, select}) {
  const content=<>
    <span className="path-index" aria-hidden="true">{index+1}</span>
    <span><strong>{variant(path)}</strong><small>{pathSummary(path,general)}</small></span>
  </>
  const props={className:'node pathway', 'data-node':id,'data-from':'start','data-chosen':active}
  return select ? <button {...props} aria-pressed={active} aria-controls="requirements" onClick={select}>{content}</button>
    : <div {...props}>{content}</div>
}

function GoalGraph({rule, facts, edit, saved, toggle}) {
  const [selected, choose]=useState(0)
  const path=rule.paths[selected] || rule.paths[0]
  const ids=rule.paths.map((_,i)=>'path-'+i)
  const general=!facts.length
  return <>
    <Network variant="paths">
      <Start facts={facts} edit={edit}/>
      <div className="path-options" role="group" aria-label="Пути к цели">
        {rule.paths.map((p,i)=><PathOption key={ids[i]} id={ids[i]} path={p} index={i}
          active={p===path} general={general} select={ids.length>1?()=>choose(i):null}/>)}
      </div>
      <article className="node goal-node" data-node="goal" data-from={ids.join(' ')} data-active={ids[selected]}>
        <div className="row"><Mark id={rule.id}/><Save {...{rule,saved,toggle}}/></div>
        <strong>{rule.name}</strong><small>{rule.job}</small>
      </article>
    </Network>
    <section id="requirements" className="panel requirements" aria-live="polite">
      <div className="row">
        <h2>Этапы подготовки</h2>
        {!general && <Badge code={path.code}>{nextStep(path)}</Badge>}
      </div>
      <ol className="steps">{path.steps.map((item,i)=><Step key={selected+'-'+i} item={item} n={i+1} general={general}/>)}</ol>
      <div className="callout"><Info size={17}/>{rule.note || 'Повышение квалификации требуется не реже одного раза в пять лет. Условия допуска к работе проверяются отдельно.'}</div>
      <Source rule={rule}/>
    </section>
  </>
}

export function Saved({routes,saved,toggle,open,home}) {
  const list=routes.filter(r=>saved.includes(r.id))
  return <section className="favorites">
    <h1 className="map-tools">Сохранённые</h1>
    {list.length ?
      <div className="saved-grid">{list.map(rule=><RuleButton key={rule.id} {...{rule,open,saved,toggle}}/>)}</div> :
      <div className="blank panel"><Bookmark/><h3>Здесь появятся сохранённые направления</h3>
        <p>На карте нажмите на закладку рядом с интересующей специальностью.</p>
        <button onClick={home} className="text-button">К подбору</button>
      </div>}
  </section>
}

const backLabel = {map:'К направлениям','saved-map':'К сохранённым'}
export function Results({facts, saved, toggle, screen, navigate, edit}) {
  const [query, search]=useState('')
  const [basis, chooseBasis]=useState(null)
  const routes=routesFor(facts, basis)
  const {id,origin}=screen
  const rule=routes.find(r=>r.id===id)
  const back=id && (origin!=='map' || facts.length>0) && backLabel[origin]
  const previous = origin==='map'?'map':'saved'
  return <section className="map-page">
    <div className="row map-header">
      <div className="map-back"><button className="text-button" onClick={back?()=>navigate(previous):edit}>
        <ArrowLeft size={17}/>{back || 'К анкете'}</button>
        {!back && <small aria-current="step">Шаг 2 из 2</small>}
      </div>
    </div>
    <div className="row map-heading">
      <div>
        <h1>{id?'Пути к цели':'Карта маршрутов'}</h1>
        <p>{!id ? (basis ? 'Показываем пути от выбранного образования. Учитываем все выполненные условия.' :
          'Выберите направление, чтобы увидеть все пути к нему и оставшиеся этапы.') :
          rule?.paths.length>1?'Выберите вариант подготовки, чтобы посмотреть его этапы.':'Ниже показаны этапы подготовки к выбранной должности.'}</p>
      </div>
      {id && <div className="field switch-goal">
        <GoalSelect label="Выбрать другую цель" value={id} onChange={next=>navigate(origin+'/'+next)}/>
      </div>}
    </div>
    {rule ?
      <GoalGraph key={rule.id} {...{rule,facts,edit,saved,toggle}}/> :
      <Overview {...{routes,facts,basis,chooseBasis,query,search,edit,saved,toggle}} open={id=>navigate('map/'+id)}/>}
  </section>
}
