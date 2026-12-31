import { desktop, WindowControl } from './Desktop'
import { grandCampaign } from './grand'
import { createRoot } from 'react-dom/client'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Layers,
  Eye,
  Landmark,
  Map as MapIcon,
  MapPinned,
  PencilRuler,
  Radio,
  RefreshCw,
  RotateCcw,
  UserRound,
  Users,
} from 'lucide-react'
import { Brand, Modal, SoundSwitch } from './common'
import Guide from './Guide'
import { campaigns } from './campaigns'
import { bridgehead } from './bridgehead'
import { easternFront } from './east'
import { playCue } from './sound'
import Atlas from './Atlas'
import { loadPublicSettlement, useRoom } from './session'
import { SupplyConnection } from './SupplyLabel'
import SavedRooms from './SavedRooms'
import {
  createSettlementDraft, resolveSettlementDraft, SettlementJoinPreview, SettlementSetup,
} from './SettlementSetup'
import type { Scenario, Side } from './types'
import { factionFor, goalSummary, opposing, resolveSettlement, situation } from './victory'
import './style.css'

const Battle = lazy(() => import('./Battle'))
const Preview = lazy(() => import('./Preview'))
const Editor = lazy(() => import('./editor/Editor'))
import { readPlayable, savePlayable } from './editor/playable'
const params = new URLSearchParams(location.search)
const invite = params.get('room')?.toUpperCase() ?? ''
const customSlot = 3 + campaigns.length
const easternSlot = customSlot + 1
const subtitles = [
  'THE MARNE OFFENSIVE', 'THE BATTLE OF THE MARNE', 'THE FOREST PASS', 'RAILS OF THE WEST',
  'COUNTERATTACK AT THE BRIDGE', 'CUSTOM SCENARIO', 'EASTERN FRONT',
]
const briefings = [
  '战线横贯马恩河谷。抢渡中央桥梁，守住两翼城镇，为前线征集援军。',
  '三座渡桥，五处要地。派出骑兵摸清对岸，掩护步兵抢占桥头。',
  '山林遮蔽了敌军。先占高地侦察，再把步兵送进隘口。',
  '铁路将两翼串成一线。主力压上之前，先确保后方补给畅通。',
  '榆石桥的正面只有一格。按 Z 看两路步骑与野炮合击，再派西翼夺取磨坊桥。',
  '沿已知的地形展开侦察，切断对手补给，争夺关键据点。',
  '从波罗的海到加利西亚，俄军与德奥联军争夺三十座城市。沿北、中、南三线调度部队，夺取对手的战略中枢。',
]
const waiting = (
  <div className="loading">
    <Radio /> 正在展开地图…
  </div>
)

function revealRuleError(panel: HTMLElement, field: Element | null) {
  if (!field?.matches('input, select') || !panel.contains(field)) return
  if (getComputedStyle(panel).overflowY !== 'auto') return
  const error = field.closest('.settlement-setting')?.querySelector('[role="alert"]')
  if (!error) return
  const panelBottom = panel.getBoundingClientRect().bottom
  const errorBottom = error.getBoundingClientRect().bottom
  if (errorBottom > panelBottom - 8) panel.scrollTop += errorBottom - panelBottom + 8
}

function App() {
  const [official, setOfficial] = useState<Scenario | null>(null)
  const [failure, setFailure] = useState(false)
  const [playable, setPlayable] = useState(readPlayable)
  const custom = playable.map
  const [replace, setReplace] = useState<Scenario | null>(null)
  const [mapError, setMapError] = useState(playable.error)
  const [scenarioIndex, setScenarioIndex] = useState(() =>
    params.get('theater') === 'east' ? easternSlot : 0,
  )
  const [atlas, setAtlas] = useState(false)
  // 保留旧剧本和本机地图的槽位，东线追加在末尾。
  const maps = [grandCampaign, official, ...campaigns, bridgehead, custom, easternFront]
  const useCustom = scenarioIndex === customSlot
  const [name, setName] = useState(() => {
    try { return localStorage.getItem('front1914.name') ?? '指挥官' }
    catch { return '指挥官' }
  })
  const [mode, setMode] = useState<'solo' | 'create' | 'join'>(invite ? 'join' : 'solo')
  const [code, setCode] = useState(invite)
  const [draft, setDraft] = useState(createSettlementDraft)
  const rulesPanel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (rulesPanel.current) revealRuleError(rulesPanel.current, document.activeElement)
  }, [draft])
  const [lookup, setPreview] = useState<{
    code: string
    data: Awaited<ReturnType<typeof loadPublicSettlement>>
  } | null>(null)
  const preview = lookup?.code === code ? lookup.data : null
  const loadPreview = useCallback(async (roomCode: string, signal: AbortSignal) => {
    const next = await loadPublicSettlement(roomCode, signal)
    if (!signal.aborted) setPreview({ code: roomCode, data: next })
    return next
  }, [])
  const [ally, setAlly] = useState<'germany' | 'austria'>()
  const [side, setSide] = useState<Side>(invite ? 'red' : 'blue')
  const [screen, setScreen] = useState<'menu' | 'editor' | 'preview'>('menu')
  const [how, setHow] = useState(false)
  const [toast, setToast] = useState('')
  const timer = useRef<number>(0)
  const notify = (msg: string) => {
    window.clearTimeout(timer.current)
    setToast(msg)
    timer.current = window.setTimeout(() => setToast(''), 3400)
  }
  const session = useRoom(notify)
  const { room, id, connect, ticket, connection } = session
  const active = maps[scenarioIndex]
  const joining = mode === 'join'
  const result = useMemo(
    () => !joining && active ? resolveSettlementDraft(active, draft) : null,
    [active, draft, joining],
  )
  const configured = useMemo(
    () => active && result?.valid ? { ...active, settlement: result.settlement } : null,
    [active, result],
  )
  const rules = configured && resolveSettlement(configured)
  // 旧东线房与新房可能同名，是否分国由房间规则决定。
  const [legacyRoom, setLegacyRoom] = useState(false)
  const east = joining ? preview?.nationsEnabled === true ||
    (preview?.scenarioName === easternFront.name && preview.rules === 6) : active?.theater === 'east'
  // 未提供分国标记的预览允许玩家明确选择旧房，不重试入席请求。
  const ambiguous = joining && east && preview?.nationsEnabled === undefined
  const national = joining ? preview?.nationsEnabled === true || (ambiguous && !legacyRoom) :
    east && (active?.units.some(u => !!u.nation) || active?.cells.some(c => !!c.nation))
  const nation = national ? (side === 'blue' ? 'russia' : ally) : undefined
  const chooseAlly = national && !nation
  const factions = joining && (!preview || (preview.rules === 6 && !east))
    ? { blue: '蓝方', red: '红方' }
    : factionFor(east ? easternFront : null)
  const intel = useMemo(() => active ? situation(active) : null, [active])
  const heads = intel ? intel.bases.blue.length + intel.bases.red.length : 0
  const busy = connection === 'connecting'
  const inBattle = !!room
  useEffect(() => {
    if (inBattle) setPreview(null)
  }, [inBattle])
  const load = () => {
    setFailure(false)
    fetch('./api/scenario')
      .then((r) => {
        if (!r.ok) throw Error('Scenario unavailable')
        return r.json()
      })
      .then(setOfficial)
      .catch(() => setFailure(true))
  }
  useEffect(load, [])
  const title = room ? room.state.name : joining ? preview?.scenarioName ?? '联机指挥部'
    : active?.theater === 'east' ? active.name : '西线战场'
  useEffect(() => {
    document.title = '战线 1914 · ' + title
  }, [title])
  function toggle(which: typeof mode) {
    if (which === mode || busy) return
    setDraft(createSettlementDraft())
    setCode('')
    setPreview(null)
    setAlly(undefined)
    setLegacyRoom(false)
    setMode(which)
    if (which === 'join') setSide('red')
    else if (mode === 'join') setSide('blue')
  }
  const start = () => {
    const who = name.trim()
    if (!who) {
      notify('请填写指挥官名称')
      return
    }
    if (busy || chooseAlly || (joining ? !preview : !result?.valid)) return
    playCue('start')
    try { localStorage.setItem('front1914.name', who) }
    catch { notify('指挥官名称未保存，请检查本机存储。') }
    if (mode === 'join') {
      connect({ type: 'join', code, side, name: who, ...(nation && { nation }) })
    } else if (active && result?.valid)
      connect({
        type: 'create',
        side,
        ...(nation && { nation }),
        name: who,
        solo: mode === 'solo',
        scenario: scenarioIndex !== 1 ? active : undefined,
        settlement: result.settlement,
      })
  }
  const back = () => setScreen('menu')
  function chooseScenario(i: number) {
    if (i !== scenarioIndex) {
      setAlly(undefined)
      setDraft(createSettlementDraft())
    }
    setScenarioIndex(i)
    setAtlas(false)
    playCue('select')
    if (mode === 'join') toggle('create')
  }
  const useMap = (s: Scenario, confirmed = false) => {
    const result = savePlayable(playable, s, confirmed)
    if (result.confirm) return setReplace(s)
    setReplace(null)
    if (!result.saved) return setMapError(result.error)
    setPlayable(result.saved)
    setDraft(createSettlementDraft())
    setScenarioIndex(customSlot)
    back()
    if (mode === 'join') toggle('create')
    notify('地图已保存在本机，可以开始推演或创建房间')
  }
  const menu = (
    <main className={'foyer' + (east ? ' foyer-east' : '')}>
      <header className="mast">
        <Brand />
        <nav>
          <button disabled={!active || busy} onClick={() => {
            if (joining) toggle('create')
            setScreen('editor')
          }}>
            <PencilRuler />
            地图工坊
          </button>
          <button onClick={() => setHow(true)}>
            <BookOpen />
            指挥手册
          </button>
          <WindowControl />
          <SoundSwitch />
          <span className={'status' + (official ? ' ready' : '')}>
            <b />
            {official ? (desktop ? '桌面版 · 本机就绪' : '服务已连接') : failure ? '服务未连接' : '正在连接'}
          </span>
        </nav>
      </header>
      <div className="stage">
        {joining ? (
          <section className="intro">
            <div className="overline"><span /> 多人联机 <em>◆</em> 加入战局</div>
            <h1 className={(preview?.scenarioName.length ?? 0) > 8 ? 'long' : ''}>
              {preview?.scenarioName ?? '联机指挥部'}
            </h1>
            <div className="theatre">FIELD HEADQUARTERS</div>
            <p className="objective-deck">{national ? '德国与奥匈结盟对抗俄国。各国独立指挥，无人控制的国家由电脑接管。' : '输入房间码查看房主锁定的结算规则。加入后与同阵营指挥官共享视野和指挥权。'}</p>
          </section>
        ) : (
          <section className="intro">
            <div className="overline">
              <span /> {useCustom ? '自定义战役' : east ? '东线战场' : '西线战场'} <em>◆</em>{' '}
              {east ? '1914 年 8 月 17 日' : '1914 年 9 月 6 日'}
            </div>
            <h1 className={(active?.name.length ?? 0) > 8 ? 'long' : ''}>{active?.name ?? '马恩河战役'}</h1>
            <div className="theatre">{subtitles[scenarioIndex]}</div>
            <p className="objective-deck">{briefings[scenarioIndex]}</p>
            <div className="facts">
              <span>
                <MapPinned />
                {active ? active.width + ' × ' + active.height : '—'} 格
              </span>
              <span>
                <Landmark />
                {intel?.cities.length ?? '—'} {scenarioIndex === easternSlot ? '座城市' : '个据点'}
              </span>
              {active?.victoryTarget ? (
                <span><Landmark /> 共 {intel?.total} 分{heads > 0 ? ` · ${heads} 座中枢` : ''}</span>
              ) : (
                <span><Users /> {active?.units.length ?? '—'} 支部队</span>
              )}
            </div>
            <div className="theatre-buttons">
              <button className="preview-link" disabled={busy} onClick={() => setAtlas(true)}>
                <Layers />
                选择战役
              </button>
              <button className="preview-link" disabled={busy || !configured} onClick={() => setScreen('preview')}>
                <Eye />
                战场预览 <ArrowRight />
              </button>
              <button
                className="preview-link theatre-jump"
                disabled={busy}
                onClick={() => chooseScenario(east ? 0 : easternSlot)}
              >
                {east ? '切换西线' : '切换东线'}
              </button>
            </div>
          </section>
        )}
        <section className="orders">
          <div className="brass-corners" />
          <div className="order-heading">
            <i /> <h2>作战部署</h2> <i />
          </div>
          <div className="modes" role="group" aria-label="游戏模式">
            <button disabled={busy} aria-pressed={mode === 'solo'} onClick={() => toggle('solo')}>
              <UserRound />
              单人推演
            </button>
            <button disabled={busy} aria-pressed={mode !== 'solo'} onClick={() => toggle('create')}>
              <Users />
              多人联机
            </button>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              start()
            }}
          >
            <label className="field">
              <span>指挥官代号</span>
              <input
                maxLength={20}
                disabled={busy}
                autoComplete="off"
                value={name}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setName(e.target.value)}
                placeholder="请输入代号"
              />
            </label>
            {mode === 'join' ? (
              <label className="field">
                <span>房间码</span>
                <input
                  autoFocus
                  maxLength={6}
                  disabled={busy}
                  autoComplete="off"
                  placeholder="6 位房间码"
                  value={code}
                  onChange={(e) => {
                    const next = e.target.value.trim().toUpperCase()
                    if (next !== code) {
                      setAlly(undefined)
                      setLegacyRoom(false)
                      setPreview(null)
                    }
                    setCode(next)
                  }}
                />
              </label>
            ) : null}
            <div className="sides">
              <span>{national ? '选择国家 · 德奥同盟' : '选择阵营'}
                {ambiguous && <label style={{ marginLeft: 10, cursor: 'pointer' }}>
                  <input type="checkbox" checked={legacyRoom} disabled={busy}
                    onChange={e => { setLegacyRoom(e.target.checked); setAlly(undefined) }} /> 旧版东线
                </label>}
              </span>
              <div style={national ? { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 } : undefined}>
                {national ? (['russia', 'germany', 'austria'] as const).map(country => (
                  <button type="button" key={country} disabled={busy} aria-pressed={nation === country}
                    onClick={() => {
                      setSide(country === 'russia' ? 'blue' : 'red')
                      setAlly(country === 'russia' ? undefined : country)
                    }}>
                    <span>{country === 'russia' ? '俄国' : country === 'germany' ? '德国' : '奥匈'}</span>
                  </button>
                )) : (['blue', 'red'] as Side[]).map((s) => (
                  <button type="button" key={s} disabled={busy} aria-pressed={side === s} onClick={() => setSide(s)}>
                    <i className={'flag ' + s} />
                    <span>{factions[s]}</span>
                  </button>
                ))}
              </div>
            </div>
            {joining ? (
              <SettlementJoinPreview code={code} loadPreview={loadPreview} />
            ) : active && (
              <div className="lobby-rules" ref={rulesPanel} onFocus={(e) => revealRuleError(e.currentTarget, e.target)}>
                <SettlementSetup key={mode + scenarioIndex} scenario={active} draft={draft} onChange={setDraft} disabled={busy} />
                <div className="mission">
                  {national ? '各国独立指挥，无人控制的国家由电脑接管。' : mode === 'create' ? '最多 8 人联机，同阵营共享指挥权。' :
                    (desktop ? '离线推演 · 对阵' : '对阵') + factions[opposing(side)] + '电脑。'}
                  <span>{configured && rules
                    ? goalSummary(configured) + (rules.timeLimit ? '' : '整局不限时。')
                    : '请展开结算规则，修正标注的设置。'}</span>
                </div>
              </div>
            )}
            {failure && !joining ? (
              <button type="button" className="primary" onClick={load}>
                <RefreshCw />
                重新连接服务器
              </button>
            ) : (
              <button className="primary" disabled={busy || chooseAlly || (joining ? !preview : !result?.valid)}>
                {busy
                  ? '正在连接…'
                  : mode === 'solo'
                    ? '开始推演'
                    : mode === 'create'
                      ? '创建房间'
                      : '加入战局'}
                <ArrowRight />
              </button>
            )}
          </form>
          <div className="order-links">
            <button disabled={busy} onClick={() => toggle(mode === 'join' ? 'create' : 'join')}>
              {mode === 'join' ? '返回创建房间' : '使用房间码加入'}
            </button>
            {ticket && (
              <button key={session.latestKey} disabled={busy} onClick={() => connect(ticket)}>
                <RotateCcw size={14} />
                继续上局
              </button>
            )}
            {!!session.saved.length && <SavedRooms seats={session.saved} busy={busy} />}
          </div>
        </section>
      </div>
      <footer className="lobby-foot">
        <span>
          <MapIcon size={15} /> 战役级实时兵棋
        </span>
        <i /> <span>{joining ? 'MULTIPLAYER' : east ? 'EASTERN FRONT' : 'WESTERN FRONT'} &nbsp; / &nbsp; 1914</span>
      </footer>
    </main>
  )
  return (
    <>
      <Suspense fallback={waiting}>
        {room ? (
          <SupplyConnection.Provider value={session.connectionId}>
            <Battle
              room={room}
              receipt={session.receipt}
              id={id}
              send={session.send}
              previewMarch={session.previewMarch}
              signal={session.signal}
              exit={session.exit}
              notify={notify}
              manual={() => setHow(true)}
            />
          </SupplyConnection.Provider>
        ) : screen === 'editor' && active ? (
          <Editor initial={active} onClose={back} onUse={useMap} notify={notify} />
        ) : screen === 'preview' && configured ? (
          <Preview map={configured} side={side} close={back} />
        ) : (
          menu
        )}
      </Suspense>
      {how && <Guide close={() => setHow(false)} />}
      {atlas && (
        <Atlas
          maps={maps}
          active={scenarioIndex}
          choose={chooseScenario}
          close={() => setAtlas(false)}
        />
      )}
      {connection === 'lost' && (
        <Modal title="与战场失去连接" close={() => session.exit(false)}>
          <div className="modal-body">
            <p>席位已保留。重新连接后将同步最新战况。</p>
            <button className="primary" onClick={session.retry}>
              重新连接
            </button>
          </div>
        </Modal>
      )}
      {mapError && <Modal title="本机地图提示" close={() => setMapError('')}>
        <div className="modal-body">
          <p role="alert">{mapError}</p>
          <p>{screen === 'editor' ? '当前编辑仍在，请先导出地图留存。' : '仍可选择内置战役。'}</p>
          <button className="primary" onClick={() => setMapError('')}>知道了</button>
        </div>
      </Modal>}
      {replace && <Modal title="替换本机地图" close={() => setReplace(null)}>
        <div className="modal-body">
          <p>用「{replace.name}」替换「{custom?.name}」？原地图将被覆盖。</p>
          <button onClick={() => setReplace(null)}>取消</button>
          <button className="primary" onClick={() => useMap(replace, true)}>确认替换</button>
        </div>
      </Modal>}
      {toast && (
        <div role="status" className="toast">
          {toast}
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
