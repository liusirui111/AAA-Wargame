import test from 'node:test'
import assert from 'node:assert/strict'
import { drawLineHint } from './fieldInput.ts'

const plan = (phases, count) => ({
  queue: Array.from({length: phases}, () => ({mode:'attack',line:[1]})),
  manual: Array.from({length: count}, (_,n) => 'b'+n),
})
const row = Array.from({length:96}, (_,i) => i)
function render(army, append=false, draft=[0,1], target=draft.at(-1), water=false) {
  const labels = []
  const width = text => [...text].reduce((sum,ch)=>sum+(ch===' '?4:ch.charCodeAt(0)<256?8:12),0)
  const camera = {width:320,height:120,spacing:32,cell:()=>({x:318,y:117}),hit:()=>target}
  const pen = {
    save(){}, restore(){}, measureText(text){return {width:width(text)}},
    fillRect(x,y,w,h){assert.ok(x>=0 && y>=0 && x+w<=320 && y+h<=120)},
    fillText(text,x,y,max){assert.ok(x-max/2>=0 && x+max/2<=320 && y<120 && max>=width(text));labels.push(text)},
  }
  const cells=row.map(()=>({terrain:water?'river':'plain'}))
  drawLineHint(pen,camera,cells,'defend',draft,append,{x:319,y:110},army)
  return labels
}

test('Redraw clears stages and manual control, append keeps both without changing the army', () => {
  const army=plan(2,63)
  const before=structuredClone(army)
  assert.deepEqual(render(army),['防线 · 共 2 格 · 可驻守 2 格','重画将清空后续 2 段 · 取消 63 支手操'])
  assert.deepEqual(render(army,true),['追加防线 · 共 2 格 · 可驻守 2 格','追加将保留后续 2 段 · 保留 63 支手操'])
  assert.deepEqual(army,before)
})

test('Only nonempty effects are shown, including single-cell orders', () => {
  for (const army of [undefined,{},plan(0,0)]) {
    for(const append of [false,true]) assert.equal(render(army,append).length,1)
  }
  assert.deepEqual(render(plan(0,2),false,[0]),['防线 · 共 1 格 · 可驻守 1 格 · 单点集结','重画将取消 2 支手操'])
  assert.equal(render(plan(2,0))[1],'重画将清空后续 2 段')
  assert.equal(render(plan(0,1),true)[1],'追加将保留 1 支手操')
  assert.equal(render(plan(1,0),true)[1],'追加将保留后续 1 段')
  assert.deepEqual(render(plan(2,2),false,[]),[])
})

test('Water, overshoot and full queues override effects; a valid capped line still warns about loss', () => {
  const army=plan(3,63)
  assert.match(render(army,true)[1],/后续已满 3 段，无法追加/)
  for(const append of [false,true]){
    assert.match(render(army,append,[0],0,true)[1],/^全水域不可提交/)
    assert.match(render(army,append,row,96,true)[1],/^全水域已达上限/)
    assert.match(render(army,append,row,96)[1],/^超出上限，松开不提交/)
  }
  assert.deepEqual(render(army,false,row),['防线 · 共 96 格 · 可驻守 96 格 · 已达上限','重画将清空后续 3 段 · 取消 63 支手操'])
  assert.match(render(plan(2,63),true,row)[1],/保留后续 2 段 · 保留 63 支手操/)
})
