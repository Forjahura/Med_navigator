import {useState, useEffect, useRef} from 'react'
import {ArrowUpRight, Bookmark, BookOpenText, Compass, FileText} from 'lucide-react'
import {routesFor, rules, shortDate} from './routes'
import Profile from './Profile'
import {blank, entered, readModel, screenFor} from './journey'
import {Results, Saved} from './Results'
import hero from './map.webp'
import './styles.css'
import './journey.css'
import './network.css'

const pages = {
  find: ['Навигатор', Compass, 'Карьерный маршрут', 'Начните со своего образования или выберите желаемую должность.'],
  library: ['Приказы', BookOpenText, 'Приказы Минздрава', 'Здесь собраны действующие документы, на которых основаны маршруты.'],
}

function Library() {
  const orders = new Map(rules.map(rule => [rule.order, rule]))
  return <div className="library">
    {Array.from(orders.values(), rule =>
      <a className="panel" key={rule.order} href={rule.url.split('#')[0]} target="_blank" rel="noopener noreferrer">
        <span className="specialty mint"><FileText/></span>
        <span>
          <strong>Приказ № {rule.order}{rule.order==='436н' && ' от 14.05.2026'}</strong>
          <small>Квалификационные требования с {shortDate(rule.from)}</small>
        </span>
        <ArrowUpRight size={21}/>
      </a>)}
  </div>
}

function Logo() {
  return <svg viewBox="0 0 42 42" width="38" height="38" role="presentation">
    <rect width="42" height="42" rx="13" fill="#00867d"/>
    <path d="M17 7h8v9l9 1v8h-9v9h-8v-9H8v-8h9z" fill="#fff" stroke="#fff" strokeWidth="2" strokeLinejoin="round"/>
    <path d="M14 28l5.3-9.3L29 13l-5.7 9.7Z" stroke="#00867d" strokeWidth="1.7" fill="#00867d" strokeLinejoin="round"/>
    <circle cx="21.5" cy="20.7" r="1.6" fill="white"/>
  </svg>
}

function readSaved() {
  try {
    const ids = JSON.parse(localStorage.getItem('med-nav-saved') || '[]')
    return Array.isArray(ids) ? [...new Set(ids.filter(id=>rules.some(r=>r.id===id)))] : []
  } catch { return [] }
}

function readSession() {
  try { return readModel(sessionStorage.getItem('med-nav-form')) }
  catch { return blank() }
}

export default function App() {
  const [model, change]=useState(readSession)
  const [hash, setHash]=useState(location.hash)
  const [saved, setSaved]=useState(readSaved)
  const main=useRef(null)
  const screen=screenFor(hash)
  const facts=entered(model.facts)
  // Opening the map directly in a new tab must not invent an education.
  const page=screen.page==='graph' && !screen.id && !facts.length ? 'find' : screen.page
  const current=page==='graph'?'find':page
  function navigate(next) {
    const target=screenFor(next)
    if(target.origin==='goal' && target.id) change({...model,mode:'target',goal:target.id})
    location.hash='/'+next
  }
  useEffect(()=>{
    const sync=()=>setHash(location.hash)
    window.addEventListener('hashchange',sync)
    return ()=>window.removeEventListener('hashchange',sync)
  },[])
  useEffect(()=>{
    if(page==='find' && screen.page==='graph') location.replace('#/find')
  },[page,screen.page])
  useEffect(()=>{
    try { sessionStorage.setItem('med-nav-form',JSON.stringify(model)) } catch { /* In-memory mode. */ }
  },[model])
  useEffect(()=>{
    document.title='МедНавигатор · '+(pages[page]?.[2] || (page==='saved'?'Сохранённые':screen.id?'Пути к цели':'Карта маршрутов'))
    main.current.focus({preventScroll:true})
    window.scrollTo(0,0)
  },[hash,page,screen.id])
  function edit() {
    if(screen.id) change({...model,mode:'target',goal:screen.id})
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
        <nav>{Object.entries(pages).map(([id,[label,Icon]])=>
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
              <span aria-current="step"><b>1</b>Анкета</span><i/><span><b>2</b>Карта маршрутов</span>
            </div>}
            <h1>{pages[page][2]}</h1>
            <p>{pages[page][3]}</p>
          </div>
        </div>}
        {page==='library' && <Library/>}
        {page==='saved' && <Saved routes={routesFor(facts)} {...{saved,toggle}} open={id=>navigate('saved-map/'+id)}
          home={()=>navigate('find')}/>}
        {page==='find' && <Profile {...{model,change}} build={navigate}/>}
        {page==='graph' && <Results {...{facts,saved,toggle,screen,navigate,edit}}/>}
      </>}
    </main>
    <footer className="wrap"><span>МедНавигатор · Демоверсия</span><span>Направлений в базе — {rules.length}</span></footer>
  </>
}
