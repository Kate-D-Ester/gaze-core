import type { Point } from "./remote-eye-tracking.types"

export function median(values: number[]): number {
  const sorted = [...values].sort((first, second) => first - second)
  const middle = Math.floor(sorted.length / 2)
  if (sorted.length % 2) {
    return sorted[middle]
  }
  return (sorted[middle - 1] + sorted[middle]) / 2
}

export function fixationMedian(points: Point[]): Point {
  return [
    median(points.map((point) => point[0])),
    median(points.map((point) => point[1])),
  ]
}

export function fixationNoise(points: Point[], center: Point): Point {
  return [0, 1].map(
    (axis) =>
      1.4826 *
      median(points.map((point) => Math.abs(point[axis] - center[axis])))
  ) as Point
}
