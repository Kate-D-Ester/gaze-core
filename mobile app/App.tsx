import { useState } from "react"
import { Alert, StyleSheet, View } from "react-native"
import { HomeScreen } from "./src/app/HomeScreen"
import { MjpegStreamScreen } from "./src/app/MjpegStreamScreen"
import { SceneApp } from "./src/app/SceneApp"
import { cameraRuntime, cameraRuntimeAvailable } from "./modules/camera-runtime/src"
import type { CaptureJobState } from "./src/cameras/types"

type Workspace = "home" | "eye-tracking" | "mjpeg"

export default function App() {
  const [screen, setScreen] = useState<Workspace>("home")
  const [eyeOpened, setEyeOpened] = useState(false)
  const [mjpegOpened, setMjpegOpened] = useState(false)

  async function openWorkspace(target: Exclude<Workspace, "home">) {
    if (!cameraRuntimeAvailable) {
      showWorkspace(target)
      return
    }
    try {
      const job = await cameraRuntime.getCaptureJob()
      const conflict = target === "eye-tracking" ? job.mode === "mjpeg" : job.mode === "eye-tracking"
      if (!conflict) {
        showWorkspace(target)
        return
      }
      const jobLabel = job.mode === "mjpeg"
        ? "MJPEG streaming"
        : job.mode === "eye-tracking" && job.recording ? "eye recording" : "eye tracking"
      const action = target === "eye-tracking" ? "eye tracking" : "MJPEG streaming"
      Alert.alert(
        `Stop ${jobLabel}?`,
        `Stop ${jobLabel} before switching to ${action}.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Stop and switch",
            style: "destructive",
            onPress: () => { void stopAndSwitch(job, target) },
          },
        ],
      )
    } catch (error) {
      Alert.alert("Camera status unavailable", error instanceof Error ? error.message : "Could not check the active camera job.")
    }
  }

  function showWorkspace(target: Exclude<Workspace, "home">) {
    if (target === "eye-tracking") setEyeOpened(true)
    else setMjpegOpened(true)
    setScreen(target)
  }

  async function stopAndSwitch(job: CaptureJobState, target: Exclude<Workspace, "home">) {
    try {
      if (job.mode === "mjpeg") {
        await cameraRuntime.stopMjpegBatch()
      } else if (job.mode === "eye-tracking") {
        await cameraRuntime.close("user")
        await waitForCaptureIdle()
      }
      showWorkspace(target)
    } catch (error) {
      Alert.alert("Could not switch camera modes", error instanceof Error ? error.message : "The active camera job could not be stopped.")
    }
  }

  async function waitForCaptureIdle() {
    let latest = await cameraRuntime.getCaptureJob()
    for (let attempt = 0; latest.mode !== "idle" && attempt < 30; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      latest = await cameraRuntime.getCaptureJob()
    }
    if (latest.mode !== "idle") throw new Error("The camera is still stopping. Try switching again in a moment.")
  }

  async function leaveEyeWorkspace() {
    if (!cameraRuntimeAvailable) {
      setScreen("home")
      return
    }
    try {
      const job = await cameraRuntime.getCaptureJob()
      if (job.mode === "eye-tracking" && !job.recording) {
        await cameraRuntime.close("user")
        await waitForCaptureIdle()
      }
      setScreen("home")
    } catch (error) {
      Alert.alert("Could not stop eye tracking", error instanceof Error ? error.message : "The camera could not be released.")
    }
  }

  return (
    <View style={styles.root}>
      {eyeOpened ? (
        <View
          pointerEvents={screen === "eye-tracking" ? "auto" : "none"}
          style={[styles.workspace, screen === "eye-tracking" ? styles.visible : styles.retained]}
        >
          <SceneApp onBack={() => void leaveEyeWorkspace()} />
        </View>
      ) : null}
      {mjpegOpened ? (
        <View
          pointerEvents={screen === "mjpeg" ? "auto" : "none"}
          style={[styles.workspace, screen === "mjpeg" ? styles.visible : styles.retained]}
        >
          <MjpegStreamScreen onBack={() => setScreen("home")} />
        </View>
      ) : null}
      {screen === "home" ? (
        <View style={styles.home}>
          <HomeScreen
            onOpenEyeTracking={() => void openWorkspace("eye-tracking")}
            onOpenMjpeg={() => void openWorkspace("mjpeg")}
          />
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0B0D0B" },
  workspace: { ...StyleSheet.absoluteFill },
  visible: { opacity: 1, zIndex: 1 },
  retained: { opacity: 1, zIndex: 0 },
  home: { ...StyleSheet.absoluteFill, zIndex: 2 },
})
