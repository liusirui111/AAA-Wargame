import { useId } from 'react'
import type { ReportCategory } from './map/reportFilter'
import './report-filter.css'

export type { ReportCategory }

const options = [
  ['all', '全部'],
  ['combat', '战斗'],
  ['recruit', '征兵'],
  ['objective', '据点'],
] as const

export function ReportFilter({ value, onChange }: {
  value: ReportCategory
  onChange: (value: ReportCategory) => void
}) {
  const name = useId()
  return (
    <div className="report-filter" role="radiogroup" aria-label="战报分类">
      {options.map(([category, label]) => (
        <label key={category}>
          <input type="radio" name={name} checked={value === category} value={category}
            onChange={() => onChange(category)} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  )
}
