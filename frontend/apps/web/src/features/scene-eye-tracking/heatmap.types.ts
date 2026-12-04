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

export type HeatmapVideoOptions = {
  video: Blob
  samples: HeatmapSample[]
  range: HeatmapRange
  startedAt: number
  videoStartOffsetMs: number
  includePreview: boolean
}
