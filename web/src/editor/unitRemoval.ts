import type { Scenario, Unit } from '../types'
import { checkDraft, type paint } from './model.ts'

export type UnitRemovalTarget = Readonly<Pick<Unit, 'id' | 'at'>>
type SelectedUnit = Readonly<Pick<Unit, 'id' | 'at' | 'side'>>
export type UnitRemovalPreview = Readonly<{
  base: Scenario
  selected: readonly SelectedUnit[]
  blue: number
  red: number
}> | { message: string }

const stale = '地图或所选部队已变化，请重新选择。'

// 调用方显式传入选中的编号与格号。重复选中同一支只计一次，任何一项失效则整批拒绝。
export function previewUnitRemoval(base: Scenario, targets: readonly UnitRemovalTarget[]): UnitRemovalPreview {
  if (!targets.length) return { message: '请先选择要移除的部队。' }
  const checked = checkDraft(base)
  if ('message' in checked) return checked

  const units = new Map(base.units.map(unit => [unit.id, unit]))
  const selected = new Map<string, SelectedUnit>()
  let blue = 0
  for (const target of targets) {
    const unit = target && units.get(target.id)
    if (!unit || unit.at !== target.at) return { message: stale }
    if (selected.has(unit.id)) continue
    const { id, at, side } = unit
    selected.set(id, Object.freeze({ id, at, side }))
    if (side === 'blue') blue++
  }
  return Object.freeze({ base, selected: Object.freeze([...selected.values()]), blue, red: selected.size - blue })
}

// 复用当前编辑快照，不能用旧预览覆盖重新部署的同号部队。只提交一次，整批可一步撤销。
export function confirmUnitRemoval(current: Scenario, preview: UnitRemovalPreview): ReturnType<typeof paint> {
  if ('message' in preview) return preview
  if (current !== preview.base) return { message: stale }
  const verified = previewUnitRemoval(current, preview.selected)
  if ('message' in verified) return verified
  if (verified.blue !== preview.blue || verified.red !== preview.red ||
    verified.selected.some((unit, i) => unit.side !== preview.selected[i].side)) return { message: stale }

  const ids = new Set(verified.selected.map(unit => unit.id))
  const units = current.units.filter(unit => !ids.has(unit.id))
  return { scenario: { ...current, units } }
}
