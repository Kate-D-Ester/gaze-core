import { MoveHorizontal, MoveVertical, RotateCw, Maximize2 } from "lucide-react"
import { Hint } from "../remote-controls"
import { RemoteHeadReadoutStyles } from "@/features/tracking-ui/remote-styles"
import { degrees, percentage } from "./readout-format"
import type { HeadReadoutProps } from "./head-readout.types"
export function HeadReadout({ pose, reference, neutral }: HeadReadoutProps) {
  const isFace = !reference
  function rotation(axis: "yaw" | "pitch" | "roll") {
    const angle = pose?.[axis]
    if (angle == null || !neutral) {
      return degrees(angle ?? null)
    }
    const delta = angle - neutral[axis]
    return degrees(Math.atan2(Math.sin(delta), Math.cos(delta)))
  }
  const values = [
    {
      label: isFace ? "Yaw" : "Reference X",
      icon: MoveHorizontal,
      value: isFace ? rotation("yaw") : percentage(pose?.x),
    },
    {
      label: isFace ? "Pitch" : "Reference Y",
      icon: MoveVertical,
      value: isFace ? rotation("pitch") : percentage(pose?.y),
    },
    {
      label: isFace ? "Roll" : "Eye scale",
      icon: isFace ? RotateCw : Maximize2,
      value: isFace ? rotation("roll") : percentage(pose?.scale, 1),
    },
  ]
  return (
    <div className={`remote-head-readout ${RemoteHeadReadoutStyles}`}>
      {values.map((item) => (
        <Hint
          key={item.label}
          label={`${item.label}${neutral ? " from recenter" : ""}: ${item.value}`}
        >
          <item.icon size={15} aria-hidden="true" />
          <strong>{item.value}</strong>
        </Hint>
      ))}
    </div>
  )
}
