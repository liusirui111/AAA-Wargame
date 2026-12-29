import test from 'node:test'
import assert from 'node:assert/strict'
import { drawLineHint, extendLine, lineCoverage, lineLimit } from './fieldInput.ts'
import { Camera } from './camera.ts'
import { gestures } from './gestures.ts'

const cells = Array.from({ length: 192 }, (_,at) => ({
  terrain: at === 4 ? 'bridge' : at === 1 || at === 2 ? 'river' : 'plain', sea: at === 2,
}))
function hint(line, mode = 'defend', append = false, pointer = line.at(-1), width = 320, terrain = cells) {
  const words = []
  const camera = {
    width, height: 150, spacing: 32, cell: at => ({ x: at, y: 145 }), hit: p => p.x,
  }
  const pen = {
    save() {}, restore() {}, measureText(text) { return { width: text.length * 12 } },
    fillRect(x,y,w,h) { assert.ok(x >= 0 && x+w <= width && y >= 0 && y+h <= camera.height) },
    fillText(text,x,y,max) { assert.ok(x >= max/2 && x+max/2 <= width && y < camera.height); words.push(text) },
  }
  drawLineHint(pen, camera, terrain, mode, line, append, camera.cell(pointer))
  return words.join('\n')
}

test('Preview counts river and sea in the length, land and bridges in the garrison count', () => {
  const line = Object.freeze([0,1,2,3,4])
  assert.deepEqual(lineCoverage(cells,line),{total:5,holdable:3})
  assert.equal(hint(line),'防线 · 共 5 格 · 可驻守 3 格')
  assert.equal(hint(line,'attack',true),'追加进攻线 · 共 5 格 · 可驻守 3 格')
  assert.match(hint([4]),/共 1 格 · 可驻守 1 格 · 单点集结/)
  assert.equal(hint([]),'')
})

test('A wet-only stroke cannot be submitted; drawing back over land removes the warning', () => {
  const line = [1,2]
  assert.match(hint(line,'defend',true),/追加防线 · 共 2 格 · 可驻守 0 格\n全水域不可提交/)
  extendLine(line,3,96,2)
  assert.equal(hint(line),'防线 · 共 3 格 · 可驻守 1 格')
  extendLine(line,1,96,2)
  assert.match(hint(line),/全水域不可提交/)
})

test('Exact cap, pointer beyond the cap and shortening are distinct, even on a small canvas', () => {
  const line = [0]
  extendLine(line,95,96,2)
  assert.equal(lineLimit,96)
  assert.equal(line.length,96)
  assert.match(hint(line),/共 96 格 · 可驻守 94 格\n已达上限 · 回拖可缩短/)
  const water = cells.map(() => ({ terrain:'river' }))
  assert.match(hint(line,'defend',false,95,320,water),/可驻守 0 格\n全水域已达上限，请回拖/)
  extendLine(line,191,96,2)
  assert.equal(line.at(-1),95)
  assert.match(hint(line,'attack',true,191,196),/追加进攻线 · 共 96 格 · 可驻守 94 格\n超出上限，松开不提交/)
  extendLine(line,10,96,2)
  assert.equal(hint(line),'防线 · 共 11 格 · 可驻守 9 格')
})

// 逐一指定原始采样点，包括没有移动事件、仅在松手时回到线尾的情形。
function stroke(samples, quick = false) {
  const camera = new Camera()
  camera.resize(1280,420,96,16)
  const canvas = Object.assign(new EventTarget(), {
    style: {}, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 12, top: 34 }),
  })
  const calls = []
  const orders = {
    drawing: quick ? null : 'defend', quickStage: 'attack', box: false,
    onDraw: (line,append) => calls.push({line,append}),
  }
  const release = gestures(canvas,camera,()=>{},()=>assert.fail('Unexpected click'),()=>{},{
    orders:()=>orders, friendlyAt:()=>undefined, preview:()=>{},
  })
  for (const [i,sample] of samples.entries()) {
    const type = !i ? 'pointerdown' : i === samples.length - 1 ? 'pointerup' : 'pointermove'
    const p = typeof sample === 'number' ? camera.cell(sample) : sample
    canvas.dispatchEvent(Object.assign(new Event(type),{
      pointerId:1, pointerType:'mouse', button:0, buttons:1, shiftKey:quick, clientX:p.x+12, clientY:p.y+34,
    }))
  }
  release()
  return calls
}

for (const quick of [false,true]) {
  const mode = quick ? 'Shift append' : 'Immediate'
  const row = Array.from({length:96},(_,i)=>i)
  test(mode+' rejects overshoot at release even without a move event', () => {
    assert.deepEqual(stroke([0,191],quick),[])
    assert.deepEqual(stroke([0,95,191],quick),[])
    assert.deepEqual(stroke([0,95,191,287],quick),[])
    assert.deepEqual(stroke([0,95,{x:1,y:1}],quick),[])
    assert.deepEqual(stroke([0,95,191,{x:1300,y:155}],quick),[])
  })
  test(mode+' accepts the exact endpoint, release-only correction and a shortened stroke', () => {
    assert.deepEqual(stroke([0,95],quick),[{line:row,append:quick}])
    assert.deepEqual(stroke([0,95,191,95],quick),[{line:row,append:quick}])
    assert.deepEqual(stroke([0,95,191,87],quick),[{line:row.slice(0,88),append:quick}])
    assert.deepEqual(stroke([0,95,191,94,190],quick),[{line:[...row.slice(0,95),190],append:quick}])
    assert.deepEqual(stroke([95,0,96,0],quick),[{line:row.slice().reverse(),append:quick}])
  })
}
