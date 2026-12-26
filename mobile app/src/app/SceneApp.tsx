import { useEffect, useRef, useState } from "react"
import {
  Alert,
  Button,
  Linking,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import {
  SceneClient,
  googleSignIn,
  type SceneMode,
  type SceneRig,
} from "../domain/scene-client"
import { RigHint } from "./RigHint"
import { RigCamera } from "./RigCamera"
import { colors } from "../theme/tokens"

function origin(value: string | undefined) {
  if (!value)
    throw Error(
      "Set EXPO_PUBLIC_API_URL and EXPO_PUBLIC_SITE_URL in the app build.",
    )
  const url = new URL(value)
  const local =
    __DEV__ &&
    ["localhost", "127.0.0.1", "10.0.2.2"].includes(url.hostname) &&
    url.protocol === "http:"
  if (
    (url.protocol !== "https:" && !local) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw Error("Configure trusted HTTPS origins for the app.")
  return url.origin
}
export function SceneApp({ onBack }: { onBack: () => void }) {
  const [client, setClient] = useState<SceneClient>()
  const [rigs, setRigs] = useState<SceneRig[]>([])
  const [session, setSession] = useState<{ mode: SceneMode; rig?: SceneRig }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [code, setCode] = useState("")
  const attempt = useRef<AbortController | null>(null)
  useEffect(() => () => attempt.current?.abort(), [])
  function clear() {
    attempt.current?.abort()
    setCode("")
    setSession(undefined)
    setRigs([])
    setClient(undefined)
  }
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError("")
    try {
      await action()
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Check your connection and retry.",
      )
    } finally {
      setBusy(false)
      setCode("")
    }
  }
  async function signIn() {
    const endpoint = origin(process.env.EXPO_PUBLIC_API_URL)
    const site = origin(process.env.EXPO_PUBLIC_SITE_URL)
    const controller = new AbortController()
    attempt.current = controller
    const token = await googleSignIn(
      endpoint,
      Platform.OS,
      controller.signal,
      async (value) => {
        setCode(value)
        await Linking.openURL(site + "/device?user_code=" + value)
      },
    )
    if (controller.signal.aborted) return
    const api = new SceneClient(endpoint, token, () => {
      clear()
      setError("Session expired. Sign in again.")
    })
    const list = await api.list()
    if (!controller.signal.aborted) {
      setRigs(list)
      setClient(api)
    }
  }
  if (session && client)
    return (
      <RigCamera
        {...session}
        client={client}
        site={origin(process.env.EXPO_PUBLIC_SITE_URL)}
        onBack={() => {
          setSession(undefined)
          void run(async () => setRigs(await client.list()))
        }}
      />
    )
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
        <Button
          title="Back to home"
          onPress={() => {
            clear()
            onBack()
          }}
        />
        <Text style={{ fontSize: 24, color: colors.text, fontWeight: "700" }}>
          Scene rigs
        </Text>
        {!client ? (
          <View style={{ gap: 12 }}>
            <RigHint
              label="Sign in to use your rigs"
              text="Approve sign-in in your browser and return here. Your session stays in memory until you leave."
            />
            <Button
              disabled={busy}
              title={busy ? "Waiting for approval…" : "Sign in with GazeCore"}
              onPress={() => run(signIn)}
            />
            {!!code && (
              <>
                <Text style={{ color: colors.text }}>
                  Match code {code} in your browser.
                </Text>
                <Button title="Cancel" onPress={clear} />
              </>
            )}
          </View>
        ) : (
          <>
            {rigs.map((rig) => (
              <View
                key={rig.id}
                style={{
                  borderColor: colors.border,
                  borderWidth: 1,
                  padding: 12,
                  gap: 6,
                }}
              >
                <Text style={{ color: colors.text }}>
                  {rig.name} · {rig.mode} {rig.active ? "· Active" : ""}
                </Text>
                <Text style={{ color: colors.muted }}>
                  {rig.ready ? "Calibrated" : "Needs wearer calibration"} ·{" "}
                  {rig.rmsPx.toFixed(2)} px RMS
                </Text>
                <Button
                  disabled={busy}
                  title={rig.active ? "Open" : "Activate and open"}
                  onPress={() =>
                    run(async () => {
                      const current = rig.active
                        ? rig
                        : await client.activate(rig.id)
                      setSession({ mode: current.mode, rig: current })
                    })
                  }
                />
                <Button
                  disabled={busy}
                  color={colors.danger}
                  title="Delete rig"
                  onPress={() =>
                    Alert.alert(
                      "Delete " + rig.name + "?",
                      "This removes the saved rig and wearer calibration.",
                      [
                        { text: "Cancel" },
                        {
                          text: "Delete",
                          style: "destructive",
                          onPress: () =>
                            run(async () => {
                              await client.remove(rig.id)
                              setRigs(await client.list())
                            }),
                        },
                      ],
                    )
                  }
                />
              </View>
            ))}
            <Text style={{ color: colors.text }}>New rig</Text>
            {(["left", "right", "both"] as const).map((mode) => (
              <Button
                key={mode}
                disabled={busy}
                title={mode === "both" ? "Stereo" : mode + " eye"}
                onPress={() => setSession({ mode })}
              />
            ))}
            <Button
              disabled={busy}
              title="Refresh rigs"
              onPress={() => run(async () => setRigs(await client.list()))}
            />
            <Button disabled={busy} title="Forget session" onPress={clear} />
          </>
        )}
        {!!error && <Text style={{ color: colors.danger }}>{error}</Text>}
      </ScrollView>
    </SafeAreaView>
  )
}
