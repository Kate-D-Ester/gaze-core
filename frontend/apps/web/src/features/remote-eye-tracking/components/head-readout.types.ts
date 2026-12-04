import type { HeadPose, WebcamHeadAngles } from "../remote-eye-tracking.types"
export type HeadReadoutProps = {
  pose: HeadPose | null
  reference: boolean
  neutral?: WebcamHeadAngles | null
}
