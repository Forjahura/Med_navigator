import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Bookmark, BookOpenText, Compass, ArrowRightLeft, GraduationCap, Target} from 'lucide-react'
import {routesFor, today, rules} from './routes'
import Profile, {initial} from './Profile'
import {Results} from './Results'
import {Comparison, Library} from './Reference'
import hero from './map.webp'
import './styles.css'

const pages = {
  find: ['Навигатор', Compass, 'Карьерные маршруты', 'Узнайте, какие специальности вам подходят и что нужно для перехода.'],
  compare: ['Сравнение', ArrowRightLeft, 'Сравнение требований', 'Посмотрите, как менялись условия переподготовки в разных редакциях приказов.'],
  library: ['Приказы', BookOpenText, 'Приказы Минздрава', 'Документы, на которых основаны маршруты в демоверсии.'],
}
const modes = [
  ['education', GraduationCap, 'По образованию'], ['target', Target, 'По цели'],
]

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

function App() {
  const [page, setPage]=useState('find')
  const [mode, setMode]=useState('education')
  const [date, setDate]=useState(today)
  const [facts, setFacts]=useState(initial)
  const [folded, fold]=useState(false)
  const [goal, setGoal]=useState('cardiology')
  const [filter, setFilter]=useState('')
  const [saved, setSaved]=useState(readSaved)
  const routes=routesFor(facts,date)
  function toggle(id) {
    const next=saved.includes(id)?saved.filter(key=>key!==id):[...saved,id]
    setSaved(next)
    try { localStorage.setItem('med-nav-saved', JSON.stringify(next)) } catch { /* Available in memory. */ }
  }
  function navigate(next,tab='education') {
    setPage(next);setMode(tab);setFilter('');fold(tab!=='education')
    window.scrollTo(0,0)
  }
  function onDate(value) {
    setDate(value); setFilter('')
  }
  return <>
    <header>
      <div className="wrap header-inner">
        <button className="brand" onClick={()=>navigate('find')}><Logo/><span>Мед<span>Навигатор</span></span></button>
        <nav>{Object.entries(pages).map(([id,[label,Icon]])=>
          <button key={id} aria-current={page===id && mode!=='saved'?'page':undefined} onClick={()=>navigate(id)}>
            <Icon size={18}/>{label}</button>)}</nav>
        <button className="saved" aria-label={"Сохранённые, "+saved.length} aria-pressed={mode==='saved'} onClick={()=>navigate('find',mode==='saved'?'education':'saved')}>
          <Bookmark size={18}/><span>Сохранённые</span><b>{saved.length}</b>
        </button>
      </div>
    </header>
    <main className="wrap">
      <div className={'hero '+page}>
        <div className="contours" aria-hidden="true"/>
        <img src={hero} alt=""/>
        <div className="intro">
          <h1>{pages[page][2]}</h1>
          <p>{pages[page][3]}</p>
          {page==='find' && <div className="modes">
            {modes.map(([tab,Icon,text])=><button key={tab} onClick={()=>{setMode(tab);setFilter('');fold(tab!=='education')}}
              aria-pressed={mode===tab}><Icon size={19}/>{text}</button>)}
          </div>}
        </div>
      </div>
      {page==='compare' ? <Comparison open={(id,day)=>{setGoal(id);onDate(day);navigate('find','target')}}/> :
       page==='library' ? <Library/> :
       <div className="workspace">
         <Profile folded={folded} fold={fold} facts={facts} date={date} change={items=>{setFacts(items); setFilter('')}}/>
         <Results key={mode} {...{routes,mode,goal,setGoal,date,saved,toggle,filter,setFilter}} setDate={onDate}
           clear={()=>navigate('find',mode==='saved'?'education':'target')}/>
       </div>}
    </main>
    <footer className="wrap"><span>МедНавигатор · Демоверсия</span><span>12 направлений · Требования с сентября 2023 года</span></footer>
  </>
}

createRoot(document.getElementById('root')).render(<App/>)
