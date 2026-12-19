/**
 * Decode an imported audio file into an AudioBuffer + a persistable data URL,
 * and reduce that buffer into a small min/max peak array suitable for cheap
 * canvas rendering on a timeline track (far fewer points than raw samples).
 */

export interface WaveformPeaks {
  /** One [min, max] pair per downsampled bucket, channel-averaged. */
  min: Float32Array
  max: Float32Array
  /** Source duration in seconds, for mapping buckets back to time. */
  durationSeconds: number
}

/** Shared AudioContext for decoding; created lazily (browsers block autoplay
 * contexts until a user gesture, but decodeAudioData works regardless). */
let sharedContext: AudioContext | null = null
function getAudioContext(): AudioContext {
  if (!sharedContext) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    sharedContext = new Ctor()
  }
  return sharedContext
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read audio file'))
    reader.readAsDataURL(file)
  })
}

/** Decodes a File into an AudioBuffer. Uses a detached copy of the bytes
 * since decodeAudioData detaches/consumes the ArrayBuffer it's given. */
export async function decodeAudioFile(file: File): Promise<AudioBuffer> {
  const arrayBuffer = await file.arrayBuffer()
  const ctx = getAudioContext()
  // Safari/older browsers only support the callback form; the promise form
  // covers current Chrome/Firefox which this tool targets.
  return ctx.decodeAudioData(arrayBuffer.slice(0))
}

/** Decodes a data URL (e.g. one restored from a saved project) back into an
 * AudioBuffer, for recomputing the waveform without re-importing the file. */
export async function decodeDataUrl(dataUrl: string): Promise<AudioBuffer> {
  const res = await fetch(dataUrl)
  const arrayBuffer = await res.arrayBuffer()
  const ctx = getAudioContext()
  return ctx.decodeAudioData(arrayBuffer)
}

/**
 * Reduce an AudioBuffer to `numPoints` [min,max] pairs, averaged across all
 * channels. This is the array actually drawn on the timeline canvas — doing
 * the reduction once (instead of per animation frame) keeps rendering cheap
 * even for long tracks.
 */
export function computeWaveformPeaks(buffer: AudioBuffer, numPoints: number): WaveformPeaks {
  const channels = buffer.numberOfChannels
  const length = buffer.length
  const min = new Float32Array(numPoints)
  const max = new Float32Array(numPoints)
  const samplesPerPoint = Math.max(1, Math.floor(length / numPoints))

  const channelData: Float32Array[] = []
  for (let c = 0; c < channels; c += 1) channelData.push(buffer.getChannelData(c))

  for (let i = 0; i < numPoints; i += 1) {
    const start = i * samplesPerPoint
    const end = Math.min(length, start + samplesPerPoint)
    let lo = 1
    let hi = -1
    for (let s = start; s < end; s += 1) {
      let avg = 0
      for (let c = 0; c < channels; c += 1) avg += channelData[c][s]
      avg /= channels || 1
      if (avg < lo) lo = avg
      if (avg > hi) hi = avg
    }
    if (end <= start) {
      lo = 0
      hi = 0
    }
    min[i] = lo
    max[i] = hi
  }

  return { min, max, durationSeconds: buffer.duration }
}

/** Draws peaks into a canvas 2D context, filling the given pixel rect. */
export function drawWaveform(
  ctx: CanvasRenderingContext2D,
  peaks: WaveformPeaks,
  rect: { x: number; y: number; width: number; height: number },
  color = '#38bdf8',
): void {
  const { x, y, width, height } = rect
  const midY = y + height / 2
  const n = peaks.min.length
  if (n === 0 || width <= 0) return

  ctx.save()
  ctx.beginPath()
  ctx.fillStyle = color
  const step = width / n
  for (let i = 0; i < n; i += 1) {
    const px = x + i * step
    const lo = peaks.min[i]
    const hi = peaks.max[i]
    const barHeight = Math.max(1, (hi - lo) * (height / 2))
    const topY = midY - hi * (height / 2)
    ctx.fillRect(px, topY, Math.max(1, step), barHeight)
  }
  ctx.restore()
}
