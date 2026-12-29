import type { Scenario } from '../types'
import { beyondLineLimit, extendLine, lineLimit } from '../map/fieldInput.ts'
import { maxUnits, paint, type Brush } from './model.ts'

type UnitBrush = Extract<Brush, { type: 'unit' }>
type Skip = { at: number; reason: 'occupied' | 'river' | 'sea' }
export type UnitLinePreview = {
  base: Scenario
  line: number[]
  places: number[]
  skipped: Skip[]
  available: number
} & ({ message: string } | { scenario: Scenario })

// 采样点按拖动顺序传入。补线与回划沿用地图手势规则，不修改来稿或调用方的路径。
export function previewUnitLine(base: Scenario, samples: readonly number[], brush: UnitBrush): UnitLinePreview {
  const line: number[] = [], places: number[] = [], skipped: Skip[] = []
  const available = maxUnits - base.units.length
  const preview = { base, line, places, skipped, available }
  for (const at of samples) {
    if (!Number.isInteger(at) || at < 0 || at >= base.cells.length)
      return { ...preview, message: '部署线超出地图，请重新画线。' }
    extendLine(line, at, base.width, base.height)
    if (beyondLineLimit(line, at))
      return { ...preview, message: `部署线最多 ${lineLimit} 格，请缩短后重画。` }
  }

  // 只按可用空格计数，不能在第一个超额格截断后交付部分结果。
  const occupied = new Set(base.units.map(u => u.at))
  for (const at of line) {
    const cell = base.cells[at]
    if (occupied.has(at)) skipped.push({ at, reason: 'occupied' })
    else if (cell.terrain === 'river') skipped.push({ at, reason: cell.sea ? 'sea' : 'river' })
    else places.push(at)
  }
  if (!places.length) return { ...preview, message: '沿线没有可部署的空格。' }
  if (places.length > available)
    return { ...preview, message: `沿线需部署 ${places.length} 支，还可部署 ${available} 支，双方合计上限 ${maxUnits} 支。` }

  // 逐格沿用原编号、部队名称和开局属性，历史记录仅接收最后一个完整快照。
  let scenario = base
  for (const at of places) {
    const result = paint(scenario, at, brush)
    if ('message' in result) return { ...preview, message: result.message }
    scenario = result.scenario
  }
  return { ...preview, scenario }
}

// 确认时传入当前编辑快照，避免旧预览覆盖后续编辑或切换的作品。
export function confirmUnitLine(current: Scenario, preview: UnitLinePreview): ReturnType<typeof paint> {
  if (current !== preview.base) return { message: '地图已变化，请重新预览部署线。' }
  if ('message' in preview) return { message: preview.message }
  return { scenario: preview.scenario }
}
