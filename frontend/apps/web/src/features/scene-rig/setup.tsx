"use client"

import { useRef, useState } from "react"
import type { RigRole } from "../scene-eye-tracking/rig-vision.types"
import type { EyeSide, SceneSetup } from "./scene.types"
import type { RigCaptureProps } from "./setup.types"
import { SceneHelp } from "./scene-help"
import { rigHelp, positions, poses, steps } from "./guidance"
import "./setup.css"

const labels = { scene: "Scene", left: "Left eye", right: "Right eye" }
function measurement(
  name: string,
  label: string,
  value: number,
  min = -2000,
  max = 2000
) {
  return (
    <label>
      {label}
      <input
        required
        name={name}
        type="number"
        step="any"
        min={min}
        max={max}
        defaultValue={value}
      />
    </label>
  )
}

function readMeasurements(form: HTMLFormElement, eyes: EyeSide[]) {
  const data = new FormData(form)
  const read = (key: string) => Number(data.get(key))
  const name = String(data.get("name")).trim()
  if (!name) {
    throw new Error("Enter a rig name.")
  }
  const squareMm: SceneSetup["squareMm"] = { scene: read("scene") }
  const wire: SceneSetup["wire"] = {
    scene: {
      hubToHousingMm: read("hub"),
      housingToTMm: read("stem"),
      heightMm: read("height"),
      offsetMm: read("offset"),
    },
  }
  if (wire.scene.hubToHousingMm + wire.scene.housingToTMm <= 0) {
    throw new Error("The T must be ahead of hub C. Check both stem distances.")
  }
  for (const eye of eyes) {
    squareMm[eye] = read(eye)
    const cameraSide = data.get(eye + "side")
    if (
      cameraSide !== "left" &&
      cameraSide !== "right" &&
      cameraSide !== "swivel"
    ) {
      throw new Error("Choose a camera side.")
    }
    wire[eye] = {
      cameraSide,
      distanceMm: read(eye + "distance"),
      heightMm: read(eye + "height"),
      angleDeg: read(eye + "angle"),
      tiltDeg: read(eye + "tilt"),
    }
    if (cameraSide === "swivel") {
      wire[eye].edgeDeg = read(eye + "edge")
    }
  }
  return { name, wire, squareMm }
}

export function RigCapture(props: RigCaptureProps) {
  return <CaptureSession key={props.mode} {...props} />
}

function CaptureSession({
  client,
  mode,
  capture,
  onCreated,
  onCancel,
}: RigCaptureProps) {
  const eyes: EyeSide[] = mode === "both" ? ["left", "right"] : [mode]
  const roles: RigRole[] = ["scene", ...eyes]
  const [step, setStep] = useState(0)
  const [views, setViews] = useState<SceneSetup["views"]>({ scene: [] })
  const [holds, setHolds] = useState<SceneSetup["holds"]>([])
  const [swivel, setSwivel] = useState({ left: true, right: true })
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const latest = useRef(new Map<RigRole, number>())
  const ready = roles.every((role) => (views[role]?.length ?? 0) >= 10)

  async function run(message: string, action: () => Promise<void>) {
    if (busy) {
      return
    }
    setBusy(message)
    setError("")
    try {
      await action()
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Request failed. Check the connection and retry."
      )
    } finally {
      setBusy("")
    }
  }

  async function record(single?: RigRole) {
    const requested = single ? [single] : roles
    const frames = capture(requested)
    const cards = requested.map((role) => {
      const frame = frames[role]
      if (!frame?.jpeg) {
        throw new Error(
          "No frame from " + labels[role] + ". Check the preview and retry."
        )
      }
      const { time } = frame
      const now = time > 1e12 ? Date.now() : performance.now()
      if (
        !Number.isFinite(time) ||
        time < 0 ||
        time <= (latest.current.get(role) ?? -1) ||
        now - time > 500 ||
        time - now > 100
      ) {
        throw new Error(
          labels[role] + " needs a fresh frame. Check the live feed and retry."
        )
      }
      return { role, time, jpeg: frame.jpeg }
    })
    const times = cards.map((card) => card.time)
    if (Math.max(...times) - Math.min(...times) > 100) {
      throw new Error(
        "Frames were more than 100 ms apart. Hold still and retry."
      )
    }
    for (const { role, time } of cards) {
      latest.current.set(role, time)
    }
    const results = await Promise.all(
      cards.map(async ({ role, time, jpeg }) => {
        const view = await client.observe(role, jpeg)
        const first = views[role]?.[0] ?? holds[0]?.[role]
        if (
          first &&
          (first.width !== view.width || first.height !== view.height)
        ) {
          throw new Error(
            "Restore the " +
              labels[role] +
              " resolution to " +
              first.width +
              " × " +
              first.height +
              " or restart setup."
          )
        }
        return { role, time, view }
      })
    )
    if (single) {
      setViews({
        ...views,
        [single]: [...(views[single] ?? []), results[0].view],
      })
      return
    }
    const hold = Object.fromEntries(
      results.map(({ role, time, view }) => [role, { ...view, time }])
    ) as SceneSetup["holds"][number]
    setHolds([...holds, hold])
  }

  return (
    <form
      className="rig-capture"
      onSubmit={(event) => {
        event.preventDefault()
        if (step !== 2 || !ready || holds.length < 4) {
          return
        }
        const form = event.currentTarget
        void run("Calculating and saving…", async () => {
          const measurements = readMeasurements(form, eyes)
          const rig = await client.create({
            ...measurements,
            mode,
            views,
            holds,
          })
          if (form.isConnected) {
            onCreated(rig)
          }
        })
      }}
    >
      <nav className="rig-progress" aria-label="Rig setup">
        {steps.map((label, index) => (
          <button
            type="button"
            key={label}
            className="rig-button"
            aria-current={index === step ? "step" : undefined}
            disabled={
              !!busy ||
              (index > 0 && !ready) ||
              (index === 2 && holds.length < 4)
            }
            onClick={() => {
              setStep(index)
              setError("")
            }}
          >
            <span>{index + 1}</span>
            {label}
          </button>
        ))}
      </nav>
      <fieldset hidden={step !== 0} disabled={!!busy} aria-label="Cards">
        <div className="rig-row">
          <div className="rig-controls">
            <strong>One card per camera</strong>
            <SceneHelp label="How to capture cards" text={rigHelp.cards} />
          </div>
          <div className="rig-controls">
            <small>Captures upload a photo</small>
            <SceneHelp label="What gets uploaded" text={rigHelp.privacy} />
          </div>
        </div>
        {roles.map((role) => {
          const list = views[role] ?? []
          return (
            <div className="rig-capture-row" key={role}>
              <div>
                <strong>
                  {labels[role]} · {list.length} / 10
                </strong>
                <small>{positions[list.length] ?? "Ready"}</small>
              </div>
              {list.length > 0 && (
                <button
                  type="button"
                  className="rig-button"
                  aria-label={"Undo last " + role + " view"}
                  onClick={() =>
                    setViews({ ...views, [role]: list.slice(0, -1) })
                  }
                >
                  Undo
                </button>
              )}
              <button
                type="button"
                className="rig-button"
                disabled={list.length >= 60}
                onClick={() =>
                  run("Checking " + labels[role] + "…", () => record(role))
                }
              >
                Capture {role}
              </button>
            </div>
          )
        })}
      </fieldset>
      <fieldset hidden={step !== 1} disabled={!!busy} aria-label="Alignment">
        <div className="rig-controls">
          <strong>Move the stand. Keep the glasses still.</strong>
          <SceneHelp label="How to align the stand" text={rigHelp.poses} />
        </div>
        <div className="rig-capture-row">
          <div>
            <strong>Poses · {holds.length} / 4</strong>
            <small>{poses[holds.length] ?? "Ready"}</small>
          </div>
          {holds.length > 0 && (
            <button
              type="button"
              className="rig-button"
              onClick={() => setHolds(holds.slice(0, -1))}
            >
              Undo pose
            </button>
          )}
          <button
            type="button"
            className="rig-button"
            disabled={!ready || holds.length >= 24}
            onClick={() => run("Checking all cards…", () => record())}
          >
            Capture pose
          </button>
        </div>
      </fieldset>
      <fieldset
        hidden={step !== 2}
        disabled={!!busy || step !== 2}
        aria-label="Measurements"
      >
        <div className="rig-controls">
          <strong>Printed squares · mm</strong>
          <SceneHelp
            label="Measure the printed squares"
            text={rigHelp.squares}
          />
          <small>Replace example values with your measurements.</small>
        </div>
        <div className="rig-capture-grid">
          {roles.map((role) => (
            <div key={role}>
              {measurement(
                role,
                labels[role] + " square",
                role === "scene" ? 8 : 4,
                0.01,
                200
              )}
            </div>
          ))}
        </div>
        <h4 className="rig-controls">
          Scene stem · mm{" "}
          <SceneHelp label="Measure the stem" text={rigHelp.stem} />
        </h4>
        <div className="rig-capture-grid">
          {measurement("hub", "C to housing front", 10)}
          {measurement("stem", "Housing front to T", 110, 0.01)}
          {measurement("height", "Grid center height", 62)}
          {measurement("offset", "Side offset (±)", 0)}
        </div>
        {eyes.map((eye) => (
          <div key={eye}>
            <h4 className="rig-controls">
              {labels[eye]} arm · mm{" "}
              <SceneHelp
                label={"Measure the " + eye + " arm"}
                text={rigHelp.arm}
              />
            </h4>
            <div className="rig-capture-grid">
              {measurement(
                eye + "distance",
                "C to center in plan",
                42.43,
                0.01
              )}
              {measurement(eye + "height", "Grid center height", 40)}
              {measurement(
                eye + "angle",
                "Branch angle (°)",
                eye === "left" ? 135 : -135,
                -180,
                180
              )}
              <div>
                <div className="rig-controls">
                  Camera side{" "}
                  <SceneHelp
                    label={"Set the " + eye + " card angle"}
                    text={rigHelp.swivel}
                  />
                </div>
                <select
                  aria-label={eye + " camera side"}
                  name={eye + "side"}
                  defaultValue="swivel"
                  onChange={(event) =>
                    setSwivel({
                      ...swivel,
                      [eye]: event.target.value === "swivel",
                    })
                  }
                >
                  <option value="swivel">Swivel</option>
                  <option value="left">Left of branch</option>
                  <option value="right">Right of branch</option>
                </select>
              </div>
              {swivel[eye] &&
                measurement(
                  eye + "edge",
                  "O → X angle (°)",
                  eye === "left" ? 135 : 45,
                  -180,
                  180
                )}
              {measurement(eye + "tilt", "Card tilt (°)", 0, -90, 90)}
            </div>
          </div>
        ))}
        <label>
          Rig name
          <input name="name" required maxLength={64} placeholder="My glasses" />
        </label>
      </fieldset>
      <div role="status">{busy}</div>
      {error && <div role="alert">{error}</div>}
      <div className="rig-capture-row">
        <button
          type="button"
          className="rig-button"
          disabled={!!busy}
          onClick={onCancel}
        >
          Cancel
        </button>
        {step < 2 && (
          <button
            className="rig-button primary"
            type="button"
            disabled={!!busy || !ready || (step === 1 && holds.length < 4)}
            onClick={() => {
              setStep(step + 1)
              setError("")
            }}
          >
            Next
          </button>
        )}
        {step === 2 && (
          <button
            type="submit"
            className="rig-button primary"
            disabled={!!busy || !ready || holds.length < 4}
          >
            Save rig
          </button>
        )}
      </div>
    </form>
  )
}
