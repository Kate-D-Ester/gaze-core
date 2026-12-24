import type { Point } from "../remote-eye-tracking/remote-eye-tracking.types"
import { zero } from "./motion"
export const parts = ["Bearing ring", "Optical core", "Lens pair"]
export const controls = () => ({
  head: zero(),
  turn: 0,
  explode: true,
  reduced: false,
  sensitivity: 1,
  gaze: null as Point | null,
  eyeMode: true,
  focus: -1,
  inspecting: -1,
})
