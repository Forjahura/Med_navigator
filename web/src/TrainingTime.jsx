import {useState} from 'react'
import {CalendarDays, ArrowUpRight} from 'lucide-react'
import {FactSelect} from './Common'
import {today, types} from './routes'
import {activeCourses, defaultLoad, estimate, formatMonths, monthlyLoad, residencies, studyOptions, totalMonths} from './duration'
import './duration.css'

const number = new Intl.NumberFormat('ru-RU', {maximumFractionDigits:2})
function Hours({info, weekly}) {
  const months=estimate(info.hours,Number(weekly))
  return <>
    {months && <strong>≈ {formatMonths(months)}</strong>}
    <small>{info.minimum ? 'Минимальный объём' : 'Объём программы'} · {number.format(info.hours)} акад. ч</small>
    <div className="documents">{info.sources.map(s=>
      <a key={s.order} href={s.url} target="_blank" rel="noreferrer" title={s.reference}>№ {s.order}{s.variant && ' · '+s.variant}<ArrowUpRight size={13}/></a>)}</div>
  </>
}

function PeriodRow({row, value, select, weekly}) {
  const {step:item,options}=row
  const {name,info,type}=options[value] ?? {type:item.type}
  const label=item.also ? 'Высшее образование' : types[type==='training'?'residency':type]
  return <div className="period-row">
    <div>
      <b>{label}</b>
      {options.length===1 ? <span>{item.also && types[type]+' · '}{name}</span> :
        <select aria-label={'Программа для расчёта · '+label} value={value} onChange={e=>select(e.target.value)}>
          <option value="">Выберите программу</option>
          {options.map((o,i)=><option key={i} value={i}>{item.also && types[o.type]+' · '}{o.name}</option>)}
        </select>}
      {item.type==='training' && <small>Срок указан для ординатуры.</small>}
      {item.state==='pending' && <small>Показана полная длительность программы.</small>}
    </div>
    <div className="period-value">
      {!name ? <small>Срок зависит от программы</small> :
        !info ? <small>Уточните срок в учебной организации</small> :
        info.hours ? <Hours info={info} weekly={weekly}/> :
        <>
          {info.years ? <strong>{info.minimum && 'От '}{formatMonths(info.years*12)} очно</strong> :
            <>{info.months9 && <span>После 9 классов · {formatMonths(info.months9)}</span>}
              <span>После 11 классов · {formatMonths(info.months11)}</span></>}
          <a href={info.url} target="_blank" rel="noreferrer" title={info.order}>{info.reference}<ArrowUpRight size={13}/></a>
        </>}
    </div>
  </div>
}

function PriorTraining() {
  return <p>Для новой ординатуры указан полный срок по ФГОС. Зачёт ранее изученных дисциплин и возможность сокращения срока по индивидуальному плану нужно согласовать с вузом.</p>
}

export function Duration({path, rule, weekly, setWeekly, prior, showDuration}) {
  const [choices,setChoices]=useState({})
  if (rule.closed) return null
  const items=showDuration ? path.steps.filter(s=>['degree','bachelor','master','college','residency','training','retraining','advanced'].includes(s.type)
    && s.state!=='done' && s.state!=='ineligible' && (!s.before || s.before>today())) : []
  const rows=items.map(item=>studyOptions(rule,item))
  const indices=rows.map((row,i)=>choices[path.id]?.[i] ?? row.initial)
  const showHours=rows.some(row=>row.options.some(o=>o.info?.hours))
  // A change of load can move a different path into first place. Keep the
  // same input mounted and editable even when that path has no course hours.
  const adjust=showHours || (showDuration && weekly!==defaultLoad)
  const total=items.some(s=>s.state==='pending') ? null : totalMonths(rows.map((row,i)=>row.options[indices[i]]?.info),Number(weekly))
  if (!items.length && !adjust) return null
  return <TimePanel title="Сроки обучения" weekly={adjust?weekly:null} setWeekly={setWeekly} total={total}>
    {adjust && !showHours && <p>Нагрузка влияет на сравнение вариантов с переподготовкой.</p>}
    {rows.map((row,i)=><PeriodRow key={i} row={row} weekly={weekly} value={indices[i]}
      select={value=>setChoices({...choices,[path.id]:{...choices[path.id],[i]:value}})}/>)}
    {prior && items.some(s=>['residency','training'].includes(s.type)) && <PriorTraining/>}
  </TimePanel>
}

function TimePanel({title, weekly, setWeekly, total, children}) {
  const showHours=weekly!==null
  const monthly=monthlyLoad(Number(weekly))
  return <section className="durations">
    <div className="row">
      <h3><CalendarDays size={19}/>{title}</h3>
      {showHours && <label>Акад. ч в неделю
        <input type="number" min="1" max="168" step="1" value={weekly} onChange={e=>setWeekly(e.target.value)}/>
      </label>}
      {total && <strong>Обучение суммарно · {total}</strong>}
    </div>
    {children}
    {showHours && <p>
      {monthly ? <>При такой нагрузке в среднем {number.format(monthly)} акад. ч в месяц.
        Объём программы делим на месячную нагрузку из расчёта 52 недели в году.
        Точный график определяет учебная организация.</> : <b>Введите целое число от 1 до 168.</b>}
    </p>}
  </section>
}

const residencyNames=residencies.map(r=>r.name)
const courseNames=activeCourses.map(c=>c.name+' · '+(c.level==='vo'?'ВО':'СПО')+' · № '+c.order+(c.variant?' · '+c.variant:''))
function ResidencyLookup() {
  const [name,choose]=useState('')
  const program=residencies.find(p=>p.name===name)
  return <TimePanel title="Срок ординатуры" weekly={null}>
    <div className="period-row">
      <div>
        <b>Специальность ординатуры</b>
        <FactSelect label="Специальность ординатуры" options={residencyNames} value={name} onChange={choose}/>
      </div>
      <div className="period-value">
        {program ? <>
          <strong>{formatMonths(program.years*12)} очно</strong>
          <small>{program.order}</small>
          <a href={program.url} target="_blank" rel="noreferrer">{program.reference}<ArrowUpRight size={13}/></a>
        </> : <small>В справочнике {residencies.length} программ ординатуры с подтверждённым сроком.</small>}
      </div>
    </div>
    <PriorTraining/>
  </TimePanel>
}

export function CourseLookup() {
  const [residency,setResidency]=useState(false)
  return <div className="lookup">
    <div className="time-tabs" role="group" aria-label="Вид обучения">
      <button aria-pressed={!residency} onClick={()=>setResidency(false)}>Переподготовка</button>
      <button aria-pressed={residency} onClick={()=>setResidency(true)}>Ординатура</button>
    </div>
    {residency ? <ResidencyLookup/> : <RetrainingLookup/>}
  </div>
}

function RetrainingLookup() {
  const [weekly, setWeekly]=useState(defaultLoad)
  const [name,choose]=useState('')
  const course=activeCourses[courseNames.indexOf(name)]
  return <TimePanel title="Расчёт срока переподготовки" weekly={weekly} setWeekly={setWeekly}>
    <div className="period-row">
      <div>
        <b>Типовая программа</b>
        <FactSelect label="Типовая программа" options={courseNames} value={name} onChange={choose}
          placeholder="Название или номер приказа"/>
        {course && <a href={course.officialUrl} target="_blank" rel="noreferrer">
          Приказ от {course.date} · официальная публикация<ArrowUpRight size={13}/>
        </a>}
      </div>
      <div className="period-value">
        {course ? <Hours info={{hours:course.hours,sources:[course]}} weekly={weekly}/> :
          <small>Выберите программу для своего уровня образования. Условия поступления можно проверить в навигаторе.</small>}
      </div>
    </div>
  </TimePanel>
}
