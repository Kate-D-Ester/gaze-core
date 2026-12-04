export type ScreenRecordingControlsProps = {
  point: [number, number] | null
  timestamp: number | undefined
  usable: boolean
  invalidReason?: string
  confidence?: number
  enabled: boolean
  width: number
  height: number
  calibration: object | null
  alignment: object | null
  offset: [number, number]
  getSource: () => HTMLCanvasElement | HTMLVideoElement | null
  name: string
  historyKind: "screen" | "remote"
}
