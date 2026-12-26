import type {
  Light,
  Mount,
} from "../../../apps/web/scripts/rig-assembly/eye-camera"

export type Case = {
  name: string
  width: number
  fps: number
  light: Light
  left?: Mount
  right?: Mount
  sceneX?: number
  roll?: [number, number]
  seed?: number
}

export const combined: Case = {
  name: "Dim, soft, noisy",
  width: 320,
  fps: 5,
  light: { exposure: 0.26, noise: 2, blur: 1.25, gradient: 0.7 },
}
export const grayscale: Case = {
  name: "Grayscale",
  width: 320,
  fps: 15,
  light: { blur: 0.65 },
}
export const cases: Case[] = [
  { ...grayscale, name: "Color", fps: 30, light: { color: true, blur: 0.65 } },
  grayscale,
  {
    ...grayscale,
    name: "Dim",
    fps: 10,
    light: { exposure: 0.25, noise: 2, blur: 1, gradient: 0.65 },
  },
  combined,
  ...[1, 2, 3, 4].map((seed) => ({
    ...combined,
    seed,
    name: "Noise repeat " + seed,
  })),
  { ...combined, name: "Slow + dim", fps: 3 },
  {
    ...grayscale,
    name: "Moderate blur",
    fps: 12,
    light: { blur: 1.4, noise: 1.3 },
  },
  {
    ...grayscale,
    name: "Soft focus",
    fps: 12,
    light: { blur: 1.8, noise: 1.3 },
  },
  {
    ...grayscale,
    name: "Glare",
    fps: 10,
    light: { blur: 1, noise: 1, glare: 0.8 },
  },
  {
    ...grayscale,
    name: "Partial lid",
    fps: 10,
    light: { blur: 1, occlusion: 0.18 },
  },
  ...[256, 240, 160].map((width) => ({
    ...grayscale,
    width,
    fps: 8,
    name: width + " px wide",
  })),
  {
    ...combined,
    name: "Bottom, angled",
    left: "bottom",
    right: "bottom",
    roll: [45, -45],
    sceneX: 0,
  },
  {
    ...combined,
    name: "Nose, rotated",
    left: "nose",
    right: "nose",
    roll: [90, -90],
    sceneX: -33,
  },
  {
    ...combined,
    name: "Mixed mounts",
    left: "outer",
    right: "bottom",
    roll: [0, 90],
    sceneX: 0,
    light: { exposure: 0.37, noise: 1.5, blur: 1 },
  },
  { ...grayscale, name: "1-bit", fps: 10, light: { binary: true, blur: 0.65 } },
  {
    ...combined,
    name: "Dim, 160 px",
    width: 160,
    light: { exposure: 0.22, noise: 3, blur: 1.3, gradient: 0.7 },
  },
  {
    ...grayscale,
    name: "Severe defocus",
    fps: 12,
    light: { blur: 3, noise: 1.3 },
  },
  { ...grayscale, name: "2 FPS", fps: 2 },
  {
    ...combined,
    name: "Clipped 1-bit",
    light: { binary: true, exposure: 0.12, noise: 1.5, blur: 1.2 },
  },
  { ...grayscale, name: "Read noise only", light: { exposure: 0, noise: 5 } },
  { ...grayscale, name: "Darkness", light: { black: true } },
]
