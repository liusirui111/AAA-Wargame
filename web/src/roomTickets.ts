import type { Room, Side } from './types'

export type Ticket = { type: 'resume'; token: string; code: string; localGame?: boolean; scope?: string }
export type SavedSeat = {
  ticket: Ticket
  updated: number
  note?: string
  noteVersion?: string
  name?: string
  commander?: string
  side?: Side
  theater?: 'east'
  minute?: number
}

const notePrefix = 'front1914.note.'
export const seatNoteLimit = 24

function validNote(value: unknown): value is string {
  return typeof value === 'string' && value.length <= seatNoteLimit && !/[\r\n]/.test(value)
}

// 本机索引只用于分隔备注，键和值均不另存房号、凭证。写入前后仍须逐项核对原席位。
function noteGroup(key: string, t: Ticket) {
  const bytes = new TextEncoder().encode(JSON.stringify([key, t.scope, !!t.localGame, t.code, t.token]))
  let hash = 0x6c62272e07bb014262b821756295c58dn
  for (const byte of bytes) hash = BigInt.asUintN(128, (hash ^ BigInt(byte)) * 0x1000000000000000000013bn)
  return notePrefix + hash.toString(16) + '.'
}

function versions(store: Storage, group: string) {
  const keys: string[] = []
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i)
    if (key?.startsWith(group)) keys.push(key)
  }
  return keys
}

function removeNotes(store: Storage, key: string, ticket: Ticket) {
  for (const version of versions(store, noteGroup(key, ticket))) store.removeItem(version)
}

function legacyRowKey(ticket: Ticket) {
  return legacyKey + (ticket.localGame ? '.solo.' : '.online.') + ticket.code
}

function withNote(store: Storage, key: string, seat: SavedSeat) {
  const group = noteGroup(key, seat.ticket)
  const version = versions(store, group).sort().at(-1)
  const value = version ? store.getItem(version) : null
  return { ...seat, storageKey: key === legacyKey ? legacyRowKey(seat.ticket) : key,
    note: validNote(value) && value ? value : undefined, noteVersion: version }
}

// 每次只写独立的新版本。若核对与落盘之间发生换席、删除或另一页先提交，仅撤销自己的写入。
export function writeSeatNote(store: Storage, seat: SavedSeat & { storageKey: string }, text: string) {
  const legacy = seat.storageKey === legacyRowKey(seat.ticket)
  if (!legacy && !seat.storageKey.startsWith(prefix)) return false
  const key = legacy ? legacyKey : seat.storageKey
  const group = noteGroup(key, seat.ticket)
  const note = text.trim()
  if (!validNote(note)) return false
  function unchanged(exclude?: string) {
    const current = entry(store, key)
    if (!current || !sameTicket(current.ticket, seat.ticket)) return false
    const others = versions(store, group).filter(k => k !== exclude)
    return seat.noteVersion ? others.length === 1 && others[0] === seat.noteVersion : !others.length
  }
  if (!unchanged()) return false
  if (note === (seat.note ?? '')) return true
  const next = group + crypto.getRandomValues(new Uint32Array(4)).join('-')
  store.setItem(next, note)
  if (!unchanged(next) || store.getItem(next) !== note) {
    store.removeItem(next)
    return false
  }
  if (seat.noteVersion) store.removeItem(seat.noteVersion)
  if (!note) store.removeItem(next)
  return true
}

const legacyKey = 'front1914.last'
const prefix = 'front1914.seat.'
export const currentKey = 'front1914.session'

// 桌面本机和代理共用页面来源，代理目的地以桌面注入的服务标识为准。
export function roomScope(page: string, desktop: boolean, serverId: string | undefined, solo: boolean) {
  if (!desktop) return 'web:' + new URL('./ws', page).href
  if (solo) return 'desktop:local'
  if (serverId && /^[a-f0-9]{64}$/.test(serverId)) return 'desktop:remote:' + serverId
}

export function seatBlock(ticket: Ticket, page: string, desktop: boolean, serverId?: string) {
  if (!ticket.scope) {
    if (!ticket.localGame) return '旧联机记录来源不明，已保留'
    if (!desktop && new URL('./ws', page).pathname !== '/ws') return '旧记录缺少服务路径，已保留'
    return ''
  }
  return ticket.scope === roomScope(page, desktop, serverId, !!ticket.localGame) ? '' : '请切回原服务继续'
}

export function ticketKey(key: string | null) {
  return key === null || key === legacyKey || key.startsWith(prefix) || key.startsWith(notePrefix)
}

function isTicket(value: unknown): value is Ticket {
  if (!value || typeof value !== 'object') return false
  const t = value as Ticket
  return t.type === 'resume' && typeof t.code === 'string' && !!t.code && typeof t.token === 'string' &&
    !!t.token && (t.localGame === undefined || typeof t.localGame === 'boolean') &&
    (t.scope === undefined || typeof t.scope === 'string')
}

// 单条旧记录损坏不影响其他房间。只读取已知的席位键，不扫描其他设置的值。
export function parseTicket(raw: string | null): Ticket | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw)
    return isTicket(value) ? value : null
  } catch { return null }
}

export function sameTicket(a: Ticket, b: Ticket) {
  return a.code === b.code && !!a.localGame === !!b.localGame && a.token === b.token && a.scope === b.scope
}

function entry(store: Storage, key: string): SavedSeat | null {
  const raw = store.getItem(key)
  if (!raw) return null
  if (key === legacyKey) {
    const ticket = parseTicket(raw)
    return ticket && { ticket, updated: 0 }
  }
  try {
    const value = JSON.parse(raw)
    if (!isTicket(value?.ticket) || !Number.isSafeInteger(value.updated) || value.updated < 0 ||
      value.updated > 8640000000000000) return null
    if (value.name !== undefined && typeof value.name !== 'string' ||
      value.commander !== undefined && typeof value.commander !== 'string' ||
      value.side !== undefined && value.side !== 'blue' && value.side !== 'red' ||
      value.minute !== undefined && !Number.isSafeInteger(value.minute)) return null
    delete value.note
    delete value.noteVersion
    return value as SavedSeat
  } catch { return null }
}

export function readSeats(store: Storage) {
  const seats: (SavedSeat & { storageKey: string })[] = []
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i)
    if (!key?.startsWith(prefix)) continue
    const saved = entry(store, key)
    if (saved) seats.push(withNote(store, key, saved))
  }
  const legacy = entry(store, legacyKey)
  // 旧客户端会在同一个位置改写战局，切换房间时须取消按住中的恢复操作。
  if (legacy && !seats.some(seat => sameTicket(seat.ticket, legacy.ticket))) {
    seats.push(withNote(store, legacyKey, legacy))
  }
  return seats.sort((a, b) => b.updated - a.updated)
}

// 旧标签页可能持有另一局的唯一记录。其他房间覆盖标签页之前先单独留存，不推定原服务。
export function keepUnknownSession(store: Storage, ticket: Ticket) {
  if (ticket.scope || ticket.localGame || readSeats(store).some(seat => sameTicket(seat.ticket, ticket))) return
  const key = prefix + 'legacy.' + crypto.getRandomValues(new Uint32Array(4)).join('-')
  store.setItem(key, JSON.stringify({ ticket, updated: 0 }))
}

// 每个席位独立写入。键只使用房间号和公开玩家编号，同房不同席、桌面本机和联机互不覆盖。
export function rememberSeat(store: Storage, ticket: Ticket, id: string, room?: Room) {
  const key = prefix + encodeURIComponent(ticket.scope ?? 'unknown') + '.' + (ticket.localGame ? 'solo.' : 'online.') + ticket.code + '.' + id
  const player = room?.players.find(p => p.id === id)
  const previous = entry(store, key)
  const existing = previous && sameTicket(previous.ticket, ticket) ? previous : undefined
  const saved: SavedSeat = {
    ...(room ? { name: room.state.name, commander: player?.name, side: player?.side,
      minute: room.state.minute, theater: room.state.theater } : existing),
    ticket, updated: Date.now(),
  }
  store.setItem(key, JSON.stringify(saved))
  if (previous && !existing) removeNotes(store, key, previous.ticket)
  const legacy = entry(store, legacyKey)
  if (legacy?.ticket.localGame && sameTicket({ ...legacy.ticket, scope: legacy.ticket.scope ?? ticket.scope }, ticket)) {
    const source = withNote(store, legacyKey, legacy)
    const target = withNote(store, key, saved)
    if (source.note && !target.note && !writeSeatNote(store, target, source.note)) return
    const latest = entry(store, legacyKey)
    if (latest && sameTicket(latest.ticket, legacy.ticket)) {
      store.removeItem(legacyKey)
      removeNotes(store, legacyKey, legacy.ticket)
    }
  }
}

export function forgetSeat(store: Storage, ticket: Ticket) {
  const keys: string[] = []
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i)
    if (key && (key.startsWith(prefix) || key === legacyKey)) keys.push(key)
  }
  for (const key of keys) {
    const saved = entry(store, key)
    if (saved && sameTicket(ticket, saved.ticket)) {
      store.removeItem(key)
      removeNotes(store, key, ticket)
    }
  }
}
