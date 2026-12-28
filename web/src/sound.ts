export type Cue = 'select' | 'order' | 'contact' | 'gun' | 'capture' | 'pause' | 'start' | 'victory' | 'defeat'

type Hit = {
  delay: number
  duration: number
  filter: 'bandpass' | 'lowpass'
  frequency: number
  level: number
}

const storageKey = 'front1914.sound'
const volume = 0.14
const cues: Record<Cue, { cooldown: number; hits: Hit[] }> = {
  select: { cooldown: 70, hits: [
    { delay: 0, duration: 0.041, filter: 'bandpass', frequency: 1150, level: 0.22 },
  ] },
  order: { cooldown: 120, hits: [
    { delay: 0, duration: 0.081, filter: 'bandpass', frequency: 480, level: 0.48 },
    { delay: 0.029, duration: 0.038, filter: 'bandpass', frequency: 1400, level: 0.2 },
  ] },
  contact: { cooldown: 1100, hits: [
    { delay: 0, duration: 0.13, filter: 'bandpass', frequency: 730, level: 0.52 },
    { delay: 0.083, duration: 0.13, filter: 'lowpass', frequency: 270, level: 0.56 },
  ] },
  gun: { cooldown: 1800, hits: [
    { delay: 0, duration: 0.065, filter: 'bandpass', frequency: 660, level: 0.42 },
    { delay: 0.013, duration: 0.44, filter: 'lowpass', frequency: 190, level: 0.8 },
  ] },
  capture: { cooldown: 700, hits: [
    { delay: 0, duration: 0.11, filter: 'bandpass', frequency: 390, level: 0.56 },
    { delay: 0.07, duration: 0.12, filter: 'bandpass', frequency: 950, level: 0.37 },
  ] },
  pause: { cooldown: 220, hits: [
    { delay: 0, duration: 0.086, filter: 'lowpass', frequency: 380, level: 0.57 },
  ] },
  start: { cooldown: 220, hits: [
    { delay: 0, duration: 0.045, filter: 'bandpass', frequency: 1250, level: 0.27 },
    { delay: 0.034, duration: 0.11, filter: 'bandpass', frequency: 520, level: 0.52 },
  ] },
  victory: { cooldown: 1600, hits: [
    { delay: 0, duration: 0.17, filter: 'bandpass', frequency: 330, level: 0.76 },
    { delay: 0.096, duration: 0.33, filter: 'bandpass', frequency: 870, level: 0.44 },
  ] },
  defeat: { cooldown: 1600, hits: [
    { delay: 0, duration: 0.12, filter: 'bandpass', frequency: 480, level: 0.45 },
    { delay: 0.078, duration: 0.43, filter: 'lowpass', frequency: 155, level: 0.81 },
  ] },
}

type Audio = {
  context: AudioContext
  master: GainNode
  noise: AudioBuffer
  resuming: boolean
}

let enabled: boolean | undefined
let audio: Audio | undefined
const lastPlayed: Partial<Record<Cue, number>> = {}

export function soundEnabled(): boolean {
  if (enabled !== undefined) return enabled
  if (typeof window === 'undefined') return true

  try {
    enabled = window.localStorage.getItem(storageKey) !== 'off'
  } catch {
    // 存储被禁用时，开关只在当前页面内生效。
    enabled = true
  }
  return enabled
}

export function setSound(on: boolean): void {
  enabled = on
  if (typeof window === 'undefined') return

  if (audio) audio.master.gain.value = on ? volume : 0
  try {
    window.localStorage.setItem(storageKey, on ? 'on' : 'off')
  } catch {
    // 存储被禁用时仍可立即静音或打开声音。
  }

  if (on) requestAudio()
}

export function playCue(cue: Cue): void {
  requestAudio(cue)
}

function requestAudio(cue?: Cue): void {
  if (typeof window === 'undefined' || !soundEnabled() || window.document.hidden) return

  if (audio?.context.state === 'running') {
    if (cue) play(audio, cue)
    return
  }

  // 首次创建和恢复都需要浏览器认可的用户操作。
  if (!window.navigator.userActivation?.isActive || !window.AudioContext) return
  if (!audio) audio = createAudio()
  if (!audio || audio.resuming) return

  const current = audio
  if (current.context.state === 'running') {
    if (cue) play(current, cue)
    return
  }

  current.resuming = true
  void current.context.resume().then(
    () => {
      current.resuming = false
      if (cue && soundEnabled() && !window.document.hidden && current.context.state === 'running') {
        play(current, cue)
      }
    },
    () => { current.resuming = false },
  )
}

function createAudio(): Audio | undefined {
  let context: AudioContext
  try {
    context = new window.AudioContext()
  } catch {
    // 浏览器拒绝创建音频上下文时保持静音。
    return undefined
  }

  const master = context.createGain()
  master.gain.value = volume
  master.connect(context.destination)

  // 所有反馈共用一秒白噪声，各自用滤波和包络做出质感。
  const noise = context.createBuffer(1, context.sampleRate, context.sampleRate)
  const samples = noise.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1

  return { context, master, noise, resuming: false }
}

function play({ context, master, noise }: Audio, cue: Cue): void {
  const { cooldown, hits } = cues[cue]
  const now = window.performance.now()
  const previous = lastPlayed[cue]
  if (previous !== undefined && now - previous < cooldown) return
  lastPlayed[cue] = now

  for (const hit of hits) {
    const start = context.currentTime + hit.delay
    const end = start + hit.duration
    const source = context.createBufferSource()
    source.buffer = noise

    const filter = context.createBiquadFilter()
    filter.type = hit.filter
    filter.frequency.value = hit.frequency

    const envelope = context.createGain()
    envelope.gain.setValueAtTime(0, start)
    envelope.gain.linearRampToValueAtTime(hit.level, start + 0.006)
    envelope.gain.exponentialRampToValueAtTime(0.001, end)

    source.connect(filter).connect(envelope).connect(master)
    source.onended = () => {
      source.disconnect()
      filter.disconnect()
      envelope.disconnect()
    }
    source.start(start, Math.random() * (noise.duration - hit.duration), hit.duration)
  }
}
