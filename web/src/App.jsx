import {useState, useEffect, useRef, useMemo} from 'react'
import {ArrowUpRight, Bookmark, BookOpenText, ClipboardList, Compass, FileText} from 'lucide-react'
import {routesFor, rules, total, today} from './routes'
import {activeCourses, hasClassroomRule, order266} from './duration'
import {CourseLookup} from './TrainingTime'
import Profile from './Profile'
import {blank, navigatorFacts, readModel, readBookmarks, screenFor} from './journey'
import {Results, Saved} from './Results'
import {initialView} from './Opportunities'
import hero from './map.webp'
import './styles.css'
import './journey.css'
import './network.css'

const pages = {
  find: ['Анкета', ClipboardList, 'Карьерный маршрут', 'Начните со своего образования или выберите желаемую должность.'],
  map: ['Навигатор', Compass],
  library: ['Приказы', BookOpenText, 'Приказы и стандарты', 'Документы, по которым навигатор проверяет образование и рассчитывает сроки.'],
}

function Library() {
  const orders = [
    ['Приказ Минздрава № 435н от 14.05.2026','Номенклатура специальностей. Высшее и среднее профессиональное образование.',
      'https://edu.rosminzdrav.ru/fileadmin/user_upload/documents/mz/2026/435n_14.05.2026_nomenklatura_specialnostei__1___1_.pdf'],
    ['Приказ Минздрава № 436н от 14.05.2026','Должности, варианты подготовки и требования к стажу.',rules[0].url.split('#')[0]],
    ['Программы переподготовки Минздрава',activeCourses.length+' вариантов программ. В каждом маршруте есть ссылка на приказ, если срок подтверждён.',
      'https://fgou-vunmc.ru/nauchno-metodicheskoe-obespechenie-sistemy-obrazovaniya/'],
    ['ФГОС по направлениям ординатуры','Срок обучения по конкретной специальности и условия индивидуального учебного плана.', 'https://fgosvo.ru/fgosvo/index/30'],
    ['Образовательные стандарты','Сроки очного обучения. Ссылки на конкретные ФГОС приведены в маршрутах.', 'https://fgos.ru/'],
  ]
  if (hasClassroomRule(today())) orders.push(['Приказ Минобрнауки № 266 от 24.03.2025','Организация ДПО. Академический час аудиторных занятий равен 45 минутам.',order266])
  return <div className="library">
    <CourseLookup/>
    {orders.map(([name,note,url])=>
      <a className="panel" key={url} href={url} target="_blank" rel="noopener noreferrer">
        <span className="specialty mint"><FileText/></span>
        <span><strong>{name}</strong><small>{note}</small></span>
        <ArrowUpRight size={21}/>
      </a>)}
  </div>
}

function Logo() {
  return <svg viewBox="0 0 42 42" width="38" height="38" role="presentation">
    <rect width="42" height="42" rx="13" fill="var(--primary)"/>
    <path d="M17 7h8v9l9 1v8h-9v9h-8v-9H8v-8h9z" fill="#fff" stroke="#fff" strokeWidth="2" strokeLinejoin="round"/>
    <path d="M14 28l5.3-9.3L29 13l-5.7 9.7Z" stroke="var(--primary)" strokeWidth="1.7" fill="var(--primary)" strokeLinejoin="round"/>
    <circle cx="21.5" cy="20.7" r="1.6" fill="white"/>
  </svg>
}

function readSaved() {
  try {
    return readBookmarks(localStorage.getItem('med-nav-saved'))
  } catch { return [] }
}

function readSession() {
  try { return readModel(sessionStorage.getItem('med-nav-form')) }
  catch { return blank() }
}

export default function App() {
  const [model, setModel]=useState(readSession)
  const [view,setView]=useState(initialView)
  const [hash, setHash]=useState(location.hash)
  const [saved, setSaved]=useState(readSaved)
  const main=useRef(null)
  const [request,setRequest]=useState(null)
  const screen=screenFor(hash)
  const facts=useMemo(()=>navigatorFacts(model.facts),[model.facts])
  const page=screen.page
  const current=page==='graph'?'map':page
  function change(next) {
    if(next.facts!==model.facts && (!request || !next.facts.some(f=>f.name))) setView(initialView)
    setModel(next)
  }
  function navigate(next) {
    const target=screenFor(next)
    if(target.origin==='goal' && target.id) change({...model,mode:'target',goal:target.id,role:target.job?next.slice(next.lastIndexOf('/')):''})
    location.hash='/'+next
  }
  useEffect(()=>{
    const sync=()=>{
      if (screenFor(location.hash).page!=='find') setRequest(null)
      setHash(location.hash)
    }
    window.addEventListener('hashchange',sync)
    return ()=>window.removeEventListener('hashchange',sync)
  },[])
  useEffect(()=>{
    try { sessionStorage.setItem('med-nav-form',JSON.stringify(model)) } catch { /* In-memory mode. */ }
  },[model])
  useEffect(()=>{
    document.title='МедНавигатор · '+(pages[page]?.[2] || (page==='saved'?'Сохранённые':screen.id?'Пути к цели':facts.length?'Направления по анкете':'Каталог направлений'))
    if (page==='find' && request) return
    main.current.focus({preventScroll:true})
    window.scrollTo(0,0)
  },[hash,page,screen.id])
  function clarify(goal,role,field) {
    setRequest({...field,origin:screen.origin,goal})
    change({...model,mode:'target',goal,role})
    navigate('find')
  }
  function edit() {
    if(screen.id) change({...model,mode:'target',goal:screen.id,role:screen.job?hash.slice(hash.lastIndexOf('/')):''})
    else if(screen.origin==='map') change({...model,mode:'education'})
    navigate('find')
  }
  function toggle(id) {
    const next=saved.includes(id)?saved.filter(key=>key!==id):[...saved,id]
    setSaved(next)
    try { localStorage.setItem('med-nav-saved', JSON.stringify(next)) } catch { /* In-memory mode. */ }
  }
  return <>
    <header>
      <div className="wrap header-inner">
        <button className="brand" onClick={()=>navigate('find')}><Logo/><span>Мед<span>Навигатор</span></span></button>
        <nav aria-label="Основные разделы">{Object.entries(pages).map(([id,[label,Icon]])=>
          <button key={id} aria-current={current===id?'page':undefined} onClick={()=>navigate(id)}>
            <Icon size={18}/>{label}</button>)}</nav>
        <button className="saved" aria-label={"Сохранённые, "+saved.length} aria-pressed={page==='saved'}
          onClick={()=>navigate(page==='saved'?'find':'saved')}>
          <Bookmark size={18}/><span>Сохранённые</span><b>{saved.length}</b>
        </button>
      </div>
    </header>
    <main className="wrap" tabIndex={-1} ref={main}>
      {!rules.length ? <section className="panel blank">
        <BookOpenText size={32}/>
        <h1>Действующие требования недоступны</h1>
        <p>В базе нет приказов, действующих сегодня. Подбор маршрутов станет доступен после обновления данных.</p>
      </section> : <>
        {pages[page] && <div className={'hero '+page}>
          <div className="contours" aria-hidden="true"/>
          <img src={hero} alt=""/>
          <div className="intro">
            {page==='find' && <div className="progress">
              <span aria-current="step"><b>1</b>Анкета</span><i/><span><b>2</b>{model.mode==='target'?'Маршрут':'Направления'}</span>
              {model.mode!=='target' && <><i/><span><b>3</b>Маршрут</span></>}
            </div>}
            <h1>{pages[page][2]}</h1>
            <p>{pages[page][3]}</p>
          </div>
        </div>}
        {page==='library' && <Library/>}
        {page==='saved' && <Saved routes={routesFor(facts)} {...{saved,toggle}} open={id=>navigate('saved-map/'+id)}
          home={()=>navigate('find')}/>}
        {page==='find' && <Profile {...{model,change,request}} build={navigate}/>}
        {page==='graph' && <Results {...{facts,saved,toggle,screen,navigate,edit,clarify,view,setView}}
          incomplete={!facts.length && model.facts.some(f=>f.name)}/>}
      </>}
    </main>
    <footer className="wrap"><span>МедНавигатор · Демоверсия</span><span>Действует {rules.length} из {total} направлений</span></footer>
  </>
}
