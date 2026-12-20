import { Landing } from "./home/landing"
import "./home/landing.css"
import "./home/studio.css"

export const metadata = {
  title: "GazeCore — Eye tracking in your browser",
  description:
    "Track gaze with a webcam, a close-up eye camera or wearable glasses. Explore live gaze, heatmaps and session exports.",
}

export default function HomePage() {
  return <Landing />
}
