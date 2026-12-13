import {useLayoutEffect, useRef, useState} from 'react'

// Edges connect the live bounds of native buttons. Labels can wrap and fonts can
// change size without relying on fixed node positions or a zoomable canvas.
function measure(container) {
  const box=container.getBoundingClientRect()
  const mobile=getComputedStyle(container).getPropertyValue('--stack').trim()==='1'
  const result=[]
  for(const node of container.querySelectorAll('[data-from]')) {
    const end=node.getBoundingClientRect()
    for(const id of node.dataset.from.split(' ')) {
      const start=container.querySelector('[data-node="'+id+'"]')?.getBoundingClientRect()
      if(!start) continue
      const active=node.dataset.active ? node.dataset.active===id : node.dataset.chosen!=='false'
      let x1=start.right-box.left, x2=end.left-box.left
      const y1=start.top+start.height/2-box.top, y2=end.top+end.height/2-box.top
      const mid=(x1+x2)/2
      let d='M'+x1+' '+y1+' C'+mid+' '+y1+' '+mid+' '+y2+' '+x2+' '+y2
      if(mobile) {
        const right=node.dataset.node==='goal'
        x1=(right?start.right:start.left)-box.left
        x2=(right?end.right:end.left)-box.left
        const turn=right?1:-1
        const rail=(right?Math.max(x1,x2):Math.min(x1,x2))+turn*13
        d='M'+x1+' '+y1+' H'+(rail-turn*7)+' Q'+rail+' '+y1+' '+rail+' '+(y1+7)+
          ' V'+(y2-7)+' Q'+rail+' '+y2+' '+(rail-turn*7)+' '+y2+' H'+x2
      }
      result.push({key:id+'-'+node.dataset.node,active,d,x1,x2,y1,y2})
    }
  }
  return result.sort((a,b)=>a.active-b.active)
}

export function Network({children, variant}) {
  const graph=useRef(null)
  const [lines, draw]=useState([])
  useLayoutEffect(()=>{
    const el=graph.current
    const refresh=()=>draw(measure(el))
    refresh()
    const observer=new ResizeObserver(refresh)
    observer.observe(el)
    for(const node of el.querySelectorAll('[data-node]')) observer.observe(node)
    return ()=>observer.disconnect()
  },[children])
  return <div ref={graph} className={'network '+variant}>
    <svg className="edges" width="100%" height="100%" aria-hidden="true">
      {lines.map(({d,active,key,x1,y1,x2,y2})=>
        <g key={key} className={active?'connected':'alternative'}>
          <path d={d} fill="none"/>
          <circle cx={x1} cy={y1} r="3.5"/><circle cx={x2} cy={y2} r="3.5"/>
        </g>)}
    </svg>
    {children}
  </div>
}
