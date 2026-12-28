const palette = [
  '#2778aa',
  '#bb553d',
  '#3a805d',
  '#885ca7',
  '#996019',
  '#238489',
  '#a84372',
  '#586bb6',
] as const

export function armyColor(id: number): string {
  if (!Number.isInteger(id) || id < 1 || id > palette.length) {
    throw new RangeError('Invalid army slot')
  }
  return palette[id - 1]
}
