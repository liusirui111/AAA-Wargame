import { Container, Sprite, Texture, TilingSprite, type Application } from 'pixi.js'
import type { FieldOrders, MapProps, Unit } from '../types'
import { Camera } from './camera'
import { combatSites, projectCombat, type CombatPin, type CombatSite } from './combatSites'
import { strategicNames, type LabelBox } from './strategicNames'
import { countryside, sheet, Topography } from './cartography'
import { boundary, center, STEP } from './geometry'
import { arrowKeys, gestures } from './gestures'
import { Fog } from './fog'
import { observation, targetAllowed } from './observation'
import { clamp, line, type Pen, type Point } from './ink'
import {
  counter,
  frame,
  highlight,
  lastContact,
  overviewUnit,
  overviewNames,
  placeName,
  route,
} from './symbols'
import { aim, drawMarchPreview, pending, pulse, ranges, type Effect } from './tactics'
import { drawArmyInk, miniatureBadge } from './armyInk'
import { MiniatureSet } from './miniatures'
import { drawStops, operationalInk, priorityMark } from './operations'
import { drawSupplyCaption, supplyCaption, type SupplyEstimate } from './supplyInk'
import { drawPassages, friendlyPassages, marchPosition } from './passage'
import { recentShots, drawVolley, type Shot } from './volleys'
import { boxedUnits, drawLineHint, drawSelectionBox, type SelectionBox } from './fieldInput'

type Marker = {
  sprite: Sprite
  unit: Unit
  from: Point
  to: Point
  since: number
  anonymous: boolean
  dugIn: boolean
  figure: boolean
}

function mix(a: Point, b: Point, t: number) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

const transition = 185

// 历史战况只绘制当时的军团计划，不向输入层开放任何军令。
const historical: FieldOrders = {
  selected: [],
  activeId: null,
  drawing: null,
  box: false,
  onSelect: () => {},
  onDraw: () => {},
  cancel: () => {},
}

export class MapScene {
  private camera = new Camera()
  private outside = new TilingSprite({ texture: Texture.from(countryside(), true) })
  private map = new Sprite()
  private terrain!: Topography
  private fog?: Fog
  private intel: ReturnType<typeof observation>
  private notes = new Sprite()
  private troops = new Container<Sprite>()
  private markers = new Map<string, Marker>()
  private mesh!: Path2D
  private outline!: Path2D
  private pen!: Pen
  private observer: ResizeObserver
  private release: () => void
  private interrupt: () => void
  private selection: SelectionBox | null = null
  private draft: number[] = []
  private quick?: FieldOrders['quickStage']
  private adding = false
  private pointer: Point | null = null
  private hovered: number | null = null
  private spacing = 0
  private lastView = ''
  private queued = 0
  private previousView?: ReturnType<Camera['viewpoint']>

  viewpoint() {
    return this.camera.viewpoint()
  }

  jumpToView(view: ReturnType<Camera['viewpoint']>) {
    this.interrupt()
    const before = this.camera.viewpoint()
    this.camera.restore(view)
    this.rememberView(before)
    this.invalidate()
  }

  returnToView() {
    if (!this.previousView) return
    this.camera.restore(this.previousView)
    this.previousView = undefined
    this.onHistory?.(false)
    this.invalidate()
  }

  private focusSeq?: number
  private effects: Effect[] = []
  private shots: Shot[] = []
  private sites: CombatSite[] = []
  private lastCombatMinute?: number
  private pins: CombatPin[] = []
  private pinExpiry?: number
  private supply?: SupplyEstimate
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  private models = new MiniatureSet()

  constructor(
    private app: Application,
    private host: HTMLDivElement,
    private props: MapProps,
    private onHistory?: (available: boolean) => void,
    private onCombatPins?: (pins: CombatPin[]) => void,
  ) {
    this.intel = observation(props)
    if (this.intel.state) this.models.load(props.scenario.theater, this.invalidate)
    const canvas = app.canvas as HTMLCanvasElement
    canvas.style.display = 'block'
    canvas.style.touchAction = 'none'
    host.appendChild(canvas)
    app.stage.eventMode = 'none'
    app.stage.addChild(this.outside, this.map, this.notes, this.troops)
    const keys = arrowKeys(this.camera, this.invalidate)
    const pointer = gestures(
      canvas,
      this.camera,
      (p) => {
        this.pointer = p
        this.hover()
      },
      (p, right, append, concentrate) => {
        const cell = this.hit(p)
        if (cell !== null && !this.props.terrainOnly) this.props.onCell(cell, right, append, concentrate)
      },
      this.invalidate,
      {
        orders: () => this.orders,
        focusAt: p => this.hit(p),
        friendlyAt: (p) => {
          const at = this.hit(p, true)
          return this.intel.units.find((u) => u.at === at && u.side === this.props.side)?.id
        },
        boxed: (box) => this.boxed(box),
        preview: (box, draft, quick, append) => {
          this.selection = box
          this.draft = draft
          this.quick = quick
          this.adding = !!append
          this.invalidate()
        },
      },
    )
    this.interrupt = pointer.interrupt
    this.release = () => {
      keys()
      pointer()
    }
    this.observer = new ResizeObserver(() => {
      this.resize()
      if (this.sites.length) this.invalidate()
    })
    this.observer.observe(host)
    if (onCombatPins) {
      host.parentElement?.querySelectorAll('.preview-tools, .preview-map-dock').forEach(el => this.observer.observe(el))
    }
    this.resize()
  }

  private get orders() {
    return this.intel.state && !this.intel.state.winner && !this.props.terrainOnly
      ? this.props.field
      : undefined
  }

  private boxed(box: SelectionBox) {
    return boxedUnits(box, this.props.side, this.markers.values())
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host
    const s = this.props.scenario
    if (!w || !h) return
    const camera = this.camera
    const newSize = camera.cols !== s.width || camera.rows !== s.height
    if (!newSize && w === camera.width && h === camera.height) return
    if (this.selection || this.draft.length) this.interrupt()
    camera.resize(w, h, s.width, s.height)
    this.app.renderer.resize(w, h)
    this.outside.width = w
    this.outside.height = h
    this.pen = sheet(this.app.canvas.width, this.app.canvas.height)
    this.replace(this.notes, this.pen.canvas)
    this.notes.width = w
    this.notes.height = h
    if (newSize) {
      if (this.intel.state && !this.intel.state.winner) camera.openBattle(s)
      this.fog = undefined
      this.mesh = boundary(s.width, s.height, true)
      this.outline = boundary(s.width, s.height)
      this.terrain = new Topography(s)
      this.replace(this.map, this.terrain.canvas)
      this.syncUnits(true)
    }
    this.focus()
    this.invalidate()
  }

  private replace(sprite: Sprite, canvas: HTMLCanvasElement) {
    const old = sprite.texture
    sprite.texture = Texture.from(canvas, true)
    if (old !== Texture.EMPTY) old.destroy(true)
  }

  private rememberView(before: ReturnType<Camera['viewpoint']>) {
    const after = this.camera.viewpoint()
    if (Math.hypot(before.x - after.x, before.y - after.y, before.zoom - after.zoom) > 1e-7) {
      this.previousView = before
      this.onHistory?.(true)
    }
  }

  private focus() {
    const { focus, scenario } = this.props
    if (!focus || focus.seq === this.focusSeq) return
    this.focusSeq = focus.seq
    // 只记录明确的定位命令，小地图拖动、平移和战况推送均不写入。
    const before = this.onHistory && focus.action === 'locate' ? this.camera.viewpoint() : null
    this.camera.stopZoom()
    if (focus.action === 'reset') this.camera.reset()
    if (focus.closeUp) this.camera.zoom(clamp(this.camera.width / 9, 100, 146) / this.camera.spacing)
    if ((focus.action === 'center' || focus.action === 'locate') && focus.at !== undefined) {
      if (focus.action === 'locate' && scenario.width >= 40 && this.camera.spacing < 32) {
        this.camera.zoom(Math.max(36, this.camera.width / 21) / this.camera.spacing)
      }
      const destination = center(focus.at, scenario.width)
      if (focus.overview?.length) {
        // 同屏看见推进起点和拟定阵位，避免目标选好后还要拖回部队。
        const points = [...focus.overview.map((at) => center(at, scenario.width)), destination]
        const xs = points.map((p) => p.x),
          ys = points.map((p) => p.y)
        const left = Math.min(...xs),
          right = Math.max(...xs)
        const top = Math.min(...ys),
          bottom = Math.max(...ys)
        const scale = Math.min(
          this.camera.width / (right - left + STEP * 7),
          this.camera.height / (bottom - top + STEP * 5),
          0.76,
        )
        this.camera.zoom(scale / this.camera.scale)
        this.camera.centerOn({ x: (left + right) / 2, y: (top + bottom) / 2 })
      } else this.camera.centerOn(destination)
      this.effects.push({ at: focus.at, type: 'focus', start: performance.now() })
    }
    if (before) this.rememberView(before)
    if (focus.action === 'in') this.camera.zoom(1.25)
    if (focus.action === 'out') this.camera.zoom(0.8)
    this.invalidate()
  }

  update(next: MapProps) {
    const prev = this.props
    const wasBattle = !!this.intel.state && !this.intel.state.winner
    const theaterChanged = prev.scenario.theater !== next.scenario.theater
    if (this.previousView && (theaterChanged || prev.side !== next.side ||
      prev.scenario.width !== next.scenario.width || prev.scenario.height !== next.scenario.height)) {
      this.previousView = undefined
      this.onHistory?.(false)
    }
    const oldOrders = this.orders
    this.props = next
    const refresh = prev.scenario !== next.scenario || prev.editing !== next.editing || prev.side !== next.side
    // 拖动、缩放和兵模插值只重投影补给线，新战况或改选单位时再搜索。
    if (refresh || prev.selectedId !== next.selectedId) this.supply = undefined
    if (refresh) {
      const before = this.intel.state
      this.intel = observation(next)
      const after = this.intel.state
      if (after) this.models.load(next.scenario.theater, this.invalidate)
      else this.models.release()
      if (
        !next.field ||
        !prev.field ||
        !before ||
        !after ||
        theaterChanged ||
        this.reducedMotion.matches ||
        next.side !== prev.side ||
        after.minute < before.minute ||
        after.winner
      )
        this.shots = []
      else {
        const added = recentShots(before, after, next.side, performance.now())
        if (added.length) this.shots.push(...added)
        this.shots = this.shots.filter((shot) => after.visible?.[shot.at])
      }
    }
    if (
      oldOrders?.drawing !== this.orders?.drawing ||
      oldOrders?.activeId !== this.orders?.activeId ||
      oldOrders?.box !== this.orders?.box ||
      theaterChanged ||
      prev.side !== next.side ||
      prev.editing !== next.editing
    )
      this.interrupt()
    const s = next.scenario
    if (prev.terrainOnly !== next.terrainOnly) {
      this.interrupt()
      this.hover()
      this.invalidate()
    }
    if (this.camera.cols !== s.width || this.camera.rows !== s.height) {
      this.resize()
      return
    }
    if (refresh) {
      if (theaterChanged) this.camera.reset()
      if ((theaterChanged || (!wasBattle && s.theater === 'east')) && this.intel.state && !this.intel.state.winner) {
        this.camera.openBattle(s)
      }
      this.terrain.update(s)
      this.syncUnits(theaterChanged || next.editing || prev.side !== next.side || prev.editing !== next.editing)
      this.invalidate()
    }
    if (
      prev.miniatures !== next.miniatures ||
      prev.overlay !== next.overlay ||
      prev.field !== next.field ||
      prev.selectedId !== next.selectedId ||
      prev.grid !== next.grid ||
      prev.aimMode !== next.aimMode ||
      prev.plannedAt !== next.plannedAt ||
      prev.marchPath !== next.marchPath ||
      prev.deployment !== next.deployment ||
      prev.side !== next.side ||
      prev.editing !== next.editing
    )
      this.invalidate()
    this.focus()
  }

  private syncUnits(reset: boolean) {
    const { width, height } = this.props.scenario
    const { state, visible, units } = this.intel
    if (visible) {
      this.fog ??= new Fog(width, height)
      this.fog.update(visible)
    } else this.fog = undefined
    const now = performance.now()
    this.sites = this.onCombatPins && state && !state.winner
      ? combatSites(state, this.props.side, now, reset ? [] : this.sites, reset ? undefined : this.lastCombatMinute)
      : []
    this.lastCombatMinute = state?.minute
    if (reset || !state) this.effects = []
    const active = new Set(units.map((unit) => unit.id))
    const friendly = new Set(units.filter((unit) => unit.side === this.props.side).map((unit) => unit.at))
    for (const [id, marker] of this.markers) {
      if (active.has(id)) continue
      marker.sprite.destroy(true)
      this.markers.delete(id)
    }
    for (const unit of units) {
      const anonymous = !!state && unit.side !== this.props.side
      const dugIn = unit.stance === 'dig' && (unit.until ?? 0) <= (state?.minute ?? 0)
      const to = anonymous ? center(unit.at, width) : marchPosition(unit, width, friendly)
      const m = this.markers.get(unit.id)
      if (!m) {
        const sprite = Sprite.from(counter(unit, anonymous, dugIn), true)
        sprite.anchor.set(0.5)
        this.troops.addChild(sprite)
        this.markers.set(unit.id, { sprite, unit, from: to, to, since: 0, anonymous, dugIn, figure: false })
        continue
      }
      if (!reset && !anonymous && state) {
        if (m.unit.stance === 'barrage' && unit.stance !== 'barrage' && m.unit.until! <= state.minute) {
          this.effects.push({ at: m.unit.aim!, type: 'impact', start: now })
        }
        if (unit.hp < m.unit.hp) this.effects.push({ at: unit.at, type: 'damage', start: now })
        if (unit.stance === 'scout' && m.unit.stance !== 'scout') {
          this.effects.push({ at: unit.at, type: 'scout', start: now })
        }
      }
      if (
        m.unit.side !== unit.side ||
        m.unit.nation !== unit.nation ||
        m.unit.hp !== unit.hp ||
        m.unit.kind !== unit.kind ||
        m.unit.fighting !== unit.fighting ||
        m.unit.stance !== unit.stance ||
        m.unit.cutOff !== unit.cutOff ||
        m.anonymous !== anonymous ||
        m.dugIn !== dugIn ||
        m.unit.regroupUntil !== unit.regroupUntil
      ) {
        this.replace(m.sprite, counter(unit, anonymous, dugIn))
      }
      m.anonymous = anonymous
      m.dugIn = dugIn
      m.unit = unit
      if (reset || m.to.x !== to.x || m.to.y !== to.y) {
        const snap = reset || anonymous || Math.hypot(m.to.x - to.x, m.to.y - to.y) > STEP * 1.01
        m.from = snap ? to : mix(m.from, m.to, clamp((now - m.since) / transition, 0, 1))
        m.since = snap ? 0 : now
        m.to = to
      }
    }
  }

  private hit(p: Point, selecting = false) {
    // 点击行军中的军标要选中当前占用格，编辑器始终按真实格边拾取。
    if (
      !this.props.editing &&
      !this.props.terrainOnly &&
      !this.orders?.drawing &&
      (selecting || !this.props.aimMode)
    ) {
      for (const { unit, sprite, figure } of this.markers.values()) {
        if (
          Math.abs(sprite.x - p.x) <= sprite.width * (figure ? 0.435 : 0.38) &&
          Math.abs(sprite.y - p.y + (figure ? sprite.height * 0.03 : 0)) <=
            sprite.height * (figure ? 0.445 : 0.35)
        )
          return unit.at
      }
    }
    return this.camera.hit(p)
  }

  private hover() {
    const at = this.pointer && this.hit(this.pointer)
    if (at !== this.hovered) {
      this.hovered = at
      this.props.onHover(at)
      this.invalidate()
    }
  }

  private projectFights(occupied: LabelBox[], busy: boolean) {
    if (!this.onCombatPins || (!this.sites.length && !this.pins.length)) return
    window.clearTimeout(this.pinExpiry)
    const now = performance.now()
    const live = this.sites.filter((site) => !site.until || site.until > now)
    const expiry = Math.min(...live.map((site) => site.until ?? Infinity))
    if (Number.isFinite(expiry)) this.pinExpiry = window.setTimeout(this.invalidate, Math.ceil(expiry - now))
    let pins: CombatPin[] = []
    if (!busy && live.length) {
      const frame = this.host.closest('.map-frame') ?? this.host.parentElement!
      const origin = this.host.getBoundingClientRect()
      const taken = occupied.slice()
      for (const node of frame.querySelectorAll('.preview-tools, .preview-map-dock, .preview-legend, .pause-tag, .sighting, .wide-score, .wide-victory')) {
        const b = node.getBoundingClientRect()
        if (b.width && b.height) taken.push({
          x: b.left - origin.left + b.width / 2, y: b.top - origin.top + b.height / 2, w: b.width, h: b.height,
        })
      }
      pins = projectCombat(this.camera, live, taken)
      for (const p of pins) occupied.push({ x: p.x, y: p.y, w: p.size + 4, h: p.size + 4 })
    }
    if (pins.length === this.pins.length && pins.every((p, i) => {
      const last = this.pins[i]
      return p.at === last.at && p.x === last.x && p.y === last.y && p.size === last.size &&
        p.dx === last.dx && p.dy === last.dy && p.count === last.count && p.kind === last.kind && p.minute === last.minute
    })) return
    this.pins = pins
    this.onCombatPins(pins)
  }

  private invalidate = () => {
    if (!this.queued) this.queued = requestAnimationFrame(this.draw)
  }

  private draw = (now: number) => {
    this.queued = 0
    const { scenario, grid, side, selectedId, editing, aimMode } = this.props
    const cam = this.camera
    if (cam.advance(now)) this.invalidate()
    const view = [cam.x, cam.y, cam.scale, cam.width, cam.height, cam.cols, cam.rows].join(',')
    if (view !== this.lastView) {
      this.lastView = view
      this.props.onViewport?.(cam.viewport())
    }
    if (cam.spacing !== this.spacing) {
      this.spacing = cam.spacing
      this.props.onZoom?.(this.spacing)
    }
    this.outside.tileScale.set(cam.scale)
    this.outside.tilePosition.set(cam.x, cam.y)
    if (this.terrain.prepare(cam, scenario)) this.map.texture.source.update()
    this.map.position.set(cam.x + this.terrain.x * cam.scale, cam.y + this.terrain.y * cam.scale)
    this.map.scale.set(cam.scale / this.terrain.resolution)
    const c = this.pen
    const res = this.app.renderer.resolution
    c.setTransform(res, 0, 0, res, 0, 0)
    c.clearRect(0, 0, cam.width, cam.height)
    c.save()
    c.translate(cam.x, cam.y)
    c.scale(cam.scale, cam.scale)
    this.fog?.draw(c)
    if (grid && (cam.spacing >= 21 || editing))
      line(c, this.mesh, '#59492860', clamp(cam.spacing / 65, 0.55, 1.1) / cam.scale)
    line(c, this.outline, '#fff0ce9e', 3 / cam.scale)
    line(c, this.outline, '#705635aa', 1.2 / cam.scale)
    c.restore()
    const selected = selectedId ? this.markers.get(selectedId) : null
    const { state, units, contacts } = this.intel
    const weighted = (scenario.victoryTarget ?? 0) > 0
    this.troops.visible = !this.props.terrainOnly
    if (this.props.terrainOnly) {
      const avoid: (Point & { w: number; h: number })[] = []
      if (weighted) strategicNames(c, cam, scenario.cells, avoid)
      else {
        for (const objective of [true, false])
          scenario.cells.forEach((cell, i) => {
            if ((cell.name || cell.objective) && !!cell.objective === objective) placeName(c, cam, i, cell, avoid)
          })
        if (cam.spacing < 26) overviewNames(c, cam, scenario.cells, [])
      }
      this.notes.texture.source.update()
      this.app.render()
      this.hover()
      return
    }
    const raw = this.orders
    const orders =
      raw && (this.quick || this.adding)
        ? { ...raw, drawing: this.quick ?? raw.drawing, appending: raw.appending || !!raw.quickStage }
        : raw
    const command = state && !state.winner && selected?.unit.side === side ? selected.unit : null
    if (command && state && !orders?.drawing && (aimMode || !orders || orders.selected.length <= 1)) {
      ranges(c, cam, state, command, units, aimMode)
    }
    if (state) for (const contact of contacts) lastContact(c, cam, contact, state.minute)
    if (selected) highlight(c, cam, selected.unit.at, true)
    if (editing && this.props.deployment) {
      const { line, skipped } = this.props.deployment
      const blocked = new Set(skipped.map(item => item.at))
      for (const at of line) highlight(c, cam, at, !blocked.has(at), blocked.has(at))
    }
    const { plannedAt: planned, marchPath } = this.props
    let preview: number[] | undefined
    if (command && aimMode && planned != null) {
      const valid = targetAllowed(aimMode, command, scenario, units, planned)
      highlight(c, cam, planned, false, !valid)
      if (valid) aim(c, cam, planned, aimMode === 'barrage')
      if (valid && aimMode === 'move' && marchPath?.at(-1) === planned &&
          !orders?.drawing && !orders?.proposal && !orders?.box && !orders?.selected.length) {
        preview = marchPath
      }
    }
    if (
      this.hovered !== null &&
      this.hovered !== planned &&
      this.hovered !== selected?.unit.at &&
      scenario.cells[this.hovered]
    ) {
      const blocked = orders?.drawing
        ? false
        : selected && !selected.anonymous && aimMode
          ? !targetAllowed(aimMode, selected.unit, scenario, units, this.hovered)
          : !editing && scenario.cells[this.hovered].terrain === 'river'
      highlight(c, cam, this.hovered, false, blocked)
      if (command && aimMode && planned == null && !blocked) aim(c, cam, this.hovered, aimMode === 'barrage')
    }
    const figures = !!this.props.miniatures && cam.spacing >= 39 && this.models.ready
    const size = Math.min(cam.spacing, figures ? 151 : 92)
    // 集团军由图线和箭头统一表达，点选成员时再展开该部队的行军路线。
    const following = new Set(
      state?.armies?.flatMap((a) =>
        a.mode === 'idle' || a.paused ? [] : a.members.filter((id) => !a.manual?.includes(id)),
      ),
    )
    const positions = new Map<string, Point>()
    const routes: Unit[] = []
    for (const m of this.markers.values()) {
      const t = clamp((now - m.since) / transition, 0, 1)
      if (t < 1 && m.from !== m.to) this.invalidate()
      const pos = cam.screen(mix(m.from, m.to, t))
      m.figure = figures
      m.sprite.position.set(pos.x, pos.y)
      if (m.unit.side === side) positions.set(m.unit.id, pos)
      m.sprite.visible = !figures && cam.spacing >= 26
      m.sprite.width = figures ? size : (size * 100) / 84
      m.sprite.height = figures ? size : (size * 72) / 84
      if (
        (m === selected || (cam.spacing >= 26 && !following.has(m.unit.id))) &&
        m.unit.side === side &&
        m.unit.path?.length
      ) {
        route(c, cam, pos, m.unit, m === selected)
        routes.push(m.unit)
      }
      if (state && !state.winner && m.unit.side === side && (selected === m || m.unit.stance === 'barrage')) {
        pending(c, cam, m.unit, state, units)
      }
    }
    if (state && (orders || state.armies?.length)) {
      const armies = state.armies?.filter((army) => army.side === side)
      drawArmyInk(c, cam, { ...state, armies }, orders ?? historical, this.draft, positions, figures)
    }
    let supply: SupplyEstimate | undefined
    if (
      state &&
      !state.winner &&
      !orders?.drawing &&
      !orders?.proposal &&
      this.props.overlay &&
      this.props.overlay !== 'normal'
    ) {
      supply = operationalInk(c, cam, state, units, side, positions, this.props.overlay, command, figures, this.supply)
      this.supply = supply
    }
    if (command && preview) drawMarchPreview(c, cam, command.at, preview)
    if (command && !orders?.drawing) drawStops(c, cam, command)
    this.effects = this.effects.filter((effect) => now - effect.start < 900)
    for (const effect of this.effects) pulse(c, cam, effect, now)
    if (this.effects.length) this.invalidate()
    const pieces = [...this.markers.values()]
    if (figures) {
      const badges = new Map<string, number>()
      for (const a of state?.armies ?? []) {
        if (a.side === side) for (const id of a.members) badges.set(id, a.id)
      }
      pieces.sort((a, b) => a.sprite.y - b.sprite.y)
      for (const m of pieces) {
        const { x, y } = m.sprite
        if (x < -size || y < -size || x > cam.width + size || y > cam.height + size) continue
        this.models.paint(c, m.sprite, m.unit, m.anonymous, m.dugIn, size, res, this.props.overlay === 'supply')
        const id = badges.get(m.unit.id)
        if (id && !m.anonymous) miniatureBadge(c, m.sprite, size, id)
      }
    }
    this.shots = this.shots.filter((shot) => now - shot.start < 900)
    if (
      this.shots.length &&
      cam.spacing >= 32 &&
      !this.reducedMotion.matches &&
      !orders?.drawing &&
      !orders?.proposal
    ) {
      for (const shot of this.shots) drawVolley(c, cam, shot, now)
      this.invalidate()
    }
    const avoid =
      cam.spacing >= 26 && !editing
        ? pieces.map((m) => ({
            x: m.sprite.x,
            y: m.sprite.y,
            w: size * 0.88,
            h: size * (figures ? 0.85 : 0.63),
          }))
        : undefined
    if (supply && avoid && selected && command && state) {
      const text = supplyCaption(state, command, supply)
      drawSupplyCaption(c, cam, selected.sprite, text, !!command.cutOff, avoid, size)
    }
    if (
      avoid && state && routes.length && cam.spacing >= 30 &&
      !orders?.drawing && !orders?.proposal && !this.selection && !aimMode &&
      (!this.props.overlay || this.props.overlay === 'normal')
    ) {
      const marks = friendlyPassages(routes, units, side, selectedId)
      drawPassages(c, cam, marks, avoid, figures)
    }
    const blocked: LabelBox[] = avoid ?? pieces.map(({ sprite }) => ({
      x: sprite.x, y: sprite.y, w: Math.max(9, size * .9), h: Math.max(7, size * .68),
    }))
    this.projectFights(blocked, !!(this.selection || aimMode || orders?.drawing || orders?.proposal || orders?.box))
    // 先放据点名，次要地名需要给当前能看见的部队和旗标留白。
    if (weighted) {
      const reserve = (at: number, radius: number) => {
        blocked.push({ ...cam.cell(at), w: radius * 2, h: radius * 2 })
      }
      for (const contact of contacts) reserve(contact.at, size * .38)
      if (planned != null) reserve(planned, size * .45)
      if (orders?.proposal) reserve(orders.proposal.target, size * .42)
      if (orders?.drawing) for (const at of this.draft) reserve(at, size * .24)
      strategicNames(c, cam, scenario.cells, blocked)
    } else {
      for (const objective of [true, false])
        scenario.cells.forEach((cell, i) => {
          if ((cell.name || cell.objective) && !!cell.objective === objective) placeName(c, cam, i, cell, avoid)
        })
      if (cam.spacing < 26) overviewNames(c, cam, scenario.cells, units)
    }
    if (cam.spacing < 26) for (const m of pieces) overviewUnit(c, m.sprite, m.unit, size)
    if (selected) frame(c, selected.sprite, size)
    if (state && orders?.activeId && !orders.drawing && !orders.proposal) {
      const aim = state.armies?.find((a) => a.side === side && a.id === orders.activeId)?.fireAt
      if (aim != null && state.visible?.[aim]) priorityMark(c, cam, aim)
    }
    if (this.selection)
      drawSelectionBox(c, this.selection, this.boxed(this.selection).length, cam.width, cam.height)
    if (orders?.drawing && this.draft.length) {
      const active = state?.armies?.find(a => a.side === side && a.id === orders.activeId)
      drawLineHint(c, cam, scenario.cells, orders.drawing, this.draft, orders.appending, this.pointer, active)
    }
    this.notes.texture.source.update()
    this.app.render()
    this.hover()
  }

  destroy() {
    window.clearTimeout(this.pinExpiry)
    this.models.release()
    cancelAnimationFrame(this.queued)
    this.observer.disconnect()
    this.release()
    this.app.destroy(true, true)
  }
}
