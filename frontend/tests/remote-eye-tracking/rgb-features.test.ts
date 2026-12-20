import { describe, expect, test } from "bun:test"
import {
  buildRgbFeatures,
  extractRgbEyePatch,
  inspectRgbFace,
  modelPredictionToScreen,
  prepareBlazeGazeGeometry,
} from "../../apps/web/src/features/remote-eye-tracking/rgb-features"

import { face } from "./face-fixture"
import type { RgbEyelidHistory } from "../../apps/web/src/features/remote-eye-tracking/rgb-features.types"

function validGeometry(result = face(), width = 640, height = 480) {
  const geometry = inspectRgbFace(result, width, height)
  if (!geometry.valid) throw new Error(geometry.reason)
  return geometry
}

describe("RGB observations", () => {
  test("native similarity scale normalizes both head rotation and translation", () => {
    const result = face(0.2)
    const data = result.facialTransformationMatrixes[0].data
    data[12] = 2
    data[13] = -3
    data[14] = -45
    const first = validGeometry(result)
    for (let column = 0; column < 4; column++)
      for (let row = 0; row < 3; row++) data[column * 4 + row]! *= 1.4
    const changed = validGeometry(result)
    changed.translation!.forEach((v, i) =>
      expect(v).toBeCloseTo(first.translation![i]!, 10)
    )
    changed.rotation.forEach((row, i) =>
      row.forEach((v, j) => expect(v).toBeCloseTo(first.rotation[i]![j]!, 10))
    )
  })

  test("reports pixel geometry and normalized positive pose scale", () => {
    const geometry = validGeometry()
    expect(geometry.eyes[0].center[0]).toBeCloseTo(249.6)
    expect(geometry.eyes[0].center[1]).toBeCloseTo(201.6)
    expect(geometry.eyes[0].radius).toBeCloseTo(5.12)
    expect(geometry.faceBox.width).toBeCloseTo(320)
    expect(geometry.pose.kind).toBe("face")
    expect(geometry.pose.x).toBeCloseTo(0.5)
    expect(geometry.pose.y).toBeCloseTo(0.42)
    expect(geometry.pose.scale).toBeCloseTo(0.22)
  })

  test("extracts yaw in radians without confusing it with pitch", () => {
    const geometry = validGeometry(face(0.3))
    expect(geometry.pose.yaw).toBeCloseTo(0.3)
    expect(geometry.pose.pitch).toBeCloseTo(0)
    expect(geometry.pose.roll).toBeCloseTo(0)
  })

  test("head translation and scale stay independent of iris movement", () => {
    const neutral = validGeometry()
    const glance = face()
    for (let i = 468; i <= 477; i++) glance.faceLandmarks[0][i].x += 0.005
    const changed = validGeometry(glance)
    expect(changed.pose.x).toBeCloseTo(neutral.pose.x, 10)
    expect(changed.pose.y).toBeCloseTo(neutral.pose.y, 10)
    expect(changed.pose.scale).toBeCloseTo(neutral.pose.scale, 10)
    expect(changed.irisOffsets).not.toEqual(neutral.irisOffsets)
    expect(changed.eyes[0].center[0]).toBeGreaterThan(neutral.eyes[0].center[0])
  })

  test("extracts pitch and roll in radians", () => {
    const pitched = face(),
      rolled = face()
    pitched.facialTransformationMatrixes[0].data = [
      1,
      0,
      0,
      0,
      0,
      Math.cos(0.25),
      -Math.sin(0.25),
      0,
      0,
      Math.sin(0.25),
      Math.cos(0.25),
      0,
      0,
      0,
      0,
      1,
    ]
    rolled.facialTransformationMatrixes[0].data = [
      Math.cos(-0.4),
      -Math.sin(-0.4),
      0,
      0,
      Math.sin(-0.4),
      Math.cos(-0.4),
      0,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      1,
    ]
    for (const fixture of [pitched, rolled]) {
      const rowMajor = fixture.facialTransformationMatrixes[0].data
      fixture.facialTransformationMatrixes[0].data = rowMajor.map(
        (_, i) => rowMajor[(i % 4) * 4 + Math.floor(i / 4)]
      )
    }
    expect(validGeometry(pitched).pose.pitch).toBeCloseTo(0.25)
    expect(validGeometry(rolled).pose.roll).toBeCloseTo(-0.4)
  })

  test("calibration features are resolution invariant", () => {
    const small = buildRgbFeatures("webcam", validGeometry(), [0.2, 0.8])
    const large = buildRgbFeatures(
      "webcam",
      validGeometry(face(), 1280, 960),
      [0.2, 0.8]
    )
    expect(small).not.toBeNull()
    expect(large).not.toBeNull()
    small!.forEach((value, index) =>
      expect(value).toBeCloseTo(large![index], 10)
    )
  })

  test("uses every frame's pose even at the same pretrained gaze point", () => {
    const neutral = buildRgbFeatures("webcam", validGeometry(), [0.2, 0.8])!
    const turned = buildRgbFeatures(
      "webcam",
      validGeometry(face(0.3)),
      [0.2, 0.8]
    )!
    expect(turned).not.toEqual(neutral)
    expect(turned[6]).toBeCloseTo(0.3)
    expect(turned.length).toBeLessThanOrEqual(64)
    expect(turned.every(Number.isFinite)).toBe(true)
  })

  test("phone and laptop geometries have distinct pose interactions", () => {
    const geometry = validGeometry(face(0.3))
    const mobile = buildRgbFeatures("mobile", geometry, [0.2, 0.8])!
    const webcam = buildRgbFeatures("webcam", geometry, [0.2, 0.8])!
    expect(mobile).not.toEqual(webcam)
    expect(mobile.length).toBeLessThanOrEqual(64)
    expect(mobile.every(Number.isFinite)).toBe(true)
    const shifted = structuredClone(geometry)
    shifted.pose.x = 0.55
    shifted.pose.scale *= 0.9
    expect(buildRgbFeatures("mobile", shifted, [0.2, 0.8])).not.toEqual(mobile)
  })

  test("rejects lost or multiple faces instead of reusing a past result", () => {
    const missing = face()
    missing.faceLandmarks = []
    expect(inspectRgbFace(missing, 640, 480).valid).toBe(false)
    const multiple = face()
    multiple.faceLandmarks.push(multiple.faceLandmarks[0])
    expect(inspectRgbFace(multiple, 640, 480)).toMatchObject({
      valid: false,
      reason: "multiple-faces",
    })
  })

  test("rejects closed eyelids and blink blendshapes", () => {
    const closed = face()
    for (const index of [158, 160, 144, 153])
      closed.faceLandmarks[0][index].y = 0.42
    expect(inspectRgbFace(closed, 640, 480)).toMatchObject({
      valid: false,
      reason: "blink",
    })
    const blink = face()
    blink.faceBlendshapes = [
      { categories: [{ categoryName: "eyeBlinkLeft", score: 0.9 }] },
    ]
    expect(inspectRgbFace(blink, 640, 480)).toMatchObject({
      valid: false,
      reason: "blink",
    })
  })

  test("retains narrow open eyes when both blink estimates indicate open eyes", () => {
    const downward = face()
    for (const index of [158, 160, 144, 153, 385, 387, 373, 380]) {
      const landmark = downward.faceLandmarks[0][index]
      landmark.y = 0.42 + (landmark.y - 0.42) * (0.16 / 0.28125)
    }
    downward.faceBlendshapes = [
      {
        categories: [
          { categoryName: "eyeBlinkRight", score: 0.38 },
          { categoryName: "eyeBlinkLeft", score: 0.38 },
        ],
      },
    ]
    const geometry = inspectRgbFace(downward, 640, 480)
    expect(geometry.valid).toBe(true)
    if (geometry.valid) {
      expect(geometry.quality).toBeGreaterThan(0.45)
    }

    const missingEstimate = structuredClone(downward)
    missingEstimate.faceBlendshapes[0].categories.pop()
    expect(inspectRgbFace(missingEstimate, 640, 480)).toMatchObject({
      valid: false,
      reason: "blink",
    })
    const closed = structuredClone(downward)
    for (const index of [158, 160, 144, 153]) {
      closed.faceLandmarks[0][index].y = 0.42
    }
    expect(inspectRgbFace(closed, 640, 480)).toMatchObject({
      valid: false,
      reason: "blink",
    })
  })

  test("keeps a narrow visible iris during downward gaze with a turned head", () => {
    const downward = face(0.4)
    const eye = downward.faceLandmarks[0]
    for (const [index, x, y] of [
      [385, 0.59, 0.4185],
      [386, 0.61, 0.418],
      [387, 0.63, 0.4185],
      [380, 0.59, 0.4275],
      [374, 0.61, 0.428],
      [373, 0.63, 0.4275],
    ]) {
      eye[index] = { x, y, z: 0 }
    }
    downward.faceBlendshapes = [
      {
        categories: [
          { categoryName: "eyeBlinkLeft", score: 0.71 },
          { categoryName: "eyeLookDownLeft", score: 0.67 },
        ],
      },
    ]
    expect(validGeometry(downward).quality).toBeGreaterThan(0.45)

    const eyelidHistory: RgbEyelidHistory = []
    expect(
      inspectRgbFace(face(0.4), 640, 480, {
        eyelidHistory,
        timestamp: 1000,
      }).valid
    ).toBe(true)
    expect(
      inspectRgbFace(downward, 640, 480, {
        eyelidHistory,
        timestamp: 1033,
      })
    ).toMatchObject({ valid: false, reason: "blink" })
    expect(
      inspectRgbFace(downward, 640, 480, {
        eyelidHistory,
        timestamp: 1400,
      }).valid
    ).toBe(true)

    const partialBlink = structuredClone(downward)
    // During a genuine downward glance, the iris moves with the narrowing
    // opening. Lid motion alone above still rejects the closing frame.
    const glancing = structuredClone(downward)
    for (let index = 473; index < 478; index++)
      glancing.faceLandmarks[0][index].y += 0.0035
    const glanceHistory: RgbEyelidHistory = []
    inspectRgbFace(face(0.4), 640, 480, {
      eyelidHistory: glanceHistory,
      timestamp: 1000,
    })
    const singleEyeShift = inspectRgbFace(glancing, 640, 480, {
      eyelidHistory: glanceHistory,
      timestamp: 1033,
    })
    expect(singleEyeShift).toMatchObject({ valid: false, reason: "blink" })
    for (const [right, left] of [
      [158, 385],
      [159, 386],
      [160, 387],
      [153, 380],
      [145, 374],
      [144, 373],
    ]) {
      glancing.faceLandmarks[0][right] = {
        ...glancing.faceLandmarks[0][left],
        x: glancing.faceLandmarks[0][left].x - 0.22,
      }
    }
    for (let index = 468; index < 473; index++)
      glancing.faceLandmarks[0][index].y += 0.0035
    const bothHistory: RgbEyelidHistory = []
    inspectRgbFace(face(0.4), 640, 480, {
      eyelidHistory: bothHistory,
      timestamp: 1000,
    })
    glancing.faceBlendshapes[0].categories.push(
      { categoryName: "eyeBlinkRight", score: 0.71 },
      { categoryName: "eyeLookDownRight", score: 0.67 }
    )
    const glance = inspectRgbFace(glancing, 640, 480, {
      eyelidHistory: bothHistory,
      timestamp: 1033,
    })
    expect(glance.valid).toBe(true)
    if (glance.valid) expect(glance.eyes[1].apertureRatio).toBeGreaterThan(0)
    for (const index of [385, 386, 387, 380, 374, 373]) {
      const lid = partialBlink.faceLandmarks[0][index]
      lid.y = 0.42 + 0.81 * (lid.y - 0.42)
    }
    expect(validGeometry(partialBlink).quality).toBeGreaterThan(0.45)
    expect(
      inspectRgbFace(partialBlink, 640, 480, {
        eyelidHistory,
        timestamp: 1433,
      })
    ).toMatchObject({ valid: false, reason: "blink" })

    for (let index = 473; index < 478; index++) {
      eye[index].y -= 0.004
    }
    expect(inspectRgbFace(downward, 640, 480)).toMatchObject({
      valid: false,
      reason: "blink",
    })
  })

  test("declines a predicted iris beyond an eye corner and resumes on the next visible frame", () => {
    const turned = face(0.45)
    for (let index = 473; index < 478; index++)
      turned.faceLandmarks[0][index].x += 0.06
    expect(inspectRgbFace(turned, 640, 480)).toMatchObject({
      valid: false,
      reason: "eye-obscured",
    })
    expect(inspectRgbFace(face(0.45), 640, 480).valid).toBe(true)
    const hidden = face(0.5)
    const lm = hidden.faceLandmarks[0]
    lm[362].x = 0.59
    lm[263].x = 0.63
    for (const index of [385, 386, 387]) lm[index].y = 0.398
    for (const index of [380, 374, 373]) lm[index].y = 0.415
    expect(inspectRgbFace(hidden, 640, 480)).toMatchObject({
      valid: false,
      reason: "eye-obscured",
    })
  })

  test("separates fresh single-eye visibility from binocular closure", () => {
    const turned = face(0.45)
    const both = inspectRgbFace(turned, 640, 480, { trackVisibleEyes: true })
    expect(both).toMatchObject({ valid: true, visibleEyes: [true, true] })
    for (const index of [473, 474, 475, 476, 477])
      turned.faceLandmarks[0][index].x += 0.06
    const one = inspectRgbFace(turned, 640, 480, { trackVisibleEyes: true })
    expect(one).toMatchObject({ valid: true, visibleEyes: [true, false] })
    const closed = face()
    for (const index of [
      158, 159, 160, 144, 145, 153, 385, 386, 387, 373, 374, 380,
    ])
      closed.faceLandmarks[0][index].y = 0.42
    expect(
      inspectRgbFace(closed, 640, 480, { trackVisibleEyes: true })
    ).toMatchObject({ valid: false, reason: "blink" })
    const history: RgbEyelidHistory = []
    function lidOpening(halfHeight: number) {
      const frame = face()
      const points = frame.faceLandmarks[0]
      for (const [indices, x] of [
        [[158, 159, 160, 153, 145, 144], 0.39],
        [[385, 386, 387, 380, 374, 373], 0.61],
      ] as const) {
        for (const [i, index] of indices.entries())
          points[index] = {
            x: x + ((i % 3) - 1) * 0.02,
            y: 0.42 + (i < 3 ? -halfHeight : halfHeight),
            z: 0,
          }
      }
      return frame
    }
    expect(
      inspectRgbFace(lidOpening(0.015), 640, 480, {
        trackVisibleEyes: true,
        eyelidHistory: history,
        timestamp: 1000,
      }).valid
    ).toBe(true)
    expect(
      inspectRgbFace(lidOpening(0.007), 640, 480, {
        trackVisibleEyes: true,
        eyelidHistory: history,
        timestamp: 1033,
      })
    ).toMatchObject({ valid: false, reason: "blink" })
    const turnedHistory: RgbEyelidHistory = []
    const narrowed = lidOpening(0.015)
    narrowed.facialTransformationMatrixes =
      face(0.45).facialTransformationMatrixes
    inspectRgbFace(narrowed, 640, 480, {
      trackVisibleEyes: true,
      eyelidHistory: turnedHistory,
      timestamp: 1000,
    })
    for (const index of [385, 386, 387, 373, 374, 380])
      narrowed.faceLandmarks[0][index].y = 0.42
    narrowed.faceBlendshapes = [
      { categories: [{ categoryName: "eyeBlinkLeft", score: 0.8 }] },
    ]
    expect(
      inspectRgbFace(narrowed, 640, 480, {
        trackVisibleEyes: true,
        eyelidHistory: turnedHistory,
        timestamp: 1200,
      })
    ).toMatchObject({ valid: false, reason: "blink" })
    expect(
      inspectRgbFace(narrowed, 640, 480, {
        trackVisibleEyes: true,
        eyelidHistory: turnedHistory,
        timestamp: 1800,
      })
    ).toMatchObject({ valid: true, visibleEyes: [true, false] })
  })

  test("rejects eyes too small to feed the appearance model", () => {
    expect(inspectRgbFace(face(), 80, 60)).toMatchObject({
      valid: false,
      reason: "eyes-too-small",
    })
  })

  test("rejects nonfinite landmarks, out-of-frame eyes, and unavailable pose", () => {
    const invalid = face()
    invalid.faceLandmarks[0][468].x = NaN
    expect(inspectRgbFace(invalid, 640, 480).valid).toBe(false)
    const clipped = face()
    clipped.faceLandmarks[0][473].x = 1.01
    expect(inspectRgbFace(clipped, 640, 480).valid).toBe(false)
    const noPose = face()
    noPose.facialTransformationMatrixes = []
    expect(inspectRgbFace(noPose, 640, 480)).toMatchObject({
      valid: false,
      reason: "pose-unavailable",
    })
  })

  test("rejects an unavailable or nonfinite appearance output", () => {
    expect(buildRgbFeatures("mobile", validGeometry(), null)).toBeNull()
    expect(
      buildRgbFeatures("webcam", validGeometry(), [Infinity, 0.5])
    ).toBeNull()
  })

  test("converts centered pretrained coordinates without clamping", () => {
    const unclamped = modelPredictionToScreen([-0.8, 0.7])!
    expect(unclamped[0]).toBeCloseTo(-0.3)
    expect(unclamped[1]).toBeCloseTo(1.2)
    expect(modelPredictionToScreen([NaN, 0])).toBeNull()
    expect(modelPredictionToScreen([0])).toBeNull()
  })

  test("preserves the pretrained legacy rotation convention separately from reported pose", () => {
    const geometry = validGeometry(face(0.3))
    const original = prepareBlazeGazeGeometry(geometry, 640, 480)
    const changedReportedPose = structuredClone(geometry)
    changedReportedPose.pose.yaw = 0.7
    changedReportedPose.pose.pitch = 0.2
    expect(
      prepareBlazeGazeGeometry(changedReportedPose, 640, 480).headVector
    ).toEqual(original.headVector)
  })

  test("constructs finite model-compatible head direction and nonzero face origin", () => {
    const geometry = validGeometry(face(0.3))
    const model = prepareBlazeGazeGeometry(geometry, 640, 480)
    expect(model.headVector[0]).toBeCloseTo(-Math.sin(0.3))
    expect(model.headVector[1]).toBeCloseTo(0)
    expect(model.headVector[2]).toBeCloseTo(-Math.cos(0.3))
    expect(model.faceOrigin.every(Number.isFinite)).toBe(true)
    expect(model.faceOrigin[2]).toBeGreaterThan(0)
    expect(model.faceWidthCm).toBeCloseTo(38.4) // Floor to pixels, matching model preprocessing.
  })

  test("preserves exact reconstructed geometry when reusing previous physical estimates", () => {
    // Captured from the original implementation before hoisting its transpose.
    const cases = [
      { yaw: 0, headVector: [0, -0, -1], originX: 2.220446049250313e-16 },
      {
        yaw: 0.3,
        headVector: [-0.29552020666133955, -0, -0.955336489125606],
        originX: 4.440892098500626e-16,
      },
      {
        yaw: -0.5,
        headVector: [0.479425538604203, 0, -0.8775825618903728],
        originX: 4.440892098500626e-16,
      },
    ]
    for (const fixture of cases) {
      const geometry = validGeometry(face(fixture.yaw), 1280, 720)
      expect(
        prepareBlazeGazeGeometry(geometry, 1280, 720, {
          faceWidthCm: 15,
          depth: 65,
        })
      ).toEqual({
        headVector: fixture.headVector,
        faceOrigin: [fixture.originX, -1.3500000000000005, 58.651005053784566],
        faceWidthCm: 15,
      })
    }
  })
})

describe("BlazeGaze eye strip", () => {
  test("retains the upstream padded face warp and 151-to-195 eye band", () => {
    const frame = {
      width: 640,
      height: 480,
      data: new Uint8ClampedArray(640 * 480 * 4),
    }
    for (let y = 0; y < 480; y++)
      for (let x = 0; x < 640; x++) {
        const index = (y * 640 + x) * 4
        frame.data[index] = x % 256
        frame.data[index + 1] = y % 256
        frame.data[index + 2] = 42
        frame.data[index + 3] = 255
      }
    const patch = extractRgbEyePatch(frame, validGeometry().landmarks)
    expect(patch.width).toBe(512)
    expect(patch.height).toBe(128)
    // Floor-to-pixel padding gives (122.6,96); mapped eye-band top rounds to 142.
    expect(patch.data[0]).toBe(122)
    expect(patch.data[1]).toBe(167)
    expect(patch.data[2]).toBe(42)
    expect(patch.data[3]).toBe(255)
    expect(patch.data[(64 * 512 + 256) * 4 + 1]).toBeGreaterThan(patch.data[1])
  })

  test("rejects a degenerate crop rather than passing empty images to the model", () => {
    const geometry = validGeometry()
    geometry.landmarks[195] = geometry.landmarks[151]
    expect(() =>
      extractRgbEyePatch(
        { width: 640, height: 480, data: new Uint8ClampedArray(640 * 480 * 4) },
        geometry.landmarks
      )
    ).toThrow()
  })
})
