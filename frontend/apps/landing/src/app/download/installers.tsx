"use client"

import { useEffect, useState } from "react"

const platforms = [
  ["Apple silicon", "macos-arm64", "dmg"],
  ["Intel Mac", "macos-x64", "dmg"],
  ["Windows · x64", "windows-x64", "exe"],
  ["Linux · x64", "linux-x64", "AppImage"],
]

const releases = "https://github.com/Kate-D-Ester/gaze-core-releases/releases"

export function Installers() {
  const [catalog, setCatalog] = useState<{
    version: string | null
    downloads: string[]
  } | null>()
  useEffect(() => {
    const controller = new AbortController()
    async function refresh() {
      try {
        const response = await fetch("/download/latest", {
          signal: controller.signal,
        })
        if (!response.ok) throw Error()
        const data = await response.json()
        if (!Array.isArray(data.downloads)) throw Error()
        setCatalog(data)
      } catch {
        if (!controller.signal.aborted) setCatalog(null)
      }
    }
    void refresh()
    const timer = setInterval(refresh, 5 * 60_000)
    return () => {
      clearInterval(timer)
      controller.abort()
    }
  }, [])
  const version = catalog?.version
  return (
    <section aria-label="Installers" aria-live="polite">
      {platforms.map(([platform, target, extension]) => {
        const href = `${releases}/download/v${version}/GazeCore-${version}-${target}.${extension}`
        return (
          <div key={target}>
            <strong>{platform}</strong>
            {version && catalog?.downloads.includes(href) ? (
              <a className="gc-link" href={href}>
                Download {extension} · v{version}
              </a>
            ) : catalog === null ? (
              <a className="gc-link" href={releases}>
                Check GitHub releases
              </a>
            ) : (
              <span>{catalog ? "In testing" : "Checking releases…"}</span>
            )}
          </div>
        )
      })}
    </section>
  )
}
