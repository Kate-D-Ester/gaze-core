import { useState } from "react"
import { HomeScreen } from "./src/app/HomeScreen"
import { MjpegStreamScreen } from "./src/app/MjpegStreamScreen"
import { SceneApp } from "./src/app/SceneApp"

export default function App() {
  const [screen, setScreen] = useState<"home" | "eye-tracking" | "mjpeg">("home")

  if (screen === "eye-tracking") {
    return <SceneApp onBack={() => setScreen("home")} />
  }
  if (screen === "mjpeg") {
    return <MjpegStreamScreen onBack={() => setScreen("home")} />
  }
  return (
    <HomeScreen
      onOpenEyeTracking={() => setScreen("eye-tracking")}
      onOpenMjpeg={() => setScreen("mjpeg")}
    />
  )
}
