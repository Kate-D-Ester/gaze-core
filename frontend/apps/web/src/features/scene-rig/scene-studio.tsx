"use client"
import { useEffect, useMemo, useRef, useState } from "react"
import { Box, Sun, Moon, ArrowLeft } from "lucide-react"
import { useRemoteTheme } from "../tracking-ui/use-remote-theme"
import { useTracker } from "../eye-tracking/use-tracker"
import { useSceneCamera } from "../scene-eye-tracking/use-scene-camera"
import type { Point } from "../eye-tracking/eye-tracking.types"
import { SceneClient } from "./scene-client"
import { Feed } from "./feed"
import { RigCapture } from "./setup"
import { captureCards, sides } from "./inputs"
import { useSceneStream } from "./use-scene-stream"
import type {
  SessionProps,
  SceneMode,
  SceneRig,
  SceneStudioProps,
  StudioWorkspaceProps,
} from "./scene.types"
import { SceneHelp } from "./scene-help"
import { guideLink, rigHelp } from "./guidance"
import {
  checkSummary,
  depthDetails,
  isValidDepth,
  makeTarget,
  projectionLabel,
} from "./targets"
import "./scene.css"

function describe(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Unable to reach the scene service."
}

const modes = {
  both: "Both eyes",
  left: "Left eye only",
  right: "Right eye only",
}

export function SceneStudio({
  endpoint,
  bearer,
  guideUrl = "/calibration/assembly.html",
  onBack,
  onUnauthorized,
}: SceneStudioProps) {
  const { theme, toggleTheme } = useRemoteTheme()
  const guide = useRef<HTMLDialogElement>(null)
  const [showGuide, setShowGuide] = useState(false)
  const [rigs, setRigs] = useState<SceneRig[]>()
  const [creating, setCreating] = useState(false)
  const [layout, setLayout] = useState<SceneMode>("both")
  const [error, setError] = useState("")
  const [request, setRequest] = useState(0)
  const [pending, setPending] = useState(false)
  const client = useMemo(
    () => new SceneClient(endpoint, bearer, onUnauthorized),
    [endpoint, bearer, onUnauthorized]
  )
  const active = rigs?.find((row) => row.active)
  const rig = creating ? undefined : active
  const mode = rig?.mode ?? layout
  useEffect(() => {
    let current = true
    client
      .list()
      .then((rows) => {
        if (current) {
          setRigs(rows)
        }
      })
      .catch((reason) => {
        if (current) {
          setError(describe(reason))
        }
      })
    return () => {
      current = false
    }
  }, [client, request])

  function reload() {
    setRigs(undefined)
    setError("")
    setCreating(false)
    setRequest((n) => n + 1)
  }
  function saved(value: SceneRig) {
    setRigs((list) => [
      value,
      ...(list ?? [])
        .filter((row) => row.id !== value.id)
        .map((row) => ({ ...row, active: false })),
    ])
    setCreating(false)
    setError("")
  }
  async function choose(id: string) {
    if (!id) {
      setCreating(true)
      return
    }
    if (active?.id === id) {
      setCreating(false)
      return
    }
    setPending(true)
    try {
      saved(await client.activate(id))
    } catch (reason) {
      setError(describe(reason))
    } finally {
      setPending(false)
    }
  }
  async function remove() {
    if (!rig || !window.confirm("Delete this rig and its saved calibration?")) {
      return
    }
    setPending(true)
    try {
      await client.remove(rig.id)
      reload()
    } catch (reason) {
      setError(describe(reason))
    } finally {
      setPending(false)
    }
  }
  return (
    <main className="scene-studio" data-theme={theme}>
      <div className="rig-shell">
        <header className="rig-row">
          <div className="rig-controls">
            {onBack ? (
              <button className="rig-button" onClick={onBack}>
                <ArrowLeft size={16} />
                Back
              </button>
            ) : (
              <a href="/" className="rig-home">
                GazeCore
              </a>
            )}
            <h1>Scene tracking</h1>
          </div>
          <div className="rig-controls">
            <button
              className="rig-button"
              onClick={toggleTheme}
              aria-label="Switch color theme"
            >
              {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
              {theme === "dark" ? "Latte" : "Espresso"}
            </button>
            {rigs && (
              <button
                className="rig-button primary"
                onClick={() => {
                  setShowGuide(true)
                  guide.current?.showModal()
                }}
              >
                <Box size={17} />
                3D assembly
              </button>
            )}
          </div>
        </header>
        {error && (
          <div className="rig-controls" role="alert">
            {error}
            <button className="rig-button" onClick={reload}>
              Reload rigs
            </button>
          </div>
        )}
        {!rigs && !error && <p role="status">Loading your rigs…</p>}
        {rigs && (
          <>
            <div className="rig-row rig-toolbar">
              <div className="rig-controls">
                <label>
                  Rig{" "}
                  <select
                    aria-label="Rig"
                    disabled={pending}
                    value={rig?.id ?? ""}
                    onChange={(e) => choose(e.target.value)}
                  >
                    <option value="">New rig</option>
                    {rigs.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                {rig ? (
                  <>
                    <span>{modes[mode]}</span>
                    <button
                      className="rig-button"
                      disabled={pending}
                      onClick={remove}
                    >
                      Delete rig
                    </button>
                  </>
                ) : (
                  <label>
                    Cameras{" "}
                    <select
                      aria-label="Cameras"
                      value={layout}
                      onChange={(e) => setLayout(e.target.value as SceneMode)}
                    >
                      {Object.entries(modes).map(([value, title]) => (
                        <option key={value} value={value}>
                          {title} + scene
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {rig && (
                <button
                  className="rig-button"
                  disabled={pending}
                  onClick={() => choose("")}
                >
                  Add rig
                </button>
              )}
            </div>
            <Workspace
              key={rig?.id ?? mode}
              client={client}
              mode={mode}
              rig={rig}
              onSaved={saved}
              onCancel={() => {
                if (active) {
                  setCreating(false)
                } else {
                  reload()
                }
              }}
            />
          </>
        )}
      </div>
      <dialog
        ref={guide}
        aria-label="3D assembly"
        onClose={() => setShowGuide(false)}
      >
        <div className="rig-row">
          <strong>{modes[mode]} + scene</strong>
          <button className="rig-button" onClick={() => guide.current?.close()}>
            Close guide
          </button>
        </div>
        {showGuide && (
          <iframe
            title="Card placement and gaze checks"
            src={guideLink(guideUrl, mode, theme, !!rig)}
          />
        )}
      </dialog>
    </main>
  )
}

function Workspace(props: StudioWorkspaceProps) {
  const { mode } = props
  const left = useTracker(mode !== "right", "rig-left")
  const right = useTracker(mode !== "left", "rig-right")
  const { camera: scene } = useSceneCamera()
  return (
    <Session
      key={props.rig?.id ?? "new"}
      {...props}
      inputs={{ left, right, scene }}
    />
  )
}

function Session({
  client,
  mode,
  rig,
  onSaved,
  onCancel,
  inputs,
}: SessionProps) {
  const [version, setVersion] = useState(0)
  const [target, setTarget] = useState<Point>()
  const [depth, setDepth] = useState("")
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState("")
  const stream = useSceneStream(inputs, client, rig)
  const eyes = sides(mode)
  const scene = inputs.scene.getSnapshot()
  const locked =
    scene.connection === "live" &&
    !!scene.frame &&
    !!rig &&
    scene.frame.width === rig.lenses.scene.width &&
    scene.frame.height === rig.lenses.scene.height &&
    eyes.every((side) => {
      const eye = inputs[side]
      const lens = rig.lenses[side]
      return (
        eye.settings.locked &&
        eye.connection === "live" &&
        !!lens &&
        eye.frame?.width === lens.width &&
        eye.frame.height === lens.height
      )
    })
  const { checking, allowDepth, allowPlane, requireDepth, canVerify } =
    stream.options
  let heading = "Wearer calibration"
  if (checking) {
    heading = "Check gaze"
  }
  if (stream.verified) {
    heading = stream.live ? "Live gaze" : "Ready to track"
  }
  const active = stream.collecting || stream.live || saving
  const canRecord = isValidDepth(depth, requireDepth)
  function reset() {
    stream.reset()
    setVersion((n) => n + 1)
    setMessage("")
    setDepth("")
    setTarget(undefined)
  }
  async function calibrate() {
    if (!rig) {
      return
    }
    setSaving(true)
    setMessage("")
    try {
      const saved = await stream.verify()
      if (saved) {
        setDepth("")
        setTarget(undefined)
        onSaved(saved)
      }
    } catch (reason) {
      setMessage(describe(reason))
    } finally {
      setSaving(false)
    }
  }
  const point = stream.point
  const details = stream.verified && rig ? depthDetails(rig) : ""
  return (
    <>
      {!locked && (
        <div className="rig-controls rig-help">
          {rig
            ? "Remove the stand. Look around, then lock each eye."
            : "Connect one camera per view."}
          <SceneHelp
            label={rig ? "How to lock each eye" : "How to assign cameras"}
            text={rig ? rigHelp.lock : rigHelp.sources}
          />
        </div>
      )}
      <div className="rig-feeds">
        <Feed
          inputs={inputs}
          role="scene"
          rig={rig}
          target={stream.live ? undefined : target}
          onTarget={rig && !active && !stream.verified ? setTarget : undefined}
          result={point}
          onChange={reset}
        />
        <div className="rig-eyes">
          {eyes.map((side) => (
            <Feed
              key={side}
              inputs={inputs}
              role={side}
              rig={rig}
              onChange={reset}
            />
          ))}
        </div>
      </div>
      {!rig ? (
        <RigCapture
          key={version}
          client={client}
          mode={mode}
          capture={(roles) => captureCards(inputs, roles)}
          onCreated={onSaved}
          onCancel={onCancel}
        />
      ) : (
        <section className="rig-wearer">
          <div className="rig-row">
            <div className="rig-controls">
              <h2>{heading}</h2>
              {!stream.verified && (
                <SceneHelp
                  label="How to fit gaze"
                  text={checking ? rigHelp.check : rigHelp.targets}
                />
              )}
            </div>
            {rig.ready && (
              <div className="rig-controls rig-result">
                <span>
                  {projectionLabel(rig)} · Worst check {checkSummary(rig)}
                </span>
                {details && <SceneHelp label="Target results" text={details} />}
              </div>
            )}
          </div>
          {stream.verified && (
            <div className="rig-controls">
              <button
                className="rig-button primary"
                disabled={
                  !stream.live &&
                  (!stream.verified || !locked || stream.collecting || saving)
                }
                onClick={stream.live ? stream.stop : stream.start}
              >
                {stream.live ? "Stop tracking" : "Start tracking"}
              </button>
              {!stream.live && (
                <button className="rig-button" onClick={reset}>
                  Check again
                </button>
              )}
              {point?.pixel && (
                <output>
                  {point.pixel.map((n) => n.toFixed(1)).join(", ")} px{" "}
                  {point.depthMm !== null &&
                    "· ≈" + Math.round(point.depthMm) + " mm"}
                  {point.reason && "· " + point.reason}
                </output>
              )}
            </div>
          )}
          {!stream.verified && (
            <>
              {rig.ready && stream.holds.length === 0 && (
                <button
                  className="rig-button"
                  disabled={active}
                  onClick={() => {
                    setMessage("")
                    setDepth("")
                    setTarget(undefined)
                    stream.switchFit()
                  }}
                >
                  {checking ? "New fit" : "Use saved fit"}
                </button>
              )}
              <div className="rig-controls">
                <span>
                  {target
                    ? target.map(Math.round).join(", ") + " px"
                    : "Pick a target in the scene"}{" "}
                  · {stream.holds.length} holds
                </span>
                {(allowDepth || allowPlane) && (
                  <label>
                    {stream.options.distanceLabel}{" "}
                    <input
                      type="number"
                      min={80}
                      max={10000}
                      placeholder={stream.options.placeholder}
                      value={depth}
                      disabled={active}
                      onChange={(e) => setDepth(e.target.value)}
                    />
                  </label>
                )}
                <SceneHelp
                  label="Gaze distance and depth"
                  text={mode === "both" ? rigHelp.depth : rigHelp.mono}
                />
                <button
                  className="rig-button"
                  disabled={
                    active ||
                    !locked ||
                    !target ||
                    !canRecord ||
                    stream.holds.length >= 16
                  }
                  onClick={() => {
                    if (!target) {
                      return
                    }
                    setMessage("")
                    stream.record(makeTarget(target, depth, stream.options))
                    setDepth("")
                    setTarget(undefined)
                  }}
                >
                  Record hold
                </button>
                <button
                  className="rig-button"
                  disabled={active || !stream.holds.length}
                  onClick={() => {
                    stream.undo()
                    setMessage("")
                  }}
                >
                  Undo
                </button>
                <button
                  className="rig-button primary"
                  disabled={active || !locked || !canVerify}
                  onClick={calibrate}
                >
                  {checking ? "Check saved fit" : "Verify and save"}
                </button>
              </div>
            </>
          )}
          {message && <p role="alert">{message}</p>}
          {!point?.pixel && (
            <p role="status">{point?.reason ?? stream.status}</p>
          )}
        </section>
      )}
    </>
  )
}
