import { checkMap } from './model.ts'
import type { Scenario } from '../types'

const key = 'front1914.draft'
type Playable = { raw: string | null; map: Scenario | null; error: string }
const denied = '本机地图读取被拒绝，未修改原数据。请检查存储权限。'

export function readPlayable(): Playable {
  let raw: string | null
  try { raw = localStorage.getItem(key) }
  catch { return { raw: null, map: null, error: denied } }
  if (raw === null) return { raw, map: null, error: '' }
  try {
    const result = checkMap(JSON.parse(raw))
    if ('message' in result) return { raw, map: null, error: '本机地图无效，原数据已保留。' + result.message }
    return { raw, map: result.scenario, error: '' }
  } catch {
    return { raw, map: null, error: '本机地图格式损坏，原数据已保留。' }
  }
}

// 只有原始内容仍与大厅读到的版本一致，且替换已确认时，才写入可玩地图槽。
export function savePlayable(previous: Playable, map: Scenario, confirmed: boolean) {
  if (previous.error) return { error: previous.error }
  const checked = checkMap(map)
  if ('message' in checked) return { error: checked.message }
  const raw = JSON.stringify(checked.scenario)
  try {
    if (localStorage.getItem(key) !== previous.raw)
      return { error: '本机地图已在其他页面变更，未覆盖。请先导出当前地图再刷新。' }
  } catch { return { error: denied } }
  if (previous.map && JSON.stringify(previous.map) === raw) return { saved: previous }
  if (previous.map && !confirmed) return { confirm: true as const }
  try {
    localStorage.setItem(key, raw)
    return { saved: { raw, map: checked.scenario, error: '' } }
  } catch {
    return { error: '本机地图保存失败，原数据未改动。请检查剩余空间和写入权限。' }
  }
}
