/** Bounded linear gain for a dim automatic eye crop. Ignore isolated bright glints.
 * Leave nearly uniform frames alone so read noise cannot become a strong edge.
 * The original camera pixels (including those used to calibrate lenses) stay intact.
 */
export function eyeExposureGain(gray: Uint8Array) {
  const bins = new Uint32Array(256)
  const step = Math.max(1, Math.floor(gray.length / 8192))
  for (let i = 0; i < gray.length; i += step) {
    bins[gray[i]]++
  }
  const count = Math.ceil(gray.length / step)
  let low = -1
  let sum = 0
  for (let level = 0; level < 144; level++) {
    sum += bins[level]
    if (low < 0 && sum >= 0.01 * count) {
      low = level
    }
    if (sum >= 0.98 * count) {
      if (level - low < 16) {
        return 1
      }
      return Math.min(4, 144 / level)
    }
  }
  return 1
}
