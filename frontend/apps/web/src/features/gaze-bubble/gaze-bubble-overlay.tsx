import { fitSize } from "./bubble-size"
import { BubbleAnimator } from "./bubble-motion"
import { GazeCorrectionLayer } from "../gaze-correction/gaze-correction-layer"
import { useMemo, useEffect, useLayoutEffect, useRef, useState } from "react"
import {
  getGazeBubbleMaxDiameter,
  getGazeCursorPlacement,
  getGazeEdgeIndicator,
  getGazeView,
} from "./gaze-bubble"
import type {
  GazeBubbleOverlayProps,
  GazeBubbleOverlaySnapshot,
} from "./gaze-bubble-overlay.types"
import type { GazeView } from "./gaze-bubble.types"
import { useGazeBubble } from "./use-gaze-bubble"

const OUTSIDE_STATUS = "Gaze estimate outside screen"
const RAW_OUTSIDE_STATUS =
  "Raw estimate outside screen · stabilized cursor shown"
const LIMITED_STATUS =
  "Calibration error is larger than the bubble · Recalibrate"
const CURSOR_RADIUS_PX = 5

function limitedStatus(showUncertainty: boolean): string {
  return showUncertainty
    ? LIMITED_STATUS
    : "Accuracy limited · Check calibration"
}

export function drawGazeBubbleOverlay(
  context: CanvasRenderingContext2D,
  snapshot: GazeBubbleOverlaySnapshot,
  width: number,
  height: number
) {
  const { bubble, view } = snapshot
  const showUncertainty = snapshot.showUncertainty !== false
  if (view.width <= 0 || view.height <= 0) {
    return
  }
  const scale = width / view.width
  const placement = getGazeCursorPlacement(bubble, view.width, view.height)
  const drawUncertainty = showUncertainty && !placement.edge
  const indicator = getGazeEdgeIndicator(bubble, view.width, view.height)
  if (indicator) {
    context.save()
    context.translate(indicator.left * scale, indicator.top * scale)
    context.rotate((indicator.angle * Math.PI) / 180)
    context.beginPath()
    context.moveTo(-4 * scale, -5 * scale)
    context.lineTo(2 * scale, 0)
    context.lineTo(-4 * scale, 5 * scale)
    context.strokeStyle = "#ff4d57"
    context.lineWidth = 2 * scale
    context.stroke()
    context.restore()
    context.save()
    context.fillStyle = "#ff7580"
    context.font = `${11 * scale}px sans-serif`
    context.textAlign = "center"
    context.fillText(
      placement.edge ? OUTSIDE_STATUS : RAW_OUTSIDE_STATUS,
      width / 2,
      height - 16 * scale
    )
    if (bubble.limited) {
      context.fillText(
        limitedStatus(showUncertainty),
        width / 2,
        height - 32 * scale,
        Math.max(1, width - 24 * scale)
      )
    }
    context.restore()
  }
  const radius = (drawUncertainty ? bubble.radiusPx : CURSOR_RADIUS_PX) * scale
  const x = placement.point[0] * width
  const y = placement.point[1] * height
  const rawX = bubble.rawPoint[0] * width
  const rawY = bubble.rawPoint[1] * height
  context.save()
  context.beginPath()
  context.arc(x, y, radius, 0, Math.PI * 2)
  context.fillStyle = drawUncertainty ? "rgba(255,77,87,0.05)" : "#ff4d57"
  context.fill()
  context.strokeStyle = "#ff4d57"
  context.lineWidth = Math.min(2, radius / 3)
  context.stroke()
  if (drawUncertainty) {
    context.beginPath()
    context.arc(
      x,
      y,
      Math.min(CURSOR_RADIUS_PX * scale, radius),
      0,
      Math.PI * 2
    )
    context.fillStyle = "#ff4d57"
    context.fill()
  }
  if (
    drawUncertainty &&
    Math.hypot(rawX - x, rawY - y) + 1.5 * scale <= radius
  ) {
    context.beginPath()
    context.arc(rawX, rawY, 1.5 * scale, 0, Math.PI * 2)
    context.fillStyle = "rgba(255,117,128,0.6)"
    context.fill()
  }
  context.restore()
}

export function GazeBubbleOverlay({
  motion,
  point,
  timestamp,
  errorRadiusPx = null,
  size,
  showUncertainty = true,
  verified = false,
  resetKey,
  trackingEpoch,
  offset,
  fixed = true,
  stabilize = true,
  profile,
  imageSize,
  markerClassName = "",
  maxAgeMs,
  snapshotRef,
  correction,
}: GazeBubbleOverlayProps) {
  const container = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<GazeView | null>(null)
  const imageWidth = imageSize?.width
  const imageHeight = imageSize?.height
  useEffect(() => {
    const element = container.current
    if (!element) {
      return
    }
    const measure = () => {
      const bounds = element.getBoundingClientRect()
      const width = fixed ? window.innerWidth : bounds.width
      const height = fixed ? window.innerHeight : bounds.height
      const image =
        imageWidth !== undefined && imageHeight !== undefined
          ? { width: imageWidth, height: imageHeight }
          : undefined
      const next = getGazeView(width, height, image)
      setView((previous) => {
        if (
          previous?.width === next?.width &&
          previous?.height === next?.height &&
          previous?.left === next?.left &&
          previous?.top === next?.top &&
          previous?.scale === next?.scale
        ) {
          return previous
        }
        return next
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    window.addEventListener("resize", measure)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [fixed, imageWidth, imageHeight])
  const reading = useGazeBubble({
    motion,
    point,
    timestamp,
    view,
    errorRadiusPx,
    verified,
    stabilize,
    profile,
    resetKey,
    trackingEpoch,
    offset,
    maxAgeMs,
  })
  const visual = size && view ? fitSize(size, view.width, view.height) : null
  const diameter = visual?.diameter
  const bubble = useMemo(
    () =>
      diameter !== undefined && reading
        ? { ...reading, radiusPx: diameter / 2 }
        : reading,
    [diameter, reading]
  )
  const maxScale =
    visual && visual.diameter > 0 ? visual.maximum / visual.diameter : Infinity
  useLayoutEffect(() => {
    if (!snapshotRef) {
      return
    }
    snapshotRef.current =
      bubble && view ? { bubble, view, showUncertainty } : null
    return () => {
      snapshotRef.current = null
    }
  }, [bubble, view, snapshotRef, showUncertainty])
  const maxDiameter = view
    ? (visual?.maximum ?? getGazeBubbleMaxDiameter(view.width, view.height))
    : 0
  let status = ""
  if (bubble?.limited) {
    status = limitedStatus(showUncertainty)
  } else if (bubble && !bubble.verified) {
    status = "Accuracy not checked"
  }
  const indicator =
    bubble && view
      ? getGazeEdgeIndicator(bubble, view.width, view.height)
      : null
  const placement =
    bubble && view
      ? getGazeCursorPlacement(bubble, view.width, view.height)
      : null
  const marker = useRef<HTMLDivElement>(null)
  const target = useRef({ x: 0, y: 0 })
  const animator = useRef<BubbleAnimator | null>(null)
  const x = placement?.point[0]
  const y = placement?.point[1]
  useLayoutEffect(() => {
    if (profile !== "remote-webcam" || !view) {
      return
    }
    const renderer = new BubbleAnimator((left, top, transform) => {
      const node = marker.current
      if (!node) {
        return
      }
      // Keep the calibrated position in percentages for correction and resize.
      const dx = left - target.current.x
      const dy = top - target.current.y
      node.style.transform = `translate3d(${dx}px,${dy}px,0) translate(-50%,-50%) ${transform}`
    })
    animator.current = renderer
    return () => {
      renderer.clear()
      animator.current = null
    }
  }, [profile, view, resetKey, trackingEpoch])
  useLayoutEffect(() => {
    if (view && x !== undefined && y !== undefined) {
      target.current = { x: view.width * x, y: view.height * y }
      animator.current?.move(
        target.current.x,
        target.current.y,
        maxScale,
        bubble?.serviceStabilized
      )
    } else {
      animator.current?.clear()
    }
  }, [
    view,
    x,
    y,
    maxScale,
    profile,
    resetKey,
    trackingEpoch,
    bubble?.serviceStabilized,
  ])
  const drawUncertainty = showUncertainty && !placement?.edge
  if (indicator) {
    status = [placement?.edge ? OUTSIDE_STATUS : RAW_OUTSIDE_STATUS, status]
      .filter(Boolean)
      .join(" · ")
  }
  const rawX =
    bubble && view ? (bubble.rawPoint[0] - bubble.center[0]) * view.width : 0
  const rawY =
    bubble && view ? (bubble.rawPoint[1] - bubble.center[1]) * view.height : 0
  const rawInside =
    profile !== "remote-webcam" &&
    drawUncertainty &&
    bubble &&
    Math.hypot(rawX, rawY) + 1.5 <= bubble.radiusPx
  const radius = drawUncertainty ? (bubble?.radiusPx ?? 0) : CURSOR_RADIUS_PX
  const transition =
    profile === "remote-webcam"
      ? ""
      : `motion-safe:transition-[left,top,width,height] motion-safe:ease-out ${stabilize ? "motion-safe:duration-100" : "motion-safe:duration-50"}`
  return (
    <div
      ref={container}
      className="gaze-bubble-overlay"
      style={{
        position: fixed ? "fixed" : "absolute",
        inset: 0,
        zIndex: fixed ? 95 : 1,
        pointerEvents: "none",
        overflow: "hidden",
      }}
    >
      {view && bubble && (
        <div
          className="gaze-bubble-view"
          style={{
            position: "absolute",
            left: view.left,
            top: view.top,
            width: view.width,
            height: view.height,
            overflow: "hidden",
          }}
        >
          {placement && (
            <div
              ref={marker}
              className={`gaze-bubble ${transition} ${markerClassName}`}
              aria-hidden="true"
              data-limited={bubble.limited}
              data-motion={bubble.motion}
              data-placement={placement.edge ? "edge" : "screen"}
              style={{
                position: "absolute",
                left: `${placement.point[0] * 100}%`,
                top: `${placement.point[1] * 100}%`,
                width: radius * 2,
                height: radius * 2,
                // Enforce the cap even while a size transition is in progress.
                maxWidth: drawUncertainty ? maxDiameter : CURSOR_RADIUS_PX * 2,
                maxHeight: drawUncertainty ? maxDiameter : CURSOR_RADIUS_PX * 2,
                boxSizing: "border-box",
                borderRadius: "50%",
                border: `${Math.min(2, radius / 3)}px solid #ff4d57`,
                background: drawUncertainty
                  ? "rgba(255,77,87,0.05)"
                  : "#ff4d57",
                boxShadow: "none",
                overflow: "hidden",
                transform: "translate(-50%, -50%)",
              }}
            >
              {drawUncertainty && (
                <span className="gaze-center-cursor absolute top-1/2 left-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ff4d57]" />
              )}
              {rawInside && (
                <i
                  style={{
                    position: "absolute",
                    left: `calc(50% + ${rawX}px)`,
                    top: `calc(50% + ${rawY}px)`,
                    width: 3,
                    height: 3,
                    borderRadius: "50%",
                    transform: "translate(-50%, -50%)",
                    background: "#ff7580",
                    opacity: 0.6,
                  }}
                />
              )}
            </div>
          )}
          {indicator && (
            <svg
              className="gaze-edge-indicator"
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 16 16"
              style={{
                position: "absolute",
                left: indicator.left,
                top: indicator.top,
                width: 16,
                height: 16,
                transform: `translate(-50%, -50%) rotate(${indicator.angle}deg)`,
                color: "#ff4d57",
              }}
            >
              <path
                d="M4 3 10 8 4 13"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              />
            </svg>
          )}
          {status && (
            <span
              className="gaze-bubble-status"
              role="status"
              style={{
                position: "absolute",
                left: 12,
                right: 12,
                bottom: fixed ? 16 : 40,
                textAlign: "center",
                color: indicator ? "#ff7580" : "#e9b65e",
                fontSize: 11,
                lineHeight: 1.4,
                textShadow: "0 1px 3px #000",
              }}
            >
              {status}
            </span>
          )}
        </div>
      )}
      {correction && (
        <GazeCorrectionLayer
          point={point}
          timestamp={timestamp}
          offset={offset ?? [0, 0]}
          resetKey={resetKey}
          trackingEpoch={trackingEpoch}
          imageSize={imageSize}
          options={correction}
        />
      )}
    </div>
  )
}
