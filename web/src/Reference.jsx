import {useState} from 'react'
import {ArrowUpRight, FileText, Info, ArrowRight, Plus, Minus, Check, ScanText, ChevronDown} from 'lucide-react'
import {DateControl, NoDates, Source, Select} from './Common'
import {atDate, compare, rules} from './routes'
import preview from './preview.json'

const cases=[
  {id:'aviation',left:'2026-08-31',right:'2026-09-01',text:'Авиационная медицина · 2026'},
  {id:'cardiology',left:'2024-04-04',right:'2024-04-05',text:'Кардиология · 2024'},
]
function Analysis({pair, data}) {
  if (!data || pair.id!==preview.id || pair.left!==cases[0].left || pair.right!==preview.from) return null
  return <details className="ai-run">
    <summary><ScanText size={20}/>Разбор с ИИ · {preview.before} → {preview.after} специальностей
      <small>Сохранённый пример</small><ChevronDown size={19}/></summary>
    <p><strong>Сохранённый запуск DeepSeek.</strong> Модель извлекла перечень специальностей из заранее размеченной ячейки приказа № 436н. Программа сверила цитату, дату вступления в силу и прежние условия из выгрузки.</p>
    <p><strong>Добавлено {preview.added.length}.</strong> {preview.added.join(', ')}.</p>
    <p><strong>Автообновление приостановлено.</strong> Проверено одно условие. Полнота разбора всего приказа пока не подтверждена. Для демонстрации используется отдельно подготовленный набор правил.</p>
  </details>
}

export function Comparison({open}) {
  const [pair, update]=useState(cases[0])
  const data=compare(pair.id,pair.left,pair.right)
  const clinical=atDate(cases[0].right).filter(rule=>rule.paths.some(p=>p.some(c=>c.type==='training')&&p.some(c=>c.type==='retraining')))
  return <div className="compare">
    <div className="row compare-main">
      <div className="field">Специальность переподготовки
        <Select label="Специальность переподготовки" value={pair.id} onChange={id=>update({...pair,id})}>
          {clinical.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
        </Select>
      </div>
      <div className="filters">{cases.map(c=><button key={c.id}
        aria-pressed={pair.id===c.id && pair.left===c.left && pair.right===c.right} onClick={()=>update(c)}>{c.text}</button>)}</div>
    </div>
    <Analysis pair={pair} data={data}/>
    <div className="compare-grid">
      {['left','right'].map((side,i)=>{
        const result=data?.[i]
        return <section className="panel" key={side}>
          <div className="row"><DateControl label={i?'Вторая дата':'Первая дата'} date={pair[side]} setDate={value=>update({...pair,[side]:value})}/>
            {result && <b>№ {result.rule.order}</b>}
          </div>
          {result && <><h2>Основания для перехода <span className="count">{result.names.length}</span></h2>
            <ul>{result.names.map(n=>{
              const unique=result.unique.includes(n)
              const Icon=unique?(i?Plus:Minus):Check
              return <li className={unique?(i?'plus':'minus'):''} key={n}><Icon size={17}/>{n}
                {unique && <small>Только на эту дату</small>}</li>
            })}</ul>
            <Source rule={result.rule}/></>}
        </section>
      })}
    </div>
    {!data && <NoDates reset={today=>update({...pair,
      left: atDate(pair.left).length ? pair.left : today,
      right: atDate(pair.right).length ? pair.right : today,
    })}/>}
    {data && <><div className="callout"><Info size={17}/>Сравниваем только перечень специальностей интернатуры и ординатуры для переподготовки. Показаны проверенные примеры из приказов, без автоматической проверки остальных требований.</div>
      <button className="primary" onClick={()=>open(pair.id,pair.right)}>Посмотреть маршрут на вторую дату <ArrowRight size={17}/></button></>}
  </div>
}

const orders=[
  ['436н','14.05.2026','Квалификационные требования с 1 сентября 2026 года'],
  ['206н','02.05.2023','Требования для высшего образования до 1 сентября 2026 года'],
  ['83н','10.02.2016','Требования для среднего образования до 1 сентября 2026 года'],
  ['72н','19.02.2024','Изменения квалификационных требований по приказу № 206н','https://publication.pravo.gov.ru/document/0001202403250018'],
  ['515н','29.08.2025','Продление срока действия приказов № 206н и № 72н','https://publication.pravo.gov.ru/document/0001202508290049'],
]
export function Library() {
  return <div className="library">
    {orders.map(([number,date,title,url])=><a key={number} className="panel"
      href={url || rules.findLast(r=>r.order===number).url.split('#')[0]} target="_blank" rel="noopener noreferrer">
      <span className="specialty mint"><FileText/></span>
      <span><strong>Приказ № {number} от {date}</strong><small>{title}</small></span><ArrowUpRight size={21}/></a>)}
  </div>
}
