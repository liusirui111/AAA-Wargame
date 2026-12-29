import type { Unit } from '../types'

const verbs = { dig: '构筑中', scout: '侦察中', barrage: '校射中', withdraw: '撤离中' }
export function status(u: Unit, minute: number, speed: number) {
  if (u.routed) return '溃退'
  if (u.regroupUntil && u.regroupUntil > minute) return u.stance === 'withdraw' ? '后撤重整' : '重整'
  if (u.autoAim) return '自动校射'
  if (u.stance === 'dig' && minute >= (u.until ?? 0)) return '固守'
  if (u.stance) return verbs[u.stance]
  if (u.fighting) return '交战'
  if (u.path?.length) return speed ? '行军' : '已接令'
  return '待命'
}
