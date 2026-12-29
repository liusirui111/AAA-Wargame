import type { Army, ArmyOrder } from '../types'

// 只冻结会被整线命令替换的计划与编制，不受阵位进度和成员排列顺序影响。
export function armySnapshot(a: Army): NonNullable<ArmyOrder['expectedArmy']> {
  const line = a.mode === 'attack' ? a.offensive : a.mode === 'defend' ? a.front : []
  return {
    mode: a.mode,
    line: [...(line ?? [])],
    queue: (a.queue ?? []).map(stage => ({ mode: stage.mode, line: [...stage.line] })),
    members: [...a.members].sort(),
    manual: [...(a.manual ?? [])].sort(),
    paused: !!a.paused,
  }
}

export function writesLine(action: ArmyOrder['action']) {
  return action === 'attack' || action === 'defend' || action === 'queue-attack' || action === 'queue-defend'
}
