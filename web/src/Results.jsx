import {useMemo, useState} from 'react'
import {ArrowLeft, Bookmark, Check, ChevronDown, ChevronRight, CircleAlert, GraduationCap, Info, Pencil, ArrowUpRight} from 'lucide-react'
import {routesFor, forJob, types, shortDate} from './routes'
import {Badge, GoalSelect, Mark, Source, Save} from './Common'
import {Network} from './Network'
import {Duration} from './TrainingTime'
import {defaultLoad} from './duration'
import {factText, nextStep, pathSummary, routeView, variant} from './journey'
import {residencyNote} from './residencyNote'
import {durationLabel} from './catalog'
import {Opportunities} from './Opportunities'

function Step({item, n, general}) {
  const note = {
    done: 'Выполнено', unknown: item.type==='experience'?'Уточните стаж':item.minHours?'Уточните часы':'Уточните дату окончания',
    manual: 'Проверить отдельно', insufficient:'Недостаточно часов',
    ineligible:'Дата не соответствует условию', pending:'Обучение не завершено',
    mismatch:'Уточните профиль стажа', short:'Недостаточно стажа',
    missing: general?'Требование':item.type==='experience'?'Укажите стаж':'Требуется',
  }[item.state]
  const choices=item.planNames ?? item.names
  const shortList = choices.length<=2
  const warning = ['mismatch','unknown','short','ineligible','manual','insufficient'].includes(item.state)
  return <li className={item.state}>
    <div className="step-state">
      <span className="dot">{item.state==='done'?<Check size={16}/>:warning?<CircleAlert size={16}/>:n}</span>{note}
    </div>
    <strong>{item.type==='training' && !general && item.state==='missing' ? types.residency : [item.type,...(item.also || [])].map(t=>types[t]).join(' или ')}</strong>
    {(item.fact || shortList) && <p>{item.fact ? item.fact.name : choices.join(' или ')}</p>}
    {item.fact?.date && item.type!=='experience' && <p>{item.state==='pending'?'Ожидаемая дата':'Дата документа'} · {shortDate(item.fact.date)}</p>}
    {item.fact?.hours && <p>В анкете · {item.fact.hours} акад. ч</p>}
    {item.groupLabel && <p>{item.groupLabel}</p>}
    {item.reason && <p>{item.reason}</p>}
    {item.source && <a className="step-source" href={item.source.url} target="_blank" rel="noreferrer">
      {item.source.reference}<ArrowUpRight size={13}/></a>}
    {item.after && <p>Окончание после {shortDate(item.after)}</p>}
    {item.before && <p>Окончание до {shortDate(item.before)}</p>}
    {item.minHours && <p>Не менее {item.minHours} акад. ч</p>}
    {item.minYearsExclusive && <p>Более {item.minYearsExclusive} лет по профилю. Если стаж превышает три года на несколько дней, укажите даты.</p>}
    {item.minYears && <p>Не менее {item.minYears*12} месяцев</p>}
    {item.minMonths && <p>Не менее {item.minMonths} месяцев</p>}
    {item.state==='mismatch' && <p>Стаж и образование указаны по разным специальностям.</p>}
    {((item.fact && choices.length>1) || !shortList) &&
      <details><summary>{item.fact?'Все варианты':'Одна из специальностей'} ({choices.length})</summary>
        <ul>{choices.map(name=><li key={name}>{name}</li>)}</ul></details>}
    {item.planNames && choices.length<item.names.length &&
      <details><summary>Полный перечень по приказу ({item.names.length})</summary>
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

function RuleButton({rule, open, role, job, ...props}) {
  return <article className="node destination">
    <button className="destination-link" onClick={()=>open(rule.id+role)}>
      <Mark id={rule.id}/><span><strong>{rule.name}</strong><small>{rule.level==='spo'?'СПО':'ВО'} · {job}</small></span><ChevronRight size={17}/>
    </button>
    <Save {...{rule,role,job}} {...props}/>
  </article>
}

function PathOption({path, index, active, title, general, select, prior}) {
  const duration=durationLabel(path)
  const needsResidency=path.steps.some(s=>['training','residency'].includes(s.type) && s.state==='missing')
  let label=variant(path)
  if (!general && needsResidency) {
    label=prior?'Новая ординатура':'Ординатура'
    if(path.steps.some(s=>s.type==='retraining' && s.state!=='done')) label+=' + переподготовка'
  }
  if(path.steps.filter(s=>s.type==='retraining' && s.state!=='done').length>1) {
    label=needsResidency?'Ординатура и две переподготовки':'Две переподготовки'
  }
  const content=<>
    <span className="path-index" aria-hidden="true">{index+1}</span>
    <span>{title && <span className="path-title">{title}</span>}
      <strong>{label}{duration && ' · '+duration}</strong><small>{pathSummary(path,general)}</small></span>
  </>
  const props={className:'node pathway', 'data-node':path.id,'data-from':'start','data-chosen':active}
  return select ? <button {...props} aria-pressed={active} aria-controls="requirements" onClick={select}>{content}</button>
    : <div {...props}>{content}</div>
}

function ResidencyExplanation({note}) {
  if (!note) return null
  return <aside className="residency-note">
    <Info size={18} aria-hidden="true"/>
    <div><p>{note.message}</p>
      {note.names.length>0 && <details>
        <summary>{note.label} ({note.names.length})</summary>
        <ul>{note.names.map(name=><li key={name}>{name}</li>)}</ul>
      </details>}
    </div>
  </aside>
}

function GoalGraph({rule, facts, edit, saved, toggle, initialJob, onJob}) {
  const [weekly, setWeekly]=useState(defaultLoad)
  const job=initialJob || ''
  const [selection, choose]=useState(null)
  const [expanded, expand]=useState(false)
  const target=forJob(rule,job,Number(weekly))
  const {paths}=target
  const {best,path,alternatives,title}=routeView(paths,expanded,selection)
  const showDuration=['plan','catalog'].includes(path.verdict) ||
    (weekly!==defaultLoad && forJob(rule,job).paths.some(base=>base.id===path.id && base.verdict==='plan'))
  const general=!facts.length
  const sources=[best,...alternatives].map(p=>p.id).join(' ')
  const hasRestrictions=Object.values(rule.restrictions).some(Boolean)
  const act=nextStep(path)
  const prior=facts.some(f=>f.type==='residency' && !f.inProgress)
  return <>
    {rule.closed && <div className="callout"><Info size={17}/>{rule.note}</div>}
    {(rule.pathJobs || hasRestrictions) && !rule.closed && <label className="job-filter">Должность
      <select value={job} onChange={e=>onJob(e.target.value)}>
        <option value="">Все должности по специальности</option>
        {rule.jobs.map(j=><option key={j} value={j}>{j}{rule.restrictions[j]?' · особые условия':''}</option>)}
      </select>
    </label>}
    {job && rule.jobs.length>1 && <p className="selected-job">{job}</p>}
    {!rule.closed && job && rule.restrictions[job] && rule.restrictions[job]!==path.reason &&
      <div className="callout"><Info size={17}/>{rule.restrictions[job]}</div>}
    <Network variant="paths">
      <Start facts={facts} edit={edit}/>
      <div className="path-options" role="group" aria-label="Пути к цели">
        <PathOption path={best} index={0} title={title} prior={prior} active={path===best}
          general={general} select={expanded?()=>choose(null):null}/>
        {paths.length>1 && <>
          <button className="show-paths" aria-expanded={expanded} aria-controls="other-paths"
            onClick={()=>{choose(null); expand(!expanded)}}>
            Другие варианты по приказу <span className="count">{paths.length-1}</span><ChevronDown size={16}/>
          </button>
          <div className="other-paths" id="other-paths" hidden={!expanded}>
            {alternatives.map((p,i)=><PathOption key={p.id} path={p} index={i+1} prior={prior}
              active={p===path} general={general} select={()=>choose(p.id)}/>)}
          </div>
        </>}
      </div>
      <article className="node goal-node" data-node="goal" data-from={sources} data-active={path.id}>
        <div className="row"><Mark id={rule.id}/><Save job={job || path.jobs[0]} role={job?'/'+(rule.jobs.indexOf(job)+1):''} {...{rule,saved,toggle}}/></div>
        <strong>{rule.name}</strong><small>{rule.level==='spo'?'СПО':'ВО'} · {job || path.jobs[0]}</small>
      </article>
    </Network>
    <ResidencyExplanation note={residencyNote(target,facts)}/>
    <section id="requirements" className="panel requirements" aria-live="polite">
      <div className="row">
        <h2>Этапы подготовки</h2>
        <small>Вариант {path.id}</small>
      </div>
      {!rule.closed && (!general || path.reason) && <div className={'next-action '+path.verdict}>
        <Badge code={path.verdict==='ask'?'check':path.code}>
          {{done:'Выполнено',plan:'Следующий шаг',ask:'Уточнить',blocked:'Ограничение',catalog:'Особые условия'}[path.verdict]}
        </Badge><span>{act}</span>
      </div>}
      <ol className="steps">{path.steps.map((item,i)=><Step key={path.id+'-'+i} item={item} n={i+1} general={general}/>)}</ol>
      <Duration {...{path,rule,weekly,prior,setWeekly,showDuration}}/>
      {path.jobs.length>1 && <details className="roles" key={path.id+'-jobs'}>
        <summary>Должности для этого пути ({path.jobs.length})</summary>
        <ul>{path.jobs.map(j=><li key={j}>{j}
          {rule.restrictions[j] && <small> · {rule.restrictions[j]}</small>}</li>)}</ul>
      </details>}
      {!rule.closed && <div className="callout"><Info size={17}/>{rule.note || 'Показаны требования к подготовке. Условия допуска к работе и повышения квалификации проверьте в приказе.'}</div>}
      <Source rule={rule}/>
    </section>
  </>
}

export function Saved({routes,saved,toggle,open,home}) {
  const list=saved.map(key=>{
    const [id,index]=key.split('/')
    const rule=routes.find(r=>r.id===id)
    const role=index?'/'+index:''
    return {key,rule,role,job:role?rule.jobs[index-1]:rule.paths[0].jobs[0]}
  })
  return <section className="favorites">
    <h1 className="map-tools">Сохранённые</h1>
    {list.length ?
      <div className="saved-grid">{list.map(({key,...entry})=><RuleButton key={key} {...entry} {...{open,saved,toggle}}/>)}</div> :
      <div className="blank panel"><Bookmark/><h3>Здесь появятся сохранённые направления</h3>
        <p>Нажмите на закладку рядом с интересующей специальностью.</p>
        <button onClick={home} className="text-button">К подбору</button>
      </div>}
  </section>
}

const backLabel = {map:'К направлениям','saved-map':'К сохранённым'}
export function Results({facts, saved, toggle, screen, navigate, edit, view, setView, incomplete}) {
  const routes=useMemo(()=>routesFor(facts),[facts])
  const {id,origin}=screen
  const rule=routes.find(r=>r.id===id)
  const back=id && (origin==='map' && !facts.length ? 'К каталогу' : backLabel[origin])
  const previous = origin==='map'?'map':'saved'
  if (!rule) return <section className="map-page">
    <Opportunities {...{routes,facts,view,setView,edit,saved,toggle,incomplete}}
      open={(id,role='')=>navigate('map/'+id+role)}/>
  </section>
  return <section className="map-page">
    <div className="row map-header">
      <div className="map-back"><button className="text-button" onClick={back?()=>navigate(previous):edit}>
        <ArrowLeft size={17}/>{back || 'К анкете'}</button>
        {!back && <small aria-current="step">Пути к цели</small>}
      </div>
    </div>
    <div className="row map-heading">
      <div>
        <h1>{rule.name}</h1>
        <p>{rule.level==='spo'?'Среднее профессиональное образование':'Высшее образование'} · {rule.reference.split(' · ')[0]}</p>
      </div>
      {id && <div className="field switch-goal">
        <GoalSelect label="Выбрать другую цель" value={id} onChange={(next,role)=>navigate(origin+'/'+next+role)}/>
      </div>}
    </div>
    <GoalGraph key={rule.id+screen.job} initialJob={screen.job} {...{rule,facts,edit,saved,toggle}}
      onJob={job=>navigate(origin+'/'+rule.id+(job?'/'+(rule.jobs.indexOf(job)+1):''))}/>
  </section>
}
