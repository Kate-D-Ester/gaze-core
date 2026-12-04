import { useRef, useState } from "react"
import { StyleSheet, View } from "react-native"
import type { EyeObservation } from "../cameras/types"
import {
  beginEyeRegionDrag,
  EYE_REGION_HANDLES,
  updateEyeRegionDrag,
  type EyeRegionViewport,
} from "../vision/eye-region-gesture"

type Region = NonNullable<EyeObservation["roi"]>
type Props = EyeRegionViewport & {
  region: Region
  editing: boolean
  onCommit(region: Region): void
}

export function EyeRegionEditor(props: Props) {
  const { editing, frameWidth, frameHeight, previewWidth, previewHeight } = props
  return (
    <RegionSurface
      key={`${editing}:${frameWidth}x${frameHeight}:${previewWidth}x${previewHeight}`}
      {...props}
    />
  )
}

function RegionSurface({
  region,
  editing,
  onCommit,
  frameWidth,
  frameHeight,
  previewWidth,
  previewHeight,
}: Props) {
  const [draft, setDraft] = useState<Region | null>(null)
  const drag = useRef<ReturnType<typeof beginEyeRegionDrag> | null>(null)
  const viewport = { frameWidth, frameHeight, previewWidth, previewHeight }
  const cancelDrag = () => {
    drag.current = null
    setDraft(null)
  }

  const shown = editing && draft ? draft : region
  const left = shown.x / frameWidth * previewWidth
  const top = shown.y / frameHeight * previewHeight
  const width = shown.width / frameWidth * previewWidth
  const height = shown.height / frameHeight * previewHeight

  return (
    <View
      collapsable={false}
      pointerEvents={editing ? "auto" : "none"}
      style={StyleSheet.absoluteFill}
      onStartShouldSetResponder={(event) => editing && event.nativeEvent.touches.length === 1}
      onResponderGrant={({ nativeEvent }) => {
        drag.current = beginEyeRegionDrag(
          region,
          viewport,
          { x: nativeEvent.locationX, y: nativeEvent.locationY },
          { x: nativeEvent.pageX, y: nativeEvent.pageY },
        )
        // Keep the native ScrollView from intercepting this ROI drag on Android.
        return true
      }}
      onResponderStart={({ nativeEvent }) => {
        if (nativeEvent.touches.length > 1) cancelDrag()
      }}
      onResponderMove={({ nativeEvent }) => {
        if (!drag.current) return
        setDraft(updateEyeRegionDrag(drag.current, viewport, {
          x: nativeEvent.pageX, y: nativeEvent.pageY,
        }))
      }}
      onResponderTerminationRequest={() => false}
      onResponderRelease={({ nativeEvent }) => {
        const active = drag.current
        cancelDrag()
        if (!active) return
        const next = updateEyeRegionDrag(active, viewport, {
          x: nativeEvent.pageX, y: nativeEvent.pageY,
        })
        if (next && (next.x !== region.x || next.y !== region.y || next.width !== region.width || next.height !== region.height)) {
          onCommit(next)
        }
      }}
      onResponderTerminate={cancelDrag}
    >
      <View pointerEvents="none" style={[styles.region, { left, top, width, height }]}>
        {editing && Object.entries(EYE_REGION_HANDLES).map(([handle, [x, y]]) => (
          <View key={handle} style={[styles.handle, { left: x * width - 7, top: y * height - 7 }]} />
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  region: { position: "absolute", borderWidth: 1.5, borderColor: "#92d8bd", backgroundColor: "rgba(30, 100, 76, 0.08)" },
  handle: { position: "absolute", width: 14, height: 14, borderRadius: 4, borderWidth: 2, borderColor: "#d7f4e8", backgroundColor: "#498b70" },
})
