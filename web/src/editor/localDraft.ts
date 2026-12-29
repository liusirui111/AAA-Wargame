import { checkDraft } from './model.ts'
import type { Scenario } from '../types'

export type DraftReceipt = { key: string; raw: string; scenario: Scenario } | null

const prefix = 'front1914.editor.local.v1.'
export type Draft = { key: string; raw: string; saved: number; scenario: Scenario }

// 不用标签页可继承的会话标识，复制标签或恢复别处草稿都会获得独立写入位置。
export function newSlot() {
  return prefix + crypto.getRandomValues(new Uint32Array(4)).join('-')
}

export function saveDraft(storage: Storage, key: string, scenario: Scenario) {
  if (!key.startsWith(prefix)) throw Error('Invalid draft key')
  const checked = checkDraft(scenario)
  if ('message' in checked) return checked
  const saved = Date.now()
  const raw = JSON.stringify({ saved, scenario: checked.scenario })
  storage.setItem(key, raw)
  return { saved, raw }
}

// 只清理用户刚确认的版本，其他标签页改写后必须重新选择。
export function deleteDraft(storage: Storage, draft: Draft) {
  if (!draft.key.startsWith(prefix) || storage.getItem(draft.key) !== draft.raw) return false
  storage.removeItem(draft.key)
  return true
}

export function readDrafts(storage: Storage) {
  const drafts: Draft[] = []
  let damaged = 0
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (!key?.startsWith(prefix)) continue
    const value = storage.getItem(key)
    if (value === null) continue
    try {
      const record = JSON.parse(value)
      const checked = checkDraft(record?.scenario)
      if ('message' in checked || !Number.isSafeInteger(record.saved) || record.saved <= 0 ||
        record.saved > 8640000000000000) damaged++
      else drafts.push({ key, raw: value, saved: record.saved, scenario: checked.scenario })
    } catch { damaged++ }
  }
  return { drafts: drafts.sort((a,b) => b.saved - a.saved), damaged }
}
