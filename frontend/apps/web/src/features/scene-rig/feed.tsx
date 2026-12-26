import { useEffect, useRef, useState } from "react"
import { Camera, RotateCw, FlipHorizontal } from "lucide-react"
import { getTrackerModelLockStatus } from "../eye-tracking/eye-model"
import { isExcludedStreamUrl } from "../eye-tracking/network-source"
import type { Point } from "../eye-tracking/eye-tracking.types"
import type { FeedProps } from "./scene.types"
import { cameraFrame } from "./inputs"
import { moveTarget, sensorPixel } from "./targets"

const titles = { scene: "Scene", left: "Left eye", right: "Right eye" }
const sizes = [
  { width: 320, height: 240 },
  { width: 640, height: 480 },
  { width: 1280, height: 720 },
  { width: 1280, height: 960 },
]
function marker(ctx: CanvasRenderingContext2D, point: Point, color: string) {
  const x = point[0] + 0.5
  const y = point[1] + 0.5
  const r = Math.max(5, ctx.canvas.width / 85)
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.lineWidth = r * 0.55
  ctx.strokeStyle = "#141312"
  ctx.stroke()
  ctx.strokeStyle = color
  ctx.lineWidth = r * 0.32
  ctx.stroke()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, r * 0.26, 0, Math.PI * 2)
  ctx.fill()
}

export function Feed({
  inputs,
  role,
  rig,
  target,
  result,
  onTarget,
  onChange,
}: FeedProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [device, setDevice] = useState("")
  const [size, setSize] = useState("")
  const [url, setUrl] = useState("")
  const [warning, setWarning] = useState("")
  const eye = role === "scene" ? null : inputs[role]
  const control = inputs[role]
  const snapshot = eye ?? inputs.scene.getSnapshot()
  const { source, busy, error, devices, connection, transform, frame } =
    snapshot
  const reflected = transform.mirrorX !== transform.mirrorY
  const label = titles[role]
  const lock =
    eye &&
    getTrackerModelLockStatus(
      eye.settings,
      eye.dimensions,
      eye.frame?.model ?? null
    )
  const lens = rig?.lenses[role]
  const mismatch =
    lens &&
    frame &&
    (frame.width !== lens.width || frame.height !== lens.height)
  useEffect(() => {
    const out = canvas.current
    const ctx = out?.getContext("2d")
    const { canvas: raw } = cameraFrame(inputs, role)
    if (!out || !ctx || !raw || !raw.width || !raw.height || !frame) {
      return
    }
    if (out.width !== raw.width || out.height !== raw.height) {
      out.width = raw.width
      out.height = raw.height
    }
    ctx.drawImage(raw, 0, 0)
    const current = eye?.frame
    const ellipse = current?.detection.ellipse
    if (ellipse && current) {
      ctx.beginPath()
      ctx.strokeStyle = "#71f2bf"
      ctx.lineWidth = 2
      ctx.ellipse(
        current.roi.x + ellipse.center[0],
        current.roi.y + ellipse.center[1],
        ellipse.major,
        ellipse.minor,
        ellipse.angle,
        0,
        Math.PI * 2
      )
      ctx.stroke()
    }
    if (role !== "scene") {
      return
    }
    const display = (point: Point): Point => [
      reflected ? out.width - 1 - point[0] : point[0],
      point[1],
    ]
    if (target) {
      marker(ctx, display(target), "#ffbf75")
    }
    if (result?.pixel) {
      marker(ctx, display(result.pixel), "#55ffd2")
    }
  }, [frame, inputs, role, eye, reflected, target, result])

  async function start() {
    setWarning("")
    const others = [
      inputs.scene.getSnapshot(),
      inputs.left,
      inputs.right,
    ].filter((item) => item !== snapshot)
    const excluded = others.flatMap((item) =>
      item.source?.deviceId ? [item.source.deviceId] : []
    )
    const urls = others.flatMap((item) =>
      item.source?.url ? [item.source.url] : []
    )
    if (device === "network" && isExcludedStreamUrl(url, urls)) {
      setWarning("Assign a different stream to each camera.")
      return
    }
    onChange()
    try {
      if (device === "network") {
        await control.startNetworkStream(url)
      } else {
        await control.startCamera(
          device,
          excluded,
          sizes.find((s) => String(s.width) + "x" + s.height === size)
        )
      }
      if (eye) {
        eye.configure({ thresholdMode: "auto", threshold: 0, locked: false })
      }
    } catch {
      setWarning("Could not open this camera. Check the source and retry.")
    }
  }
  function select(x: number, y: number) {
    const out = canvas.current
    if (!out || !frame || !onTarget || mismatch) {
      return
    }
    const rect = out.getBoundingClientRect()
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
      return
    }
    const px = sensorPixel(x - rect.left, rect.width, out.width)
    const py = sensorPixel(y - rect.top, rect.height, out.height)
    onTarget([reflected ? out.width - 1 - px : px, py])
  }
  return (
    <section className={"rig-feed rig-" + role} aria-label={label + " camera"}>
      <div className="rig-row">
        <h3>{label}</h3>
        <small>
          {frame && (
            <>
              {" "}
              {frame.width} × {frame.height} ·{" "}
            </>
          )}
          {connection}
        </small>
      </div>
      <div className="rig-preview">
        {frame ? (
          <canvas
            ref={canvas}
            aria-label={label + " preview"}
            className={onTarget ? "pick" : ""}
            tabIndex={onTarget && !mismatch ? 0 : undefined}
            aria-description={
              onTarget
                ? "Enter to center. Arrows adjust by a quarter pixel. Shift moves five pixels."
                : undefined
            }
            onPointerUp={(e) => {
              // Click events round down to CSS pixels, which can move a
              // target several camera pixels on a small preview.
              if (e.isPrimary && e.button === 0) {
                select(e.clientX, e.clientY)
              }
            }}
            onKeyDown={(e) => {
              if (!onTarget || mismatch || e.altKey || e.ctrlKey || e.metaKey) {
                return
              }
              const point = moveTarget(
                target,
                e.key,
                frame,
                reflected,
                e.shiftKey
              )
              if (point) {
                e.preventDefault()
                onTarget(point)
              }
            }}
          />
        ) : (
          <div>
            <Camera size={23} aria-hidden />
            {busy && <span>Connecting…</span>}
          </div>
        )}
      </div>
      <div className="rig-controls">
        {!source && (
          <>
            <select
              aria-label={label + " source"}
              value={device}
              onChange={(e) => setDevice(e.target.value)}
            >
              <option value="">Default</option>
              {devices
                .filter((d) => d.deviceId)
                .map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || "Camera " + (i + 1)}
                  </option>
                ))}
              <option value="network">Network stream</option>
            </select>
            {device === "network" ? (
              <input
                type="url"
                autoComplete="off"
                aria-label={label + " stream URL"}
                placeholder="MJPEG URL"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            ) : (
              <select
                aria-label={label + " capture size"}
                value={size}
                onChange={(e) => setSize(e.target.value)}
              >
                <option value="">Auto size</option>
                {sizes.map((s) => (
                  <option key={s.height} value={s.width + "x" + s.height}>
                    {s.width} × {s.height}
                  </option>
                ))}
              </select>
            )}
            <button className="rig-button" disabled={busy} onClick={start}>
              Connect
            </button>
          </>
        )}
        {source && (
          <>
            <button
              className="rig-button"
              onClick={() => {
                onChange()
                control.stop()
              }}
            >
              Disconnect
            </button>
            {!rig && (
              <>
                <button
                  className="rig-button"

                  aria-label={"Rotate " + label}
                  onClick={() => {
                    onChange()
                    control.setTransform({
                      ...transform,
                      rotation: (transform.rotation + 90) % 360,
                    })
                  }}
                >
                  <RotateCw size={16} />
                </button>
                <button
                  className="rig-button"

                  aria-label={"Mirror " + label}
                  onClick={() => {
                    onChange()
                    control.setTransform({
                      ...transform,
                      mirrorX: !transform.mirrorX,
                    })
                  }}
                >
                  <FlipHorizontal size={16} />
                </button>
              </>
            )}
            {rig && eye && lock && (
              <button
                className="rig-button"
                disabled={!lock.ready && !eye.settings.locked}
                onClick={() => {
                  onChange()
                  eye.configure({ locked: !eye.settings.locked }, false)
                }}
              >
                {eye.settings.locked
                  ? "Unlock eye"
                  : "Lock eye · " + Math.round(lock.progress) + "%"}
              </button>
            )}
          </>
        )}
      </div>
      {(warning || error) && <small role="alert">{warning || error}</small>}
      {mismatch && (
        <small role="alert">
          Reconnect at the calibrated size of {lens.width} × {lens.height}.
        </small>
      )}
    </section>
  )
}
