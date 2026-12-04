import type { Ellipse } from "./eye-tracking.types"
import type { PupilPreviewSample } from "./pupil-preview.types"

// An ellipse's orientation repeats every half turn. Weight it by elongation
// so an arbitrary angle on a nearly round pupil barely affects the outline.
function shapeComponents({ major, minor, angle }: Ellipse) {
  const elongation = (major - minor) / 2
  return [
    (major + minor) / 2,
    elongation * Math.cos(2 * angle),
    elongation * Math.sin(2 * angle),
  ] as const
}

/** Stabilize the visible outline using only accepted frames from the current source. */
export class PupilPreview {
  private previous: PupilPreviewSample | null = null

  reset() {
    this.previous = null
  }

  update(measured: Ellipse | null, timestamp: number): Ellipse | undefined {
    if (!measured) {
      // A brief gap must not draw a stale pupil or discard a useful shape
      // history. The elapsed-time bound below expires it before reacquisition.
      return undefined
    }
    const previous = this.previous
    let displayed = measured
    if (previous) {
      const elapsed = timestamp - previous.timestamp
      const movement = Math.hypot(
        measured.center[0] - previous.measured.center[0],
        measured.center[1] - previous.measured.center[1]
      )
      const jumpDistance = Math.max(3, measured.major * 0.2)
      if (elapsed > 0 && elapsed <= 120 && movement < jumpDistance) {
        const stillness = 1 - movement / jumpDistance
        const dx = previous.displayed.center[0] - measured.center[0]
        const dy = previous.displayed.center[1] - measured.center[1]
        const centerLimit = Math.min(1.25, measured.minor * 0.2)
        const centerWeight = Math.min(
          stillness * Math.exp(-elapsed / 65),
          centerLimit / Math.max(centerLimit, Math.hypot(dx, dy))
        )
        const [mean, axisX, axisY] = shapeComponents(measured)
        const [oldMean, oldAxisX, oldAxisY] = shapeComponents(
          previous.displayed
        )
        const meanChange = oldMean - mean
        const axisChangeX = oldAxisX - axisX
        const axisChangeY = oldAxisY - axisY
        // Bound how far the drawn edge can move from the latest measured edge.
        const edgeLimit = Math.min(2, measured.minor * 0.2)
        const shapeWeight = Math.min(
          // Small center noise should not amplify independent axis noise.
          Math.exp(-elapsed / 100),
          edgeLimit /
            Math.max(
              edgeLimit,
              Math.abs(meanChange) + Math.hypot(axisChangeX, axisChangeY)
            )
        )
        const radius = mean + shapeWeight * meanChange
        const x = axisX + shapeWeight * axisChangeX
        const y = axisY + shapeWeight * axisChangeY
        const elongation = Math.hypot(x, y)
        displayed = {
          ...measured,
          center: [
            measured.center[0] + centerWeight * dx,
            measured.center[1] + centerWeight * dy,
          ],
          major: radius + elongation,
          minor: radius - elongation,
          angle: Math.atan2(y, x) / 2,
        }
      }
    }
    this.previous = { measured, displayed, timestamp }
    return displayed
  }
}
