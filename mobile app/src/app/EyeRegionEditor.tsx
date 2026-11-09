import { useEffect, useMemo, useRef, useState } from "react"
import { PanResponder, StyleSheet, Text, View } from "react-native"
import type { EyeObservation } from "../cameras/types"

type Region = { x: number; y: number; width: number; height: number }
type Point = { x: number; y: number }
type Handle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw"
type Gesture = { mode: "move" | "resize" | "draw"; handle?: Handle; start: Point; origin: Region }

type Props = {
  region: Region
  frameWidth: number
  frameHeight: number
  previewWidth: number
  previewHeight: number
  observation: EyeObservation | null
  onCommit(region: Region): void
  compact?: boolean
}

const HANDLE_POINTS: Record<Handle, [number, number]> = {
  nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5],
  se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5],
}
const MIN_SIZE = 24

function clampRegion(region: Region, width: number, height: number): Region {
  const regionWidth = Math.max(MIN_SIZE, Math.min(width, region.width))
  const regionHeight = Math.max(MIN_SIZE, Math.min(height, region.height))
  return {
    x: Math.max(0, Math.min(width - regionWidth, region.x)),
    y: Math.max(0, Math.min(height - regionHeight, region.y)),
    width: regionWidth,
    height: regionHeight,
  }
}

export function EyeRegionEditor({
  region,
  frameWidth,
  frameHeight,
  previewWidth,
  previewHeight,
  observation,
  onCommit,
  compact = false,
}: Props) {
  const [draft, setDraft] = useState(region)
  const draftRef = useRef(region)
  const gestureRef = useRef<Gesture | null>(null)
  const geometryRef = useRef({ frameWidth, frameHeight, previewWidth, previewHeight })
  geometryRef.current = { frameWidth, frameHeight, previewWidth, previewHeight }

  useEffect(() => {
    if (gestureRef.current) return
    draftRef.current = region
    setDraft(region)
  }, [region])

  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (event) => {
      const geometry = geometryRef.current
      const start = {
        x: event.nativeEvent.locationX / Math.max(1, geometry.previewWidth) * geometry.frameWidth,
        y: event.nativeEvent.locationY / Math.max(1, geometry.previewHeight) * geometry.frameHeight,
      }
      const bounds = {
        x: (draftRef.current.x / geometry.frameWidth) * geometry.previewWidth,
        y: (draftRef.current.y / geometry.frameHeight) * geometry.previewHeight,
        width: (draftRef.current.width / geometry.frameWidth) * geometry.previewWidth,
        height: (draftRef.current.height / geometry.frameHeight) * geometry.previewHeight,
      }
      const handle = (Object.entries(HANDLE_POINTS) as [Handle, [number, number]][])
        .find(([, [x, y]]) => {
          const handleX = bounds.x + bounds.width * x
          const handleY = bounds.y + bounds.height * y
          return Math.hypot(event.nativeEvent.locationX - handleX, event.nativeEvent.locationY - handleY) <= 22
        })?.[0]
      const inside = start.x >= draftRef.current.x && start.x <= draftRef.current.x + draftRef.current.width
        && start.y >= draftRef.current.y && start.y <= draftRef.current.y + draftRef.current.height
      gestureRef.current = {
        mode: handle ? "resize" : inside ? "move" : "draw",
        handle,
        start,
        origin: draftRef.current,
      }
    },
    onPanResponderMove: (_event, state) => {
      const gesture = gestureRef.current
      if (!gesture) return
      const geometry = geometryRef.current
      const delta = {
        x: state.dx / Math.max(1, geometry.previewWidth) * geometry.frameWidth,
        y: state.dy / Math.max(1, geometry.previewHeight) * geometry.frameHeight,
      }
      let next: Region
      if (gesture.mode === "move") {
        next = clampRegion({ ...gesture.origin, x: gesture.origin.x + delta.x, y: gesture.origin.y + delta.y }, geometry.frameWidth, geometry.frameHeight)
      } else if (gesture.mode === "draw") {
        const end = { x: gesture.start.x + delta.x, y: gesture.start.y + delta.y }
        next = clampRegion({
          x: Math.min(gesture.start.x, end.x),
          y: Math.min(gesture.start.y, end.y),
          width: Math.abs(end.x - gesture.start.x),
          height: Math.abs(end.y - gesture.start.y),
        }, geometry.frameWidth, geometry.frameHeight)
      } else {
        next = resizeRegion(gesture.origin, gesture.handle!, delta, geometry.frameWidth, geometry.frameHeight)
      }
      draftRef.current = next
      setDraft(next)
    },
    onPanResponderRelease: () => {
      gestureRef.current = null
      onCommit(draftRef.current)
    },
    onPanResponderTerminate: () => {
      gestureRef.current = null
      draftRef.current = region
      setDraft(region)
    },
  }), [onCommit, region])

  const left = draft.x / frameWidth * previewWidth
  const top = draft.y / frameHeight * previewHeight
  const width = draft.width / frameWidth * previewWidth
  const height = draft.height / frameHeight * previewHeight

  return (
    <View style={StyleSheet.absoluteFill} {...panResponder.panHandlers}>
      <View pointerEvents="none" style={[
        styles.region,
        { left, top, width, height },
      ]}>
        {!compact ? <Text style={styles.label}>EYE REGION · DRAG TO MOVE</Text> : null}
        {(Object.entries(HANDLE_POINTS) as [Handle, [number, number]][]).map(([handle, [x, y]]) => (
          <View key={handle} style={[styles.handle, { left: x * width - 7, top: y * height - 7 }]} />
        ))}
      </View>
      {!compact && observation?.pupil ? (
        <View pointerEvents="none" style={styles.trackerHint}>
          <Text style={styles.hintText}>Pupil tracking is live · resize with the corner or edge handles</Text>
        </View>
      ) : null}
    </View>
  )
}

function resizeRegion(region: Region, handle: Handle, delta: Point, width: number, height: number): Region {
  const minWidth = Math.min(MIN_SIZE, width)
  const minHeight = Math.min(MIN_SIZE, height)
  let left = region.x
  let top = region.y
  let right = region.x + region.width
  let bottom = region.y + region.height
  if (handle.includes("w")) left = Math.max(0, Math.min(right - minWidth, left + delta.x))
  if (handle.includes("e")) right = Math.max(left + minWidth, Math.min(width, right + delta.x))
  if (handle.includes("n")) top = Math.max(0, Math.min(bottom - minHeight, top + delta.y))
  if (handle.includes("s")) bottom = Math.max(top + minHeight, Math.min(height, bottom + delta.y))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

const styles = StyleSheet.create({
  region: { position: "absolute", borderWidth: 1.5, borderColor: "#92d8bd", backgroundColor: "rgba(30, 100, 76, 0.08)" },
  label: { position: "absolute", top: 4, left: 6, color: "#d5f4e6", fontSize: 9, fontWeight: "700", letterSpacing: 0.5, textShadowColor: "#000", textShadowRadius: 4 },
  handle: { position: "absolute", width: 14, height: 14, borderRadius: 4, borderWidth: 2, borderColor: "#d7f4e8", backgroundColor: "#498b70" },
  trackerHint: { position: "absolute", bottom: 8, left: 8, right: 8, alignItems: "center" },
  hintText: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 5, overflow: "hidden", backgroundColor: "rgba(8, 11, 14, 0.82)", color: "#d5f4e6", fontSize: 10 },
})
