"use client"

import { useEffect, useState } from "react"

import {
  ArrowDown,
  ArrowUpRight,
  ChevronDown,
  Download,
  ShieldCheck,
} from "lucide-react"
import { Landscape } from "../home/landscape"
import { builds, suggest, type Build } from "./platform"

const releases = "https://github.com/Kate-D-Ester/gaze-core-releases/releases"

export function Installers() {
  const [choice, setChoice] = useState<Build | "">("")
  const [suggestion, setSuggestion] = useState<ReturnType<typeof suggest>>("")
  useEffect(() => {
    const nav = navigator as Navigator & {
      userAgentData?: {
        getHighEntropyValues(
          keys: string[]
        ): Promise<{ architecture?: string; bitness?: string }>
      }
    }
    const detect = (arch?: string, bits?: string) =>
      setSuggestion(suggest(nav.userAgent, nav.maxTouchPoints, arch, bits))
    detect()
    nav.userAgentData
      ?.getHighEntropyValues(["architecture", "bitness"])
      .then((info) => detect(info.architecture, info.bitness))
      .catch(() => {})
  }, [])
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
  const selected = choice || (suggestion === "mac" ? "" : suggestion)
  const build = selected && builds[selected]
  const version = catalog?.version
  const href =
    build &&
    version &&
    `${releases}/download/v${version}/GazeCore-${version}-${build[1]}`
  const mac =
    selected === "arm" ||
    selected === "intel" ||
    (!selected && suggestion === "mac")
  const steps = [
    mac
      ? [
          "Install on your Mac",
          "Open the DMG and drag GazeCore into Applications. Launch it from there.",
        ]
      : selected === "windows"
        ? [
            "Install on Windows",
            "Open the downloaded .exe, follow the installer and launch GazeCore from Start.",
          ]
        : selected === "linux"
          ? [
              "Run on Linux",
              "In the AppImage’s file properties, allow execution as a program. Double-click the file to launch GazeCore.",
            ]
          : [
              "Choose your installer",
              "Select the desktop where you’ll use GazeCore. You can download on one device and transfer the file to another.",
            ],
    [
      "Sign in and allow camera access",
      "Sign in to GazeCore, allow camera access when prompted and choose your webcam.",
    ],
    [
      "Calibrate your gaze",
      "Look at each of the five dots, then run the accuracy check. Enable the gaze overlay to see your gaze across the desktop.",
    ],
  ]
  return (
    <>
      <section className="gc-get-hero">
        <div className="gc-get-copy">
          <p className="gc-kicker">Early access{version && ` · v${version}`}</p>
          <h1>
            Download <em>GazeCore</em>
          </h1>
          <p>
            See where you look across your desktop with a floating gaze dot. All
            you need is a webcam and a GazeCore account.
          </p>
          <div className="gc-picker" data-needs-choice={!selected}>
            <label htmlFor="gc-platform">
              {selected && selected === suggestion
                ? "Suggested for this device"
                : "Choose your desktop"}
            </label>
            <div>
              <select
                id="gc-platform"
                value={selected}
                onChange={(e) => setChoice(e.target.value as Build)}
              >
                <option value="" disabled>
                  {mac ? "Choose your Mac chip" : "Select a platform"}
                </option>
                {Object.entries(builds).map(([key, [name]]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </select>
              <ChevronDown aria-hidden="true" size={18} />
            </div>
            {mac && (
              <p>
                Check Apple menu → About This Mac. An M-series chip means Apple
                silicon.
              </p>
            )}
          </div>
          <div className="gc-file" aria-live="polite">
            {catalog === undefined ? (
              <span>Checking releases…</span>
            ) : catalog === null ||
              (href && !catalog.downloads.includes(href)) ? (
              <a className="gc-action" href={releases}>
                Check GitHub releases <ArrowUpRight size={18} />
              </a>
            ) : !version ? (
              <span>Installers are in testing.</span>
            ) : href && build ? (
              <a
                className="gc-action"
                href={href}
                onClick={() => {
                  document.getElementById("installation")?.scrollIntoView()
                }}
              >
                Download{" "}
                {build[1].endsWith("AppImage")
                  ? "AppImage"
                  : build[1].endsWith("exe")
                    ? "EXE"
                    : "DMG"}{" "}
                <Download size={18} />
              </a>
            ) : null}
            <a className="gc-link" href="#installation">
              Setup guide <ArrowDown size={16} />
            </a>
            <a className="gc-link" href="/trial/remote-eye-tracking">
              Try in browser <ArrowUpRight size={16} />
            </a>
          </div>
        </div>
        <div className="gc-window" aria-hidden="true">
          <div>
            <i />
            <i />
            <i />
            <span>GazeCore</span>
          </div>
          <Landscape />
          <svg className="gc-path" viewBox="0 0 800 480" fill="none">
            <path
              d="M105 320Q150 200 270 266T480 193Q510 140 574 162"
              stroke="#fff8dd"
              strokeOpacity=".7"
              strokeWidth="2"
              strokeDasharray="5 9"
            />
            <circle
              cx="574"
              cy="162"
              r="41"
              fill="#fff3"
              stroke="#fff"
              strokeWidth="3"
            />
            <circle cx="574" cy="162" r="8" fill="#fff" />
          </svg>
        </div>
      </section>
      <section
        className="gc-guide"
        id="installation"
        aria-labelledby="gc-guide-heading"
      >
        <h2 id="gc-guide-heading">
          Getting <em>started</em>
        </h2>
        <ol>
          {steps.map(([title, body], i) => (
            <li key={title}>
              <span>0{i + 1}</span>
              <h3>{title}</h3>
              <p>{body}</p>
            </li>
          ))}
        </ol>
        <div className="gc-safety">
          <ShieldCheck aria-hidden="true" size={22} />
          <p>
            <strong>Before you install.</strong> This early release is not
            notarized by Apple or signed with a Windows publisher certificate.
            If your device blocks it, leave your security settings on and{" "}
            <a href="/trial/remote-eye-tracking">use the browser version</a>.
            Download only from our{" "}
            <a href={releases}>official GitHub releases</a>.
          </p>
        </div>
      </section>
    </>
  )
}
