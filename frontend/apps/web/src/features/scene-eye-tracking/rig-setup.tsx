import type { StereoAlignment } from "./rig-vision.types"
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react"
import { EyeButtonStyles, EyeFieldStyles } from "../tracking-ui/control-styles"
import {
  readRigProfiles,
  RIG_ROLES,
  ROLE_LABELS,
  saveRigProfile,
  type MeasuredRigProfile,
} from "./rig-profile"
import {
  fitRigAlignment,
  fitRigLens,
  type RigBoard,
  type RigFace,
  type RigRole,
} from "./rig-vision"
import {
  DEFAULT_EYE_SQUARE_MM,
  DEFAULT_FIXTURE_SCENE_SQUARE_MM,
} from "./calibration-card-sizes"
import { RigFixtureOverview } from "./rig-setup-overview"
import { lensCorrection } from "./rig-vision-geometry"
import { RigProfileBackup } from "./rig-setup-backup"
import { RigBoardTool } from "./rig-setup-board"
import { RigSetupCapture } from "./rig-setup-capture"
import { RigFixtureMeasurements } from "./rig-setup-fixture"
import type {
  LensResult,
  RigCapture,
  RigSetupProps,
  RigWizardProps,
  WireFixtureGeometry,
} from "./rig-setup.types"

const initialBoards = Object.fromEntries(
  RIG_ROLES.map((role) => [role, { rows: 5, columns: 7, role, squareMm: 0 }])
) as Record<RigRole, RigBoard>
const cameraRoles = {
  left: ["left"],
  right: ["right"],
  scene: ["scene"],
} as const
const steps = [
  "Prepare cards",
  "Left lens",
  "Right lens",
  "Scene lens",
  "Measure fixture",
  "Align cameras",
  "Save rig",
]

const sensorLocations = [
  ["Center", 0.5, 0.5],
  ["Left", 0, 0.5],
  ["Right", 1, 0.5],
  ["Top", 0.5, 0],
  ["Bottom", 0.5, 1],
  ["Top left", 0, 0],
  ["Top right", 1, 0],
  ["Bottom left", 0, 1],
  ["Bottom right", 1, 1],
] as const

function SceneLensReport({ lens }: Pick<LensResult, "lens">) {
  return (
    <details className="text-xs">
      <summary className="cursor-pointer py-1">
        Scene lens correction · {lens.width} × {lens.height}
      </summary>
      <p className="my-2">
        Modeled shift from the sensor to an ideal image. Positive values point
        right and down. This is not gaze error.
      </p>
      <table className="w-full text-right tabular-nums">
        <thead>
          <tr>
            <th className="text-left">Location</th>
            <th>X (px)</th>
            <th>Y (px)</th>
            <th>Angle</th>
          </tr>
        </thead>
        <tbody>
          {sensorLocations.map(([label, horizontal, vertical]) => {
            const correction = lensCorrection(lens, [
              horizontal * (lens.width - 1),
              vertical * (lens.height - 1),
            ])
            return (
              correction && (
                <tr key={label}>
                  <th scope="row" className="py-1 text-left font-normal">
                    {label}
                  </th>
                  <td>{correction.horizontalPx.toFixed(1)}</td>
                  <td>{correction.verticalPx.toFixed(1)}</td>
                  <td>{correction.degrees.toFixed(2)}°</td>
                </tr>
              )
            )
          })}
        </tbody>
      </table>
    </details>
  )
}

function RigWizard({
  cameraKey,
  cameraModes,
  getImages,
  onSelect,
  disabled,
  onExit,
}: RigWizardProps) {
  const [stage, setStage] = useState(0)
  const [name, setName] = useState("")
  const [mounts, setMounts] = useState({ left: "", right: "" })
  const [boards, setBoards] = useState(initialBoards)
  const [lensBoards, setLensBoards] = useState(initialBoards)
  const [openCard, setOpenCard] = useState<RigRole>("left")
  const [check, setCheck] = useState<"one" | "all" | null>(null)
  // Detection needs the grid layout and ID range. Use nominal size for the
  // preview until a ruler reading is available for the calibration.
  const previewBoards = useMemo(
    () => ({
      left: {
        ...boards.left,
        squareMm: boards.left.squareMm || DEFAULT_EYE_SQUARE_MM,
      },
      right: {
        ...boards.right,
        squareMm: boards.right.squareMm || DEFAULT_EYE_SQUARE_MM,
      },
      scene: {
        ...boards.scene,
        squareMm: boards.scene.squareMm || DEFAULT_FIXTURE_SCENE_SQUARE_MM,
      },
    }),
    [boards]
  )
  const [fits, setFits] = useState<Partial<Record<RigRole, LensResult>>>({})
  const [faces, setFaces] = useState<Record<RigRole, RigFace> | null>(null)
  const [wire, setWire] = useState<WireFixtureGeometry | null>(null)
  const [alignment, setAlignment] = useState<StereoAlignment | null>(null)
  const [error, setError] = useState("")
  const role = RIG_ROLES[stage - 1]
  const lenses = () => ({
    left: fits.left!.lens,
    right: fits.right!.lens,
    scene: fits.scene!.lens,
  })
  const ready =
    !!cameraKey &&
    !!name.trim() &&
    !!mounts.left.trim() &&
    !!mounts.right.trim() &&
    RIG_ROLES.every(
      (r) => Number.isFinite(boards[r].squareMm) && boards[r].squareMm > 0
    )
  function save() {
    if (!ready || !alignment || !cameraKey || !cameraModes || disabled) {
      return
    }
    const profile: MeasuredRigProfile = {
      version: 1,
      id: crypto.randomUUID(),
      name: name.trim(),
      mounts: { left: mounts.left.trim(), right: mounts.right.trim() },
      cameraKey,
      cameraModes,
      lenses: lenses(),
      poses: { left: alignment.left, right: alignment.right },
      quality: {
        left: fits.left!.checkRms,
        right: fits.right!.checkRms,
        scene: fits.scene!.checkRms,
        alignment: alignment.rms,
      },
    }
    try {
      saveRigProfile(profile)
      onSelect(profile)
      onExit()
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Could not save this profile. Try again."
      )
    }
  }
  return (
    <fieldset
      disabled={disabled}
      className="grid min-w-0 gap-4 rounded-lg border border-[var(--border)] p-3 text-sm sm:p-5"
    >
      <div className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-xs text-[var(--dim)]">
              Step {stage + 1} of {steps.length}
            </p>
            <h3 className="text-base font-semibold">{steps[stage]}</h3>
          </div>
          <button
            type="button"
            className={`eye-button ${EyeButtonStyles} secondary`}
            onClick={onExit}
          >
            Discard setup
          </button>
        </div>
        <progress
          className="h-1.5 w-full appearance-none overflow-hidden rounded-full bg-[var(--muted)] [&::-moz-progress-bar]:bg-[var(--primary)] [&::-webkit-progress-bar]:bg-[var(--muted)] [&::-webkit-progress-value]:bg-[var(--primary)]"
          max={steps.length}
          value={stage + 1}
          aria-label="Rig setup progress"
        />
      </div>
      {stage === 0 && (
        <>
          <p>
            With the headset off, connect all three cameras. Set all three
            mounts, focus and camera modes as you will use them. Mark each
            adjustable joint so you can return to these positions.
          </p>
          <a
            className={EyeButtonStyles}
            href="/calibration/assembly.html"
            target="_blank"
            rel="noopener"
          >
            Explore the 3D stand and camera placements
          </a>
          <RigFixtureOverview />
          <div className="grid gap-x-2 sm:grid-cols-3">
            <label className={EyeFieldStyles}>
              Rig profile name and scene mount
              <input
                maxLength={60}
                value={name}
                placeholder="Desk headset · scene on right rim"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {(["left", "right"] as const).map((r) => (
              <label className={EyeFieldStyles} key={r}>
                {ROLE_LABELS[r]} mount setting
                <input
                  maxLength={60}
                  value={mounts[r]}
                  placeholder={r === "left" ? "L · notch 2" : "R · notch 3"}
                  onChange={(e) =>
                    setMounts({ ...mounts, [r]: e.target.value })
                  }
                />
              </label>
            ))}
          </div>
          <p>
            Use your three compact cards. Start with the eye grids where the
            pupils would be. Keep O at top left and X at top right. For low or
            nose mounts, swivel the clips to face the lenses and measure the
            turn. Face each printed grid toward its eye camera. Center the ESP
            card on the forward T crossbar, facing its lens at a sharp working
            distance.
          </p>
          <a
            href="/calibration/gazecore-compact-fixture-cards.pdf"
            download
            className={`eye-button ${EyeButtonStyles} secondary justify-self-start`}
          >
            Print compact Y-fixture cards
          </a>
          <div
            className="grid grid-cols-3 gap-2"
            role="group"
            aria-label="Fixture cards"
          >
            {RIG_ROLES.map((r) => (
              <button
                type="button"
                key={r}
                className={`eye-button ${EyeButtonStyles} min-w-0 px-2 ${openCard === r ? "primary" : "secondary"}`}
                aria-pressed={openCard === r}
                onClick={() => setOpenCard(r)}
              >
                {ROLE_LABELS[r]} card{boards[r].squareMm > 0 ? " ✓" : ""}
              </button>
            ))}
          </div>
          {RIG_ROLES.map((r) => (
            <div hidden={openCard !== r} key={r}>
              <RigBoardTool
                label={ROLE_LABELS[r] + " card"}
                board={boards[r]}
                nominalSquareMm={
                  r === "scene" ? DEFAULT_FIXTURE_SCENE_SQUARE_MM : undefined
                }
                onChange={(b) => setBoards((old) => ({ ...old, [r]: b }))}
              />
            </div>
          ))}
          {openCard === "scene" && (
            <p className="text-xs">
              For a wide ESP view, try the largest card on the compact sheet (8
              mm squares, 72 × 56 mm cutout). If small, slide the T closer while
              sharp or increase the camera resolution before fitting.
            </p>
          )}
          <div className="grid gap-2">
            <button
              type="button"
              className={`eye-button ${EyeButtonStyles} secondary justify-self-start`}
              aria-expanded={check === "one"}
              onClick={() => setCheck(check === "one" ? null : "one")}
            >
              {check === "one" ? "Hide camera check" : "Check card in camera"}
            </button>
            <button
              type="button"
              className={EyeButtonStyles}
              aria-expanded={check === "all"}
              onClick={() => setCheck(check === "all" ? null : "all")}
            >
              {check === "all"
                ? "Hide three-camera check"
                : "Check all three cards together"}
            </button>
            {check === "all" && (
              <>
                <p>
                  Temporarily clip all three prints in place. Hold still, then
                  try each small turn and tilt. Check that all three grids stay
                  readable. This checks visibility only.
                </p>
                <RigSetupCapture
                  key="all"
                  roles={RIG_ROLES}
                  boards={previewBoards}
                  getImages={getImages}
                  disabled={disabled}
                />
              </>
            )}
            {check === "one" && (
              <>
                <p className="text-xs">
                  Hold this card where it will sit on the fixture. Check that
                  its corners stay visible as you tilt it slightly. You can do
                  this before entering any ruler measurement.
                </p>
                <RigSetupCapture
                  key={openCard}
                  roles={cameraRoles[openCard]}
                  boards={previewBoards}
                  getImages={getImages}
                  disabled={disabled}
                />
              </>
            )}
          </div>
          <p className="text-xs">
            Measure across seven checker squares on each print, excluding the
            border. The largest compact patterns are nominally 28 mm for each
            eye and 56 mm for Scene. Use the actual widths. The lens steps reuse
            these cards.
          </p>
          {!cameraKey && (
            <p role="status">
              Connect two eye streams and one scene stream to start lens
              capture.
            </p>
          )}
          <button
            type="button"
            disabled={!ready}
            className={`eye-button ${EyeButtonStyles} primary justify-self-start`}
            onClick={() => {
              setLensBoards(boards)
              setStage(1)
            }}
          >
            Continue to left lens
          </button>
        </>
      )}
      {stage >= 1 && stage <= 3 && (
        <>
          <p>
            Hold the {ROLE_LABELS[role].toLowerCase()} card in front of its
            camera.{" "}
            {role === "scene"
              ? "Use the scene camera’s normal focus distance."
              : "Place the pattern at the distance of the eye, keeping the eye camera in its marked mount."}{" "}
            Move it to the center, edges and corners. Tilt it left/right and
            up/down by about 15–35°. Pause at each pose until captured.
          </p>
          <details key={role} open={role === "scene" ? true : undefined}>
            <summary className="cursor-pointer">
              {role === "scene"
                ? "Measure the scene lens target"
                : "Screen board or different target size"}
            </summary>
            {role === "scene" && (
              <p>
                Keep using your measured Scene print. Move it around the full
                image and keep focus fixed. If you change targets, measure the
                new width first.
              </p>
            )}
            <RigBoardTool
              key={role}
              label={ROLE_LABELS[role] + " lens target"}
              board={lensBoards[role]}
              nominalSquareMm={lensBoards[role].squareMm || undefined}
              onChange={(b) => setLensBoards((old) => ({ ...old, [role]: b }))}
            />
          </details>
          {lensBoards[role].squareMm > 0 && (
            <RigSetupCapture
              key={role + lensBoards[role].squareMm}
              minimum={10}
              roles={cameraRoles[role]}
              boards={lensBoards}
              getImages={getImages}
              disabled={disabled}
              onFit={async (samples, signal) => {
                const result = await fitRigLens(
                  samples.map((s) => s[role]!),
                  lensBoards[role]
                )
                signal.throwIfAborted()
                setFits((old) => ({ ...old, [role]: result }))
                setStage(stage + 1)
              }}
            />
          )}
        </>
      )}
      {stage === 4 && (
        <>
          <details>
            <summary className="cursor-pointer">
              Check or change the three fixture card sizes
            </summary>
            {RIG_ROLES.map((r) => (
              <RigBoardTool
                key={r}
                label={ROLE_LABELS[r] + " fixture card"}
                board={boards[r]}
                nominalSquareMm={
                  r === "scene" ? DEFAULT_FIXTURE_SCENE_SQUARE_MM : undefined
                }
                onChange={(b) => setBoards((old) => ({ ...old, [r]: b }))}
              />
            ))}
          </details>
          <RigFixtureMeasurements
            boards={boards}
            initialFaces={faces}
            initialWire={wire}
            onDone={(result, measuredWire) => {
              setFaces(result)
              setWire(measuredWire ?? null)
              setStage(5)
            }}
          />
        </>
      )}
      {stage === 5 && faces && (
        <>
          <p>
            Leave every camera mounted and keep each labeled face in view of its
            matching camera. Move or tilt the{" "}
            <strong>entire rigid fixture</strong> as one piece. Hold it still
            while all three views are captured. Try level, small turns both ways
            and a slight tip. Keep the glasses still. Collect at least four
            distinct holds.
          </p>
          <RigSetupCapture
            minimum={4}
            roles={RIG_ROLES}
            boards={boards}
            getImages={getImages}
            disabled={disabled}
            onFit={async (samples, signal) => {
              const result = await fitRigAlignment(
                samples as RigCapture[],
                boards,
                faces,
                lenses()
              )
              signal.throwIfAborted()
              setAlignment(result)
              setStage(6)
            }}
          />
          <button
            type="button"
            className={EyeButtonStyles}
            onClick={() => setStage(4)}
          >
            Remeasure fixture faces
          </button>
        </>
      )}
      {stage === 6 && alignment && (
        <>
          <h4 className="font-semibold">Camera fit</h4>
          <dl className="grid grid-cols-2 gap-1">
            {RIG_ROLES.map((r) => (
              <div key={r}>
                <dt>{ROLE_LABELS[r]} · held-out error</dt>
                <dd>{fits[r]!.checkRms.toFixed(2)} px</dd>
              </div>
            ))}
            <div>
              <dt>Alignment error</dt>
              <dd>{alignment.rms.toFixed(2)} px</dd>
            </div>
          </dl>
          <h4 className="font-semibold">Estimated lens spacing</h4>
          <dl className="grid grid-cols-2 gap-1">
            <div>
              <dt>Left to scene</dt>
              <dd>{Math.hypot(...alignment.left.translation).toFixed(1)} mm</dd>
            </div>
            <div>
              <dt>Right to scene</dt>
              <dd>
                {Math.hypot(...alignment.right.translation).toFixed(1)} mm
              </dd>
            </div>
            <div>
              <dt>Left to right</dt>
              <dd>
                {Math.hypot(
                  ...alignment.left.translation.map(
                    (v, i) => v - alignment.right.translation[i]
                  )
                ).toFixed(1)}{" "}
                mm
              </dd>
            </div>
          </dl>
          <p>
            Compare these estimates with the distances between the lens centers
            on your frame. A scale error can pass the pixel checks. If the
            distances look wrong, check all print sizes and fixture measurements
            before saving. Remove the stand and check gaze separately.
          </p>
          <button
            type="button"
            className={EyeButtonStyles}
            onClick={() => setStage(4)}
          >
            Review fixture measurements
          </button>
          <SceneLensReport lens={fits.scene!.lens} />
          <label className={EyeFieldStyles}>
            Save profile as
            <input
              maxLength={60}
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setError("")
              }}
            />
          </label>
          <p>
            Left mount {mounts.left} · Right mount {mounts.right}. Include the
            scene position in the profile name. If any lens moves, measure a new
            profile.
          </p>
          {!cameraModes && (
            <p role="status">
              Waiting for all three camera modes before saving.
            </p>
          )}
          <button
            type="button"
            className={`eye-button ${EyeButtonStyles} primary justify-self-start`}
            disabled={!ready || !cameraModes}
            onClick={save}
          >
            Save and use measured rig
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  )
}
function RigLibrary(props: RigSetupProps) {
  const { cameraKey, onSelect, disabled } = props
  const [open, setOpen] = useState(false)
  const [id, setId] = useState("")
  const readCurrent = () => ({
    key: cameraKey,
    profiles: cameraKey ? readRigProfiles(cameraKey) : [],
  })
  const [library, setLibrary] = useState(readCurrent)
  if (library.key !== cameraKey) {
    setLibrary(readCurrent())
  }
  const profiles = library.profiles
  const selected = profiles.find((p) => p.id === id)
  if (open) {
    return (
      <RigWizard
        {...props}
        onExit={() => {
          setOpen(false)
          setLibrary(readCurrent())
        }}
      />
    )
  }
  return (
    <fieldset
      disabled={disabled}
      className="grid min-w-0 gap-2 rounded-lg border border-[var(--border)] p-3 text-sm sm:p-5"
    >
      <h3 className="text-base font-semibold">Set up or reuse a rig</h3>
      <p className="text-xs leading-relaxed text-[var(--dim)]">
        {profiles.length
          ? "Check the scene mount, both eye mounts and focus against the saved setup. Measure again if any lens moved."
          : "Measure your headset to save a profile you can reuse for future wearers."}
      </p>
      <button
        type="button"
        className={`eye-button ${EyeButtonStyles} ${profiles.length ? "secondary" : "primary"} justify-self-start`}
        onClick={() => {
          onSelect(null)
          setOpen(true)
          setId("")
        }}
      >
        Measure a new rig
      </button>
      {!!profiles.length && (
        <div className="grid gap-2 border-t border-[var(--border)]">
          <label className={EyeFieldStyles}>
            Saved mount settings
            <select
              value={id}
              onChange={(e) => {
                setId(e.target.value)
                onSelect(null)
              }}
            >
              <option value="">Choose a mount pair</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name} · Left {profile.mounts.left} · Right{" "}
                  {profile.mounts.right}
                </option>
              ))}
            </select>
          </label>
          {selected && <SceneLensReport lens={selected.lenses.scene} />}
          <button
            type="button"
            className={`eye-button ${EyeButtonStyles} primary justify-self-start`}
            disabled={!selected || !cameraKey}
            onClick={() => {
              if (selected && selected.cameraKey === cameraKey) {
                onSelect(selected)
              }
            }}
          >
            Use this mount pair
          </button>
        </div>
      )}
      <RigProfileBackup
        key={cameraKey + JSON.stringify(props.cameraModes)}
        selected={selected}
        cameraModes={props.cameraModes}
        cameraKey={cameraKey}
        disabled={disabled}
        onImport={(profile) => {
          setLibrary(readCurrent())
          setId(profile.id)
          onSelect(null)
        }}
      />
    </fieldset>
  )
}
export function RigSetup(props: RigSetupProps) {
  const priorKey = useRef(props.cameraKey)
  const deselect = useEffectEvent(() => props.onSelect(null))
  useEffect(() => {
    if (priorKey.current !== props.cameraKey) {
      priorKey.current = props.cameraKey
      deselect()
    }
  }, [props.cameraKey])
  const [session, setSession] = useState({ key: props.cameraKey, revision: 0 })
  if (session.key !== props.cameraKey) {
    // Paper targets can be prepared before connecting a camera. Once a rig exists,
    // changing or disconnecting it invalidates every capture made on that rig.
    setSession({
      key: props.cameraKey,
      revision: session.revision + Number(!!session.key),
    })
  }
  return <RigLibrary key={session.revision} {...props} />
}
