import type { Room, Side } from './types'

export type Ticket = { type: 'resume'; token: string; code: string; localGame?: boolean; scope?: string }
export type SavedSeat = {
  ticket: Ticket
  updated: number
  name?: string
  commander?: string
  side?: Side
  theater?: 'east'
  minute?: number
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
  return key === null || key === legacyKey || key.startsWith(prefix)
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

function same(a: Ticket, b: Ticket) {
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
    return value as SavedSeat
  } catch { return null }
}

export function readSeats(store: Storage) {
  const seats: (SavedSeat & { storageKey: string })[] = []
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i)
    if (!key?.startsWith(prefix)) continue
    const saved = entry(store, key)
    if (saved) seats.push({ ...saved, storageKey: key })
  }
  const legacy = entry(store, legacyKey)
  // 旧客户端会在同一个位置改写战局，切换房间时须取消按住中的恢复操作。
  if (legacy && !seats.some(seat => same(seat.ticket, legacy.ticket))) {
    const mode = legacy.ticket.localGame ? 'solo' : 'online'
    seats.push({ ...legacy, storageKey: legacyKey + '.' + mode + '.' + legacy.ticket.code })
  }
  return seats.sort((a, b) => b.updated - a.updated)
}

// 旧标签页可能持有另一局的唯一记录。其他房间覆盖标签页之前先单独留存，不推定原服务。
export function keepUnknownSession(store: Storage, ticket: Ticket) {
  if (ticket.scope || ticket.localGame || readSeats(store).some(seat => same(seat.ticket, ticket))) return
  const key = prefix + 'legacy.' + crypto.getRandomValues(new Uint32Array(4)).join('-')
  store.setItem(key, JSON.stringify({ ticket, updated: 0 }))
}

// 每个席位独立写入。键只使用房间号和公开玩家编号，同房不同席、桌面本机和联机互不覆盖。
export function rememberSeat(store: Storage, ticket: Ticket, id: string, room?: Room) {
  const key = prefix + encodeURIComponent(ticket.scope ?? 'unknown') + '.' + (ticket.localGame ? 'solo.' : 'online.') + ticket.code + '.' + id
  const player = room?.players.find(p => p.id === id)
  const saved: SavedSeat = {
    ...(room ? { name: room.state.name, commander: player?.name, side: player?.side,
      minute: room.state.minute, theater: room.state.theater } : entry(store, key)),
    ticket, updated: Date.now(),
  }
  store.setItem(key, JSON.stringify(saved))
  const legacy = parseTicket(store.getItem(legacyKey))
  if (legacy?.localGame && same({ ...legacy, scope: ticket.scope }, ticket)) store.removeItem(legacyKey)
}

export function forgetSeat(store: Storage, ticket: Ticket) {
  for (let i = store.length - 1; i >= 0; i--) {
    const key = store.key(i)
    if (!key || !ticketKey(key)) continue
    const saved = entry(store, key)
    if (saved && same(ticket, saved.ticket)) store.removeItem(key)
  }
}
