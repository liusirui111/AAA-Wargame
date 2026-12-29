import { useRef } from 'react'
import { Check } from 'lucide-react'
import './SpeedInput.css'

type Props = { speed: number; disabled: boolean; onChange: (v: number) => void }

export function SpeedInput({ speed, disabled, onChange }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const hint = '请输入 1 至 32 的整数倍率，暂停请用暂停键'

  const resume = !disabled && speed === 0
  const advance = '确认或按回车即按输入倍率推进'

  function apply() {
    const field = input.current!
    if (disabled) return
    if (!/^([1-9]|[12][0-9]|3[0-2])$/.test(field.value)) {
      field.setCustomValidity(hint)
      field.reportValidity()
      return
    }
    const value = Number(field.value)
    field.blur()
    onChange(value)
  }

  return (
    <span className="speed-input" title={disabled ? '当前不可调整倍速' : resume ? advance : hint}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter' && event.target === input.current) {
          event.preventDefault()
          if (!event.repeat) apply()
        }
        if (event.key === 'Escape') (event.target as HTMLElement).blur()
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget) && input.current) {
          input.current.value = input.current.defaultValue
          input.current.setCustomValidity('')
        }
      }}>
      <input key={String(disabled) + speed} ref={input} disabled={disabled}
        aria-label="自定义倍速，1 至 32 的整数" aria-description={resume ? advance : undefined} inputMode="numeric" enterKeyHint="done"
        defaultValue={speed > 0 ? speed : ''} placeholder="倍率"
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => event.currentTarget.setCustomValidity('')} />
      <span aria-hidden="true">×</span>
      <button type="button" disabled={disabled} aria-label="确认倍速" aria-description={resume ? advance : undefined}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          if (event.currentTarget === document.activeElement) input.current?.focus()
          apply()
        }}>
        {resume ? <span style={{ fontSize: 11, whiteSpace: 'nowrap' }}>推进</span> : <Check size={15} />}
      </button>
    </span>
  )
}
