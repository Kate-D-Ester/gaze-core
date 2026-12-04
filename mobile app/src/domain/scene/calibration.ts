export type Point = [number, number]

export type CalibrationSample = {
  feature: Point
  scene: Point
  timestampMs: number
  frameId: number
}

export type CalibrationModel = {
  method: "fingertip" | "marker" | "one-point"
  x: [number, number, number]
  y: [number, number, number]
  bounds: { min: Point; max: Point }
  sampleCount: number
  fittedAt: number
  verified: boolean
}

export type CalibrationValidation = {
  count: number
  rmsPixels: number
  maxPixels: number
  passed: boolean
}

function solve3(matrix: number[][], values: number[]): [number, number, number] | null {
  const rows = matrix.map((row, index) => [...row, values[index]])
  for (let column = 0; column < 3; column++) {
    let pivot = column
    for (let row = column + 1; row < 3; row++) {
      if (Math.abs(rows[row]![column]!) > Math.abs(rows[pivot]![column]!)) pivot = row
    }
    if (Math.abs(rows[pivot]![column]!) < 1e-8) return null
    const current = rows[column]!
    rows[column] = rows[pivot]!
    rows[pivot] = current
    const pivotRow = rows[column]!
    const divisor = pivotRow[column]!
    for (let cell = column; cell < 4; cell++) pivotRow[cell] = pivotRow[cell]! / divisor
    for (let row = 0; row < 3; row++) {
      if (row === column) continue
      const currentRow = rows[row]!
      const factor = currentRow[column]!
      for (let cell = column; cell < 4; cell++) currentRow[cell] = currentRow[cell]! - factor * pivotRow[cell]!
    }
  }
  return [rows[0]![3]!, rows[1]![3]!, rows[2]![3]!]
}

export function fitCalibration(
  samples: CalibrationSample[],
  method: CalibrationModel["method"],
): CalibrationModel | null {
  if (samples.length < 3) return null
  const normal = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  const targetX = [0, 0, 0]
  const targetY = [0, 0, 0]
  for (const sample of samples) {
    const row = [1, sample.feature[0], sample.feature[1]]
    for (let i = 0; i < 3; i++) {
      targetX[i] = targetX[i]! + row[i]! * sample.scene[0]
      targetY[i] = targetY[i]! + row[i]! * sample.scene[1]
      for (let j = 0; j < 3; j++) normal[i]![j] = normal[i]![j]! + row[i]! * row[j]!
    }
  }
  const x = solve3(normal, targetX)
  const y = solve3(normal, targetY)
  if (!x || !y) return null
  const features = samples.map((sample) => sample.feature)
  return {
    method,
    x,
    y,
    bounds: {
      min: [Math.min(...features.map((point) => point[0])), Math.min(...features.map((point) => point[1]))],
      max: [Math.max(...features.map((point) => point[0])), Math.max(...features.map((point) => point[1]))],
    },
    sampleCount: samples.length,
    fittedAt: Date.now(),
    verified: false,
  }
}

export function estimateOnePoint(sample: CalibrationSample, now = Date.now()): CalibrationModel {
  const scale = 0.5
  return {
    method: "one-point",
    x: [sample.scene[0] - scale * sample.feature[0], scale, 0],
    y: [sample.scene[1] - scale * sample.feature[1], 0, scale],
    bounds: { min: [...sample.feature], max: [...sample.feature] },
    sampleCount: 1,
    fittedAt: now,
    verified: false,
  }
}

export function mapGaze(model: CalibrationModel, feature: Point): Point {
  return [
    model.x[0] + model.x[1] * feature[0] + model.x[2] * feature[1],
    model.y[0] + model.y[1] * feature[0] + model.y[2] * feature[1],
  ]
}

export function validateCalibration(
  model: CalibrationModel,
  samples: CalibrationSample[],
  width: number,
  height: number,
): CalibrationValidation | null {
  if (samples.length === 0 || width <= 0 || height <= 0) return null
  const errors = samples.map((sample) => {
    const mapped = mapGaze(model, sample.feature)
    return Math.hypot((mapped[0] - sample.scene[0]) * width, (mapped[1] - sample.scene[1]) * height)
  })
  const rmsPixels = Math.sqrt(errors.reduce((total, value) => total + value * value, 0) / errors.length)
  const maxPixels = Math.max(...errors)
  return { count: errors.length, rmsPixels, maxPixels, passed: rmsPixels <= 48 && maxPixels <= 96 }
}

export function isFreshObservation(timestampNs: number, nowNs: number, maximumAgeMs = 250): boolean {
  return Number.isFinite(timestampNs) && timestampNs <= nowNs && nowNs - timestampNs <= maximumAgeMs * 1_000_000
}
