import type { CV } from "./opencv.types"

/** Remove slowly varying illumination before fitting a faint pupil rim. */
export function prepareIrLocalEye(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  backgroundFraction = 0.48,
  halfResolutionBackground = false
): Uint8Array | null {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 24 ||
    height < 24 ||
    gray.length !== width * height
  ) {
    return null
  }
  const source = new cv.Mat(height, width, cv.CV_8UC1)
  const denoised = new cv.Mat()
  const background = new cv.Mat()
  const reduced = halfResolutionBackground ? new cv.Mat() : null
  try {
    source.data.set(gray)
    // Compact positive outliers otherwise create dark halos in the illumination residual.
    // The original pixels remain untouched for actual corneal-reflection measurements.
    cv.medianBlur(source, background, 5)
    for (let i = 0; i < gray.length; i++) {
      if (gray[i] > background.data[i] + 20) {
        source.data[i] = background.data[i]
      }
    }
    cv.GaussianBlur(source, denoised, new cv.Size(3, 3), 0)
    if (reduced) {
      cv.resize(
        denoised,
        reduced,
        new cv.Size(Math.ceil(width / 2), Math.ceil(height / 2)),
        0,
        0,
        cv.INTER_AREA
      )
      const size = Math.max(
        3,
        Math.round(reduced.cols * backgroundFraction) | 1
      )
      cv.GaussianBlur(reduced, reduced, new cv.Size(size, size), size / 6)
      cv.resize(
        reduced,
        background,
        new cv.Size(width, height),
        0,
        0,
        cv.INTER_LINEAR
      )
    } else {
      const size = Math.max(7, Math.round(width * backgroundFraction) | 1)
      cv.GaussianBlur(denoised, background, new cv.Size(size, size), size / 6)
    }
    return Uint8Array.from(denoised.data, (value, i) =>
      Math.round(
        Math.max(0, Math.min(255, 128 + (value - background.data[i]) * 8))
      )
    )
  } finally {
    source.delete()
    denoised.delete()
    background.delete()
    reduced?.delete()
  }
}
