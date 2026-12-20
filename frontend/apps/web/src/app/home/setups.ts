const scene = "/trial/scene-camera-eye-tracking"

export const setups = [
  {
    slug: "webcam",
    label: "Webcam",
    name: "Webcam tracking",
    title: "Where do readers pause?",
    description:
      "Follow a reader’s path across a page using a laptop webcam or a phone’s front camera. Five targets connect eye movement to the display. If the fit is weak, four more targets fill in the edges.",
    caption: "A webcam estimates a point on the display.",
    article: "Why we turned down a steadier cursor",
    route: "/trial/remote-eye-tracking",
    action: "Try with webcam",
  },
  {
    slug: "glasses",
    label: "Glasses",
    name: "Wearable scene tracking",
    title: "The scene through the wearer’s eyes.",
    description:
      "Two salvaged webcams look inward through polarizing sheets. Tiny infrared LEDs travel with the frame. A third camera looks out, so you can see where the wearer’s gaze falls in the scene.",
    caption: "The gaze point follows the wearer’s camera view.",
    article: "Three cameras, one cable and a wire Y",
    route: scene,
    action: "Open Scene",
  },
  {
    slug: "display",
    label: "Glasses + PC",
    name: "Wearable screen coordinates",
    title: "Which part of the screen?",
    description:
      "Turn a glance in the scene video into an X and Y position on your PC. After calibrating in Scene, choose Open marked screen. Corner markers locate the display as you move your head.",
    caption: "Four markers map a glance to screen coordinates.",
    article: "From a tilted monitor to an X and Y",
    route: scene,
    action: "Start in Scene",
  },
  {
    slug: "infrared",
    label: "Infrared",
    name: "Infrared webcam · In development",
    title: "Could the screen itself be the reference?",
    description:
      "We’re comparing 3 W infrared illuminators on a horizontal webcam with one at each corner of a monitor. Could four recognizable reflections let a new user skip the calibration dots? That’s what we’re testing.",
    caption: "Desktop prototype · 3 W illuminators on the webcam.",
    article: "One webcam, four corners and a question about calibration",
    route: null,
    action: null,
  },
] as const
