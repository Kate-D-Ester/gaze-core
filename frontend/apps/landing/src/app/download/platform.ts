export const builds = {
  arm: ["Mac · Apple silicon", "macos-arm64.dmg"],
  intel: ["Mac · Intel", "macos-x64.dmg"],
  windows: ["Windows · x64", "windows-x64.exe"],
  linux: ["Linux · x64", "linux-x64.AppImage"],
} as const
export type Build = keyof typeof builds

export function suggest(
  ua: string,
  touch: number,
  architecture?: string,
  bits?: string
): Build | "mac" | "" {
  if (
    /Android|iPhone|iPad|iPod|CrOS/i.test(ua) ||
    (/Macintosh/.test(ua) && touch > 1)
  )
    return ""
  if (/Macintosh|Mac OS X/.test(ua)) {
    if (architecture === "arm") return "arm"
    if (architecture === "x86") return "intel"
    return "mac"
  }
  if (architecture === "arm" || bits === "32" || /aarch64|armv|ARM64/i.test(ua))
    return ""
  if (architecture !== "x86" && !/x86_64|Win64|WOW64|x64/i.test(ua)) return ""
  if (/Windows/.test(ua)) return "windows"
  if (/Linux/.test(ua)) return "linux"
  return ""
}

export const releases =
  "https://github.com/Kate-D-Ester/gaze-core-releases/releases"

export function installer(version: string, filename: string) {
  return `${releases}/download/v${version}/GazeCore-${version}-${filename}`
}
