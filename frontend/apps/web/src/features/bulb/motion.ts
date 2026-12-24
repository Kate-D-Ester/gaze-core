import type { Pose } from "./motion.types"
export const zero = (): Pose => [0, 0, 0]
export const clamp = (x: number, b: number) => Math.max(-b, Math.min(x, b))
export function median(xs: number[]) {
  const a = xs.toSorted((a, b) => a - b)
  return a[Math.floor(a.length / 2)]
}
export function baseline(samples: Pose[]) {
  const center = zero()
  const noise = zero()
  for (let i = 0; i < 3; i++) {
    const values = samples.map((p) => p[i])
    center[i] = median(values)
    noise[i] = Math.max(
      0.006,
      1.4826 * median(values.map((v) => Math.abs(v - center[i])))
    )
    if (noise[i] > (i === 2 ? 0.09 : 0.045)) {
      return null
    }
  }
  return { center, noise }
}

export class Motion {
  value = zero()
  last = -Infinity
  private previous = zero()
  private jump: Pose | null = null
  private time = 0
  constructor(private neutral: NonNullable<ReturnType<typeof baseline>>) {
    this.previous = neutral.center
  }
  setNoise(noise: Pose) {
    this.neutral.noise = noise
  }
  update(p: Pose | null, t: number) {
    if (t <= this.time) {
      return this.value
    }
    const dt = Math.min(0.08, (t - this.time) / 1000)
    this.time = t
    const far = (a: Pose, b: Pose) =>
      a.some((x, i) => Math.abs(x - b[i]) > (i === 2 ? 0.65 : 0.38))
    if (p && far(p, this.previous) && (!this.jump || far(p, this.jump))) {
      this.jump = p
      p = null
    } else {
      this.jump = null
    }
    if (p) {
      this.previous = p
      this.last = t
    } else if (t - this.last < 300) {
      return this.value
    }
    const { center, noise } = this.neutral
    this.value = this.value.map((v, i) => {
      const delta = p ? clamp(p[i] - center[i], i === 2 ? 2 : 1.8) - v : -v
      const speed = Math.abs(delta) / noise[i]
      const tau = !p ? 0.38 : 0.032 + 0.28 / (1 + (speed / 3) ** 2)
      const gain = p ? speed / (speed + 1.2) : 1
      return (
        v +
        clamp(delta * gain * (1 - Math.exp(-dt / tau)), dt * (i === 2 ? 3 : 5))
      )
    }) as Pose
    return this.value
  }
}
