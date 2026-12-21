import test from 'node:test'
import assert from 'node:assert/strict'
import {forJob, routesFor} from '../src/routes.js'
import {residencyNote} from '../src/residencyNote.js'

const day='2026-12-21'
const degree={type:'degree',name:'Лечебное дело',date:'2022-10-22'}
const virology={type:'residency',name:'Вирусология'}
const therapy={type:'residency',name:'Терапия',date:'2025-06-30'}
const example=[degree,virology]
function note(name,facts=example,job='') {
  const rule=routesFor(facts,null,{day}).find(r=>r.name===name && r.level==='vo')
  return residencyNote(forJob(rule,job),facts)
}

test('Гериатрия объясняет незачёт вирусологии и раскрывает только семь профилей для переподготовки',()=>{
  const {message,names,label}=note('Гериатрия')
  assert.match(message,/Вирусология.+не входит.+переподготовки.+Гериатрия/)
  assert.ok(label)
  assert.deepEqual(names,['Кардиология','Неврология','Общая врачебная практика (семейная медицина)',
    'Ревматология','Скорая медицинская помощь','Терапия','Эндокринология'])
})

test('Выполненное условие, подходящая альтернатива или проверка даты исключают отказ по профилю',()=>{
  assert.equal(note('Вирусология'),null)
  assert.equal(note('Гериатрия',[...example,therapy]),null)
  assert.equal(note('Гериатрия',[...example,{...therapy,type:'internship'}]),null)
  assert.equal(note('Гериатрия',[...example,{...therapy,date:'2021-03-01'}]),null)
  assert.equal(note('Детская онкология-гематология',[...example,{type:'residency',name:'Детская онкология'}]),null)
  assert.equal(note('Гериатрия',[...example,{...therapy,inProgress:true,date:'2028-06-30'}]),null)
})

test('Для прямой ординатуры, единственного основания и конкретной должности указано точное требование',()=>{
  const direct=note('Нейрохирургия')
  assert.match(direct.message,/Вирусология.+ординатура по специальности «Нейрохирургия»/)
  assert.doesNotMatch(direct.message,/интернатура/)
  assert.match(note('Косметология').message,/переподготовки.+интернатура или ординатура.+Дерматовенерология/)
  assert.equal(note('Хирургия',example,'Врач-хирург'),null)
  assert.match(note('Хирургия',example,'Судовой врач').message,/Вирусология.+Хирургия/)
})

test('Для групп учитываются зачтённые записи и отдельное требование к укрупнённой группе',()=>{
  assert.equal(note('Клиническая лабораторная диагностика'),null)
  assert.equal(note('Медицинская микробиология'),null)
  assert.match(note('Остеопатия').message,/Вирусология.+автоматически.+Клиническая медицина/)
  assert.equal(note('Остеопатия',[...example,therapy]),null)
})

test('У каждого диплома свой перечень оснований, добавление подходящего диплома снимает пояснение',()=>{
  const facts=[degree,{type:'residency',name:'Эпидемиология'}]
  const {names,message}=note('Бактериология',facts)
  assert.match(message,/с вашим дипломом/)
  assert.ok(!names.includes('Эпидемиология'))
  assert.ok(names.includes('Вирусология'))
  assert.equal(note('Бактериология',[...facts,{type:'degree',name:'Медико-профилактическое дело'}]),null)
  assert.equal(note('Бактериология',[...facts,virology]),null)
})

test('Нерелевантные и незавершённые записи не дают лишних сообщений',()=>{
  for(const facts of [[],[degree],[virology],[degree,{...virology,inProgress:true}],
    [degree,{...virology,date:'2028-01-01'}]]) assert.equal(note('Гериатрия',facts),null)
  for(const goal of ['Медицинский массаж','Лечебное дело','Сексология','Ортодонтия']) assert.equal(note(goal),null)
  const message=note('Гериатрия',[...example,virology,{type:'residency',name:'Офтальмология'}]).message
  assert.match(message,/«Вирусология» и «Офтальмология» не входят/)
})
