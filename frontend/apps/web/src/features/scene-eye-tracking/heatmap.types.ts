export type Heatmap = {
  width: number
  height: number
  weights: Float32Array
  totalDwellMs: number
}

export type HeatmapSample = {
  timestamp: number
  position: [number, number] | null
  valid: boolean
  preview?: boolean
}

export type HeatmapRange = { startMs: number; endMs: number }
