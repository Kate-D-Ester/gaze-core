import { useState } from "react"
import { Button, Text, TextInput, View, StyleSheet } from "react-native"
import type {
  SceneSetup,
  SceneCardRole,
  SceneClient,
  SceneMode,
  SceneRig,
  EyeSide,
} from "../domain/scene-client"
import { sides, synchronized, type Card } from "../domain/rig-frames"
import { RigHint } from "./RigHint"
import { rigHelp, positions, poses, steps } from "../domain/scene-client"
import { colors } from "../theme/tokens"

type Props = {
  mode: SceneMode
  client: SceneClient
  live: boolean
  capture: (role: SceneCardRole) => Promise<Card>
  saved: (rig: SceneRig) => void
}
type Side = NonNullable<SceneSetup["wire"]["left"]>["cameraSide"]
export function RigSetup({ mode, client, live, capture, saved }: Props) {
  const eyes = sides(mode)
  const roles: SceneCardRole[] = ["scene", ...eyes]
  const [step, setStep] = useState(0)
  const [views, setViews] = useState<SceneSetup["views"]>({ scene: [] })
  const [holds, setHolds] = useState<SceneSetup["holds"]>([])
  const [name, setName] = useState("")
  const [fields, setFields] = useState<Record<string, string>>({})
  const [side, setSide] = useState<Record<EyeSide, Side>>({
    left: "swivel",
    right: "swivel",
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  function field(key: string, label: string) {
    return (
      <View key={key}>
        <Text style={styles.text}>{label}</Text>
        <TextInput
          accessibilityLabel={label}
          keyboardType="numbers-and-punctuation"
          style={styles.input}
          value={fields[key] ?? ""}
          onChangeText={(value) => setFields({ ...fields, [key]: value })}
        />
      </View>
    )
  }
  function read(key: string, optional = false) {
    const value = fields[key]?.trim()
    if (!value && optional) return 0
    if (!value || !Number.isFinite(Number(value)))
      throw Error("Complete the measurements in mm and degrees.")
    return Number(value)
  }
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError("")
    try {
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Capture failed. Try again.")
    } finally {
      setBusy(false)
    }
  }
  async function addHold() {
    const cards = await Promise.all(roles.map(capture))
    synchronized(cards)
    const pairs = await Promise.all(
      roles.map(async (role, index) => {
        const { jpeg, time } = cards[index]!
        return [role, { ...(await client.observe(role, jpeg)), time }] as const
      }),
    )
    setHolds([
      ...holds,
      Object.fromEntries(pairs) as SceneSetup["holds"][number],
    ])
  }
  async function save() {
    const squareMm: SceneSetup["squareMm"] = { scene: read("scene") }
    const wire: SceneSetup["wire"] = {
      scene: {
        hubToHousingMm: read("hub"),
        housingToTMm: read("housing"),
        heightMm: read("height"),
        offsetMm: read("offset", true),
      },
    }
    for (const eye of eyes) {
      squareMm[eye] = read(eye)
      wire[eye] = {
        distanceMm: read(eye + "distance"),
        heightMm: read(eye + "height"),
        angleDeg: read(eye + "angle"),
        cameraSide: side[eye],
        tiltDeg: read(eye + "tilt", true),
      }
      if (side[eye] === "swivel") wire[eye].edgeDeg = read(eye + "edge")
    }
    saved(
      await client.create({
        mode,
        name: name.trim(),
        wire,
        squareMm,
        views,
        holds,
      }),
    )
  }
  const ready = roles.every((role) => (views[role]?.length ?? 0) >= 10)
  function move(to: number) {
    setError("")
    setStep(to)
  }
  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.text}>
        {step + 1} / 3 · {steps[step]}
      </Text>
      {step === 0 && (
        <>
          <RigHint label="One card per camera" text={rigHelp.cards} />
          <RigHint label="Captures upload photos" text={rigHelp.privacy} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {roles.map((role) => {
              const current = views[role] ?? []
              return (
                <View key={role}>
                  <Text style={styles.text}>
                    {positions[current.length] ?? "Ready"}
                  </Text>
                  <Button
                    title={role + " " + current.length + "/10"}
                    disabled={busy || !live || current.length >= 60}
                    onPress={() =>
                      run(async () => {
                        const view = await client.observe(
                          role,
                          (await capture(role)).jpeg,
                        )
                        setViews({ ...views, [role]: [...current, view] })
                      })
                    }
                  />
                </View>
              )
            })}
          </View>
          {roles.map(
            (role) =>
              !!views[role]?.length && (
                <Button
                  key={role}
                  title={"Undo " + role}
                  disabled={busy}
                  onPress={() =>
                    setViews({ ...views, [role]: views[role]?.slice(0, -1) })
                  }
                />
              ),
          )}
        </>
      )}
      {step === 1 && (
        <>
          <RigHint
            label="Move the stand, keep glasses still"
            text={rigHelp.poses}
          />
          <Text style={styles.text}>{poses[holds.length] ?? "Ready"}</Text>
          <Button
            title={"Capture Y hold (" + holds.length + "/4)"}
            disabled={busy || !live || holds.length >= 24}
            onPress={() => run(addHold)}
          />
          {holds.length > 0 && (
            <Button
              title="Undo last Y hold"
              disabled={busy}
              onPress={() => setHolds(holds.slice(0, -1))}
            />
          )}
        </>
      )}
      {step === 2 && (
        <>
          <RigHint label="Printed squares" text={rigHelp.squares} />
          {roles.map((role) => (
            <View key={role}>{field(role, role + " square (mm)")}</View>
          ))}
          <RigHint label="Scene stem" text={rigHelp.stem} />
          {field("hub", "Hub to housing (mm)")}
          {field("housing", "Housing to T (mm)")}
          {field("height", "Scene height (mm)")}
          {field("offset", "Scene offset (mm, default 0)")}
          {eyes.map((eye) => (
            <View key={eye} style={{ gap: 8 }}>
              <RigHint label={eye + " arm"} text={rigHelp.arm} />
              <RigHint label="Camera side" text={rigHelp.swivel} />
              <View style={{ flexDirection: "row" }}>
                {(["left", "right", "swivel"] as const).map((value) => (
                  <Button
                    key={value}
                    title={(side[eye] === value ? "✓ " : "") + value}
                    onPress={() => setSide({ ...side, [eye]: value })}
                  />
                ))}
              </View>
              {field(eye + "distance", eye + " arm length (mm)")}
              {field(eye + "height", eye + " height (mm)")}
              {field(eye + "angle", eye + " arm angle (°)")}
              {field(eye + "tilt", eye + " tilt (°, default 0)")}
              {side[eye] === "swivel" &&
                field(eye + "edge", eye + " edge angle (°)")}
            </View>
          ))}
          <TextInput
            style={styles.input}
            placeholder="Rig name"
            placeholderTextColor={colors.muted}
            value={name}
            onChangeText={setName}
            maxLength={64}
          />
          <Button
            title="Save rig"
            disabled={
              busy ||
              !name.trim() ||
              holds.length < 4 ||
              roles.some((role) => (views[role]?.length ?? 0) < 10)
            }
            onPress={() => run(save)}
          />
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {error}
        </Text>
      )}
      {step < 2 && (
        <Button
          title="Next"
          disabled={busy || !ready || (step === 1 && holds.length < 4)}
          onPress={() => move(step + 1)}
        />
      )}
      {step > 0 && (
        <Button
          title="Previous step"
          disabled={busy}
          onPress={() => move(step - 1)}
        />
      )}
    </View>
  )
}
const styles = StyleSheet.create({
  text: { color: colors.text },
  input: {
    color: colors.text,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 10,
    borderRadius: 8,
  },
})
