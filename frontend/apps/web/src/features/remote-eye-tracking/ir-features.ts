import { detectSpatialPupil } from "../eye-tracking/detection"
import type { Ellipse } from "../eye-tracking/eye-tracking.types"
import type { CV } from "../eye-tracking/opencv.types"
import type {
  Glint,
  IrEyeDetection,
  IrEyeOptions,
  IrFeatureResult,
  IrPupilCandidate,
  IrReference,
  IrTrackingState,
} from "./ir-features.types"
import type { Point } from "./remote-eye-tracking.types"
export type {
  IrEyeDetection,
  IrEyeOptions,
  IrReference,
  IrTrackingState,
} from "./ir-features.types"
const referenceLifetimeMs = 250
/** Median raw pupil interior keeps enhancement from changing glint/saturation identity. */
function interiorIntensity(
  gray: Uint8Array,
  width: number,
  height: number,
  pupil: Ellipse
): number {
  const values: number[] = []
  const c = Math.cos(pupil.angle)
  const s = Math.sin(pupil.angle)
  const radius = Math.ceil(pupil.major)
  for (
    let y = Math.max(0, Math.floor(pupil.center[1] - radius));
    y < Math.min(height, pupil.center[1] + radius);
    y++
  ) {
    for (
      let x = Math.max(0, Math.floor(pupil.center[0] - radius));
      x < Math.min(width, pupil.center[0] + radius);
      x++
    ) {
      const dx = x - pupil.center[0]
      const dy = y - pupil.center[1]
      if (
        ((c * dx + s * dy) / pupil.major) ** 2 +
          ((-s * dx + c * dy) / pupil.minor) ** 2 <
        0.64
      ) {
        values.push(gray[y * width + x])
      }
    }
  }
  values.sort((a, b) => a - b)
  return values[Math.floor(values.length / 2)] ?? 255
}
function compactGlints(
  gray: Uint8Array,
  width: number,
  height: number,
  pupil: Ellipse,
  pupilIntensity: number,
  minimumContrast: number
): Glint[] {
  const margin = Math.ceil(pupil.major * 1.8)
  const left = Math.max(0, Math.floor(pupil.center[0] - margin))
  const top = Math.max(0, Math.floor(pupil.center[1] - margin))
  const right = Math.min(width - 1, Math.ceil(pupil.center[0] + margin))
  const bottom = Math.min(height - 1, Math.ceil(pupil.center[1] + margin))
  let peak = 0
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      peak = Math.max(peak, gray[y * width + x])
    }
  }
  if (peak - pupilIntensity < minimumContrast) {
    return []
  }
  const cutoff = Math.max(pupilIntensity + minimumContrast, peak - 25)
  const regionWidth = right - left + 1
  const regionHeight = bottom - top + 1
  const visited = new Uint8Array(regionWidth * regionHeight)
  const queue = new Int32Array(visited.length)
  const candidates: Glint[] = []
  const c = Math.cos(pupil.angle)
  const s = Math.sin(pupil.angle)
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const seed = (y - top) * regionWidth + x - left
      if (visited[seed] || gray[y * width + x] < cutoff) {
        continue
      }
      visited[seed] = 1
      let head = 0
      let tail = 1
      let sumX = 0
      let sumY = 0
      let sumIntensity = 0
      let minX = x
      let maxX = x
      let minY = y
      let maxY = y
      let edge = false
      queue[0] = seed
      while (head < tail) {
        const index = queue[head++]
        const px = left + (index % regionWidth)
        const py = top + Math.floor(index / regionWidth)
        sumX += px
        sumY += py
        sumIntensity += gray[py * width + px]
        minX = Math.min(minX, px)
        maxX = Math.max(maxX, px)
        minY = Math.min(minY, py)
        maxY = Math.max(maxY, py)
        if (px === left || px === right || py === top || py === bottom) {
          edge = true
        }
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx
            const ny = py + dy
            if (nx < left || nx > right || ny < top || ny > bottom) {
              continue
            }
            const neighbor = (ny - top) * regionWidth + nx - left
            if (!visited[neighbor] && gray[ny * width + nx] >= cutoff) {
              visited[neighbor] = 1
              queue[tail++] = neighbor
            }
          }
        }
      }
      const boxWidth = maxX - minX + 1
      const boxHeight = maxY - minY + 1
      const maxArea = Math.max(12, Math.PI * pupil.major * pupil.minor * 0.05)
      const fill = tail / (boxWidth * boxHeight)
      if (
        edge ||
        tail < 2 ||
        tail > maxArea ||
        fill < 0.4 ||
        Math.max(boxWidth, boxHeight) > Math.max(5, pupil.major * 0.65) ||
        Math.max(boxWidth, boxHeight) / Math.min(boxWidth, boxHeight) > 2.5
      ) {
        continue
      }
      const center: Point = [sumX / tail, sumY / tail]
      const dx = center[0] - pupil.center[0]
      const dy = center[1] - pupil.center[1]
      // Only accept reflections in the pupil/corneal neighborhood, not distant spectacle highlights.
      if (
        Math.hypot(
          (c * dx + s * dy) / pupil.major,
          (-s * dx + c * dy) / pupil.minor
        ) > 1.45
      ) {
        continue
      }
      const ringRadius = Math.max(boxWidth, boxHeight) * 0.85 + 2
      const ring: number[] = []
      for (let i = 0; i < 24; i++) {
        const angle = (i * Math.PI) / 12
        const rx = Math.round(center[0] + Math.cos(angle) * ringRadius)
        const ry = Math.round(center[1] + Math.sin(angle) * ringRadius)
        if (rx >= 0 && rx < width && ry >= 0 && ry < height) {
          ring.push(gray[ry * width + rx])
        }
      }
      ring.sort((a, b) => a - b)
      const contrast =
        sumIntensity / tail - (ring[Math.floor(ring.length / 2)] ?? 255)
      if (contrast < 35) {
        continue
      }
      candidates.push({
        center,
        radius: Math.max(boxWidth, boxHeight) / 2,
        quality: Math.min(1, contrast / 90) * Math.min(1, fill / 0.65),
      })
    }
  }
  return candidates
}
function associateGlint(
  candidates: Glint[],
  pupil: Ellipse,
  previous: IrReference | null,
  referenceMotionCompensated: boolean
): Glint | null {
  let predicted = pupil.center
  if (previous) {
    predicted = previous.glint
    if (!referenceMotionCompensated) {
      predicted = [
        previous.glint[0] + pupil.center[0] - previous.pupil.center[0],
        previous.glint[1] + pupil.center[1] - previous.pupil.center[1],
      ]
    }
  }
  const radius = Math.sqrt(pupil.major * pupil.minor)
  const ranked = candidates
    .map((candidate) => ({
      candidate,
      distance:
        Math.hypot(
          candidate.center[0] - predicted[0],
          candidate.center[1] - predicted[1]
        ) / radius,
    }))
    .sort((a, b) => a.distance - b.distance)
  const best = ranked[0]
  if (!best || (previous && best.distance > 0.65)) {
    return null
  }
  // Without an identified illuminator, ambiguous bright points are insufficient evidence.
  if (ranked[1] && ranked[1].distance - best.distance < 0.18) {
    return null
  }
  return best.candidate
}
/** Compare independent fresh fits, never a remembered iris center. */
function isNestedPupil(
  smaller: IrPupilCandidate,
  larger: IrPupilCandidate,
  gray: Uint8Array,
  width: number,
  height: number
): boolean {
  const inner = smaller.pupil
  const outer = larger.pupil
  const centerDistance = Math.hypot(
    inner.center[0] - outer.center[0],
    inner.center[1] - outer.center[1]
  )
  const interiorContrast = smaller.bright
    ? smaller.intensity - larger.intensity
    : larger.intensity - smaller.intensity
  if (
    smaller.bright === larger.bright ||
    inner.major >= outer.major * 0.8 ||
    centerDistance > outer.minor * 0.5 ||
    interiorContrast < 10
  ) {
    return false
  }
  // A compact highlight retains its original-image glint identity even if it
  // also has a well-supported ellipse after inversion.
  if (
    smaller.bright &&
    compactGlints(gray, width, height, outer, larger.intensity, 60).some(
      ({ center, radius }) =>
        inner.major <= radius * 1.6 &&
        Math.hypot(center[0] - inner.center[0], center[1] - inner.center[1]) <=
          Math.max(2, inner.minor * 0.5)
    )
  ) {
    return false
  }
  const ci = Math.cos(inner.angle)
  const si = Math.sin(inner.angle)
  const co = Math.cos(outer.angle)
  const so = Math.sin(outer.angle)
  // The smaller outline must fit inside the iris, including the observed pupil
  // displacement; size alone cannot identify a pupil among bright distractors.
  for (let i = 0; i < 24; i++) {
    const angle = (i * Math.PI) / 12
    const x =
      inner.center[0] +
      ci * inner.major * Math.cos(angle) -
      si * inner.minor * Math.sin(angle)
    const y =
      inner.center[1] +
      si * inner.major * Math.cos(angle) +
      ci * inner.minor * Math.sin(angle)
    const dx = x - outer.center[0]
    const dy = y - outer.center[1]
    if (
      Math.hypot(
        (co * dx + so * dy) / outer.major,
        (-so * dx + co * dy) / outer.minor
      ) > 1
    ) {
      return false
    }
  }
  return true
}
/** An illumination residual can create a dark halo; iris evidence must exist in raw pixels. */
function rawRimSupported(
  gray: Uint8Array,
  width: number,
  height: number,
  iris: Ellipse,
  bright = false,
  minimumContrast = 3,
  partial = false
): boolean {
  const interior = interiorIntensity(gray, width, height, iris)
  const exterior: number[] = []
  const cosine = Math.cos(iris.angle)
  const sine = Math.sin(iris.angle)
  for (let ray = 0; ray < 48; ray++) {
    const angle = (ray * Math.PI) / 24
    const x = Math.round(
      iris.center[0] +
        1.6 *
          (cosine * iris.major * Math.cos(angle) -
            sine * iris.minor * Math.sin(angle))
    )
    const y = Math.round(
      iris.center[1] +
        1.6 *
          (sine * iris.major * Math.cos(angle) +
            cosine * iris.minor * Math.sin(angle))
    )
    if (x >= 0 && y >= 0 && x < width && y < height) {
      exterior.push(gray[y * width + x])
    }
  }
  exterior.sort((a, b) => a - b)
  // Normal iris/sclera can be much brighter than a dark IR pupil. Specular
  // rejection must use that local background, not reject the pupil's own rim.
  const background = exterior[Math.floor(exterior.length / 2)] ?? interior
  const reflectionCutoff = Math.min(254, Math.max(interior, background) + 35)
  const sample = (x: number, y: number): number | null => {
    const px = Math.floor(x)
    const py = Math.floor(y)
    const fx = x - px
    const fy = y - py
    if (px < 1 || py < 1 || px >= width - 2 || py >= height - 2) {
      return null
    }
    let sum = 0
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const index = (py + dy) * width + px + dx
        // A dark rim cannot be licensed by crossing into specular glare.
        if (
          !bright &&
          Math.max(
            gray[index],
            gray[index + 1],
            gray[index + width],
            gray[index + width + 1]
          ) >= reflectionCutoff
        ) {
          return null
        }
        sum +=
          (gray[index] * (1 - fx) + gray[index + 1] * fx) * (1 - fy) +
          (gray[index + width] * (1 - fx) + gray[index + width + 1] * fx) * fy
      }
    }
    return sum / 9
  }
  const median = (values: number[]) => {
    values.sort((a, b) => a - b)
    return values[Math.floor(values.length / 2)] ?? 0
  }
  const horizontal: number[] = []
  const vertical: number[] = []
  const distance = iris.major * 1.8
  for (let i = -4; i <= 4; i++) {
    const offset = (i * iris.major) / 4
    const left = sample(iris.center[0] - distance, iris.center[1] + offset)
    const right = sample(iris.center[0] + distance, iris.center[1] + offset)
    const top = sample(iris.center[0] + offset, iris.center[1] - distance)
    const bottom = sample(iris.center[0] + offset, iris.center[1] + distance)
    if (left !== null && right !== null) {
      horizontal.push((right - left) / (2 * distance))
    }
    if (top !== null && bottom !== null) {
      vertical.push((bottom - top) / (2 * distance))
    }
  }
  const noise: number[] = []
  const stride = Math.max(1, Math.floor(Math.sqrt(gray.length / 512)))
  for (let y = 1; y < height - 1; y += stride) {
    for (let x = 1; x < width - 1; x += stride) {
      const i = y * width + x
      // Second differences cancel a linear lighting gradient. The median tolerates
      // real eye edges and reflections;1.65 converts Gaussian absolute deviations.
      noise.push(Math.abs(gray[i - 1] - 2 * gray[i] + gray[i + 1]))
      noise.push(Math.abs(gray[i - width] - 2 * gray[i] + gray[i + width]))
    }
  }
  minimumContrast = Math.max(minimumContrast, (0.6 * median(noise)) / 1.65)
  const gx = median(horizontal)
  const gy = median(vertical)
  const c = Math.cos(iris.angle)
  const s = Math.sin(iris.angle)
  const quadrants = [0, 0, 0, 0]
  let valid = 0
  let supported = 0
  for (let i = 0; i < 48; i++) {
    const angle = (i * Math.PI) / 24
    const x =
      c * iris.major * Math.cos(angle) - s * iris.minor * Math.sin(angle)
    const y =
      s * iris.major * Math.cos(angle) + c * iris.minor * Math.sin(angle)
    const inside = sample(iris.center[0] + x * 0.8, iris.center[1] + y * 0.8)
    const outside = sample(iris.center[0] + x * 1.2, iris.center[1] + y * 1.2)
    if (inside === null || outside === null) {
      continue
    }
    valid++
    const contrast = outside - inside
    const corrected = contrast - 0.4 * (gx * x + gy * y)
    if (
      (bright ? -contrast : contrast) >= minimumContrast &&
      (bright ? -corrected : corrected) >= minimumContrast * 0.6
    ) {
      supported++
      quadrants[Math.floor(i / 12)]++
    }
  }
  return (
    valid >= 24 &&
    supported >= Math.max(16, valid * (partial ? 0.3 : 0.4)) &&
    quadrants.filter((n) => n >= 3).length >= (partial ? 2 : 3)
  )
}
function removeUnsupportedBrightPupils(
  cv: CV,
  candidates: IrPupilCandidate[],
  gray: Uint8Array,
  originalGray: Uint8Array,
  width: number,
  height: number,
  options: IrEyeOptions
): void {
  // Bright sclera and lid reflections also have a reversed contrast boundary.
  // A fresh full-face bright pupil must sit in an independently measured dark iris.
  // Uniform dark surroundings also permit a bright pupil whose iris rim lies outside the crop.
  let outer: IrPupilCandidate | null | undefined
  for (let i = candidates.length - 1; i >= 0; i--) {
    const candidate = candidates[i]
    if (!candidate.bright || candidate.detection.shapeObserved === false) {
      continue
    }
    const surroundings: number[] = []
    const pupil = candidate.pupil
    const c = Math.cos(pupil.angle)
    const s = Math.sin(pupil.angle)
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const dx = x - pupil.center[0]
        const dy = y - pupil.center[1]
        if (
          ((c * dx + s * dy) / pupil.major) ** 2 +
            ((-s * dx + c * dy) / pupil.minor) ** 2 >
          4
        ) {
          surroundings.push(originalGray[y * width + x])
        }
      }
    }
    surroundings.sort((a, b) => a - b)
    const median = surroundings[Math.floor(surroundings.length / 2)] ?? 255
    const spread =
      (surroundings[Math.floor(surroundings.length * 0.8)] ?? 255) -
      (surroundings[Math.floor(surroundings.length * 0.2)] ?? 0)
    if (
      surroundings.length >= 32 &&
      median < 100 &&
      spread <= 12 &&
      candidate.intensity - median >= 20
    ) {
      continue
    }
    if (outer === undefined) {
      const fit = detectSpatialPupil(cv, gray, width, height, 0, {
        thresholdMode: "auto",
        expectedCenter: options.expectedCenter,
        centerRadius: options.centerRadius,
        centerRegion: options.centerRegion,
        maxRadius:
          options.maxRadius === undefined ? undefined : options.maxRadius * 2,
        includePreviewMasks: false,
      })
      outer =
        fit.ellipse && fit.ellipse.confidence >= 0.82
          ? {
              pupil: fit.ellipse,
              intensity: interiorIntensity(
                originalGray,
                width,
                height,
                fit.ellipse
              ),
              bright: false,
              detection: fit,
            }
          : null
    }
    if (
      !outer ||
      (gray !== originalGray &&
        !rawRimSupported(originalGray, width, height, outer.pupil)) ||
      candidate.intensity - outer.intensity < 20 ||
      !isNestedPupil(candidate, outer, originalGray, width, height)
    ) {
      candidates.splice(i, 1)
    }
  }
}
/** Fresh pupil and corneal-reflection evidence is required for a PCCR reference.
 * Zero threshold selects auto; manual dark cutoffs are maxima on original pixels,
 * while manual bright cutoffs are minima on original pixels.
 */
export function detectIrEye(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  threshold: number,
  timestamp: number,
  previous: IrReference | null = null,
  options: IrEyeOptions = {},
  tracking?: IrTrackingState,
  originalGray: Uint8Array = gray
): IrEyeDetection {
  const reject = (
    reason: string,
    pupil: Ellipse | null = null
  ): IrEyeDetection => ({
    pupil,
    glint: null,
    quality: 0,
    reason,
    reference: null,
  })
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 24 ||
    height < 24 ||
    gray.length !== width * height ||
    originalGray.length !== gray.length ||
    !Number.isFinite(timestamp)
  ) {
    return reject("Select a larger valid eye region")
  }
  const age = previous ? timestamp - previous.timestamp : Infinity
  const recent = age >= 0 && age <= referenceLifetimeMs ? previous : null
  const cutoff = Number.isFinite(threshold)
    ? Math.max(0, Math.min(255, Math.round(threshold)))
    : 0
  const anatomicalMaxRadius = options.maxRadius ?? Infinity
  const temporalMaxRadius = options.temporalMaxRadius ?? Infinity
  const maxRadius = Math.min(anatomicalMaxRadius, temporalMaxRadius)
  const expectedCenter = options.expectedCenter
  if (
    maxRadius <= 0 ||
    (options.maxRadius !== undefined &&
      !Number.isFinite(anatomicalMaxRadius)) ||
    (options.temporalMaxRadius !== undefined &&
      !Number.isFinite(temporalMaxRadius)) ||
    (expectedCenter &&
      (!expectedCenter.every(Number.isFinite) ||
        expectedCenter[0] < 0 ||
        expectedCenter[0] >= width ||
        expectedCenter[1] < 0 ||
        expectedCenter[1] >= height))
  ) {
    return reject("Invalid pupil bounds")
  }
  const centerRadius =
    options.centerRadius ??
    (Number.isFinite(anatomicalMaxRadius)
      ? anatomicalMaxRadius
      : Math.hypot(width, height) * 0.25)
  if (!(centerRadius > 0) || !Number.isFinite(centerRadius)) {
    return reject("Invalid pupil bounds")
  }
  const preferredPolarities =
    (tracking?.polarity ?? recent?.polarity) === "bright"
      ? (["bright", "dark"] as const)
      : (["dark", "bright"] as const)
  const polarities =
    options.polarity === "dark" || options.polarity === "bright"
      ? [options.polarity]
      : preferredPolarities
  const candidates: IrPupilCandidate[] = []
  const measurePupil = (
    polarity: "dark" | "bright",
    searchCenter: Point | undefined
  ): IrPupilCandidate | null => {
    const bright = polarity === "bright"
    // Inversion reverses pupil rim contrast while retaining the shared detector's
    // ellipse, interior, and fresh-shape validation (PuRe section 3.4).
    const pixels = bright ? gray.map((value) => 255 - value) : gray
    const pupilCutoff = bright && cutoff !== 0 ? 255 - cutoff : cutoff
    const samePolarity = tracking && tracking.polarity === polarity
    const detectionOptions = {
      thresholdMode: cutoff === 0 ? ("auto" as const) : ("manual" as const),
      expectedCenter: searchCenter,
      maxRadius: Number.isFinite(maxRadius) ? maxRadius : undefined,
      centerRadius,
      centerRegion: options.centerRegion,
      includePreviewMasks: false,
    }
    const previousPupil =
      !tracking && (recent?.polarity ?? "dark") === polarity
        ? recent?.pupil
        : undefined
    const detection = samePolarity
      ? tracking.pupils.detect(
          pixels,
          width,
          height,
          pupilCutoff,
          timestamp,
          detectionOptions
        )
      : detectSpatialPupil(cv, pixels, width, height, pupilCutoff, {
          ...detectionOptions,
          previous: previousPupil,
          previousAgeMs: age,
          refreshShape: true,
        })
    const pupil = detection.ellipse
    if (
      !pupil ||
      pupil.confidence < (samePolarity ? 0.72 : 0.82) ||
      pupil.minor / pupil.major < 0.35 ||
      pupil.major > maxRadius ||
      (!samePolarity && detection.shapeObserved === false) ||
      (searchCenter &&
        Math.hypot(
          pupil.center[0] - searchCenter[0],
          pupil.center[1] - searchCenter[1]
        ) > centerRadius)
    ) {
      return null
    }
    const centerIndex =
      Math.round(pupil.center[1]) * width + Math.round(pupil.center[0])
    const intensity =
      detection.pupilIntensity ??
      (samePolarity && detection.shapeObserved === false
        ? tracking.pupils.intensity
        : undefined) ??
      pixels[centerIndex]
    const measuredIntensity = bright ? 255 - intensity : intensity
    const originalIntensity =
      originalGray === gray
        ? measuredIntensity
        : interiorIntensity(originalGray, width, height, pupil)
    // A near-saturated interior can be a specular highlight with an elliptical
    // outline. It cannot independently establish a reliable bright pupil.
    if (bright && originalIntensity >= 245) {
      return null
    }
    if (
      options.requireRawRim &&
      !rawRimSupported(
        originalGray,
        width,
        height,
        pupil,
        bright,
        1,
        detection.shapeObserved === false
      )
    ) {
      return null
    }
    return { pupil, intensity: originalIntensity, bright, detection }
  }
  for (const polarity of polarities) {
    const candidate = measurePupil(polarity, expectedCenter)
    if (candidate) {
      candidates.push(candidate)
    }
  }
  if (options.centerRegion && (options.polarity ?? "auto") === "auto") {
    removeUnsupportedBrightPupils(
      cv,
      candidates,
      gray,
      originalGray,
      width,
      height,
      { ...options, centerRadius }
    )
  }
  if (
    candidates.length === 0 &&
    cutoff === 0 &&
    (options.polarity ?? "auto") === "auto" &&
    options.referenceMotionCompensated &&
    expectedCenter &&
    tracking?.polarity
  ) {
    // An RGB-trained iris proposal can drift onto a reflection in NIR. Keep a
    // successful current measurement first; otherwise search once around the
    // recent pixel pupil already remapped by this frame's independent canthi.
    const center = tracking.pupils.recentCenter(timestamp, referenceLifetimeMs)
    if (
      center &&
      (center[0] !== expectedCenter[0] || center[1] !== expectedCenter[1])
    ) {
      const candidate = measurePupil(tracking.polarity, center)
      if (candidate?.detection.strongEvidence === true) {
        candidates.push(candidate)
        if (options.centerRegion && candidate.bright) {
          removeUnsupportedBrightPupils(
            cv,
            candidates,
            gray,
            originalGray,
            width,
            height,
            { ...options, expectedCenter: center, centerRadius }
          )
        }
      }
    }
  }
  // A strong iris rim can outrank a smaller bright pupil in the dark branch.
  // Resolve nested opposite-polarity evidence before temporal preference.
  const observed =
    candidates.find((candidate) =>
      candidates.some(
        (other) =>
          candidate !== other &&
          isNestedPupil(candidate, other, originalGray, width, height)
      )
    ) ?? candidates[0]
  if (!observed) {
    tracking?.pupils.accept(
      {
        ellipse: null,
        seed: null,
        contour: [],
        refined: [],
        previews: [],
        selected: -1,
        reason: "Pupil not found",
      },
      timestamp,
      width,
      height
    )
    return reject("Pupil obscured or eye closed")
  }
  const { intensity: pupilIntensity, bright } = observed
  const polarity = bright ? "bright" : "dark"
  let pupil = observed.pupil
  if (tracking) {
    if (tracking.polarity !== polarity) {
      tracking.pupils.reset()
    }
    const accepted = tracking.pupils.accept(
      observed.detection,
      timestamp,
      width,
      height
    )
    if (!accepted.ellipse) {
      return reject(accepted.reason)
    }
    pupil = accepted.ellipse
    tracking.polarity = polarity
  }
  const glint = associateGlint(
    compactGlints(
      originalGray,
      width,
      height,
      pupil,
      pupilIntensity,
      bright ? 35 : 60
    ),
    pupil,
    recent,
    options.referenceMotionCompensated === true
  )
  if (!glint) {
    return {
      ...reject("Corneal reflection missing or ambiguous", pupil),
      polarity,
      strongEvidence: observed.detection.strongEvidence === true,
    }
  }
  return {
    pupil,
    polarity,
    strongEvidence: observed.detection.strongEvidence === true,
    glint: glint.center,
    quality: Math.min(pupil.confidence, glint.quality),
    reason: null,
    reference: {
      pupil,
      glint: glint.center,
      timestamp,
      polarity,
    },
  }
}
/** Camera-plane reference compensation; these observations do not provide 6-DOF head pose. */
export function buildIrFeatures(
  pupil: Ellipse,
  glint: Point,
  width: number,
  height: number
): IrFeatureResult {
  const radius = Math.sqrt(pupil.major * pupil.minor)
  const dx = (pupil.center[0] - glint[0]) / radius
  const dy = (pupil.center[1] - glint[1]) / radius
  const gx = glint[0] / width
  const gy = glint[1] / height
  const scale = (2 * radius) / Math.sqrt(width * height)
  const distance = Math.log(scale)
  return {
    feature: [
      dx,
      dy,
      dx * dx,
      dx * dy,
      dy * dy,
      gx,
      gy,
      distance,
      dx * gx,
      dx * gy,
      dy * gx,
      dy * gy,
      dx * distance,
      dy * distance,
      gx * distance,
      gy * distance,
      pupil.minor / pupil.major,
    ],
    pose: {
      kind: "eye-reference",
      yaw: null,
      pitch: null,
      roll: null,
      x: gx,
      y: gy,
      scale,
    },
    basePoint: [pupil.center[0] / width, pupil.center[1] / height],
  }
}
