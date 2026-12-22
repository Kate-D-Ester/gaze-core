"use client"

import {
  type PropsWithChildren,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import {
  ArrowUp,
  ArrowUpRight,
  Aperture,
  Download,
  Menu,
  Moon,
  Plus,
  Sun,
  X,
} from "lucide-react"
import { StorageNotice } from "./storage-notice"
import { Landscape } from "./landscape"
import { Studio, Illustration } from "./studio"
import { setups } from "./setups"

const questions = [
  [
    "Do I need special equipment?",
    "Not for Remote. A laptop webcam or a phone’s front camera is enough to try it. Screen needs a close view of the pupil. Scene adds an outward-facing camera to show the world from the wearer’s perspective.",
  ],
  [
    "Does my camera turn on here?",
    "No. This page uses illustrations and sample data. The trackers process camera frames in your browser. Only allow access when you’re ready, and get permission from anyone you record.",
  ],
  [
    "Will I need to calibrate every time?",
    "You can reuse a compatible saved profile in the same browser. Check it again if your camera, display, or glasses have moved. A saved profile is not a new accuracy check.",
  ],
  [
    "How accurate is eye tracking?",
    "Accuracy depends on the camera, lighting, movement and fit. Check fresh targets across the whole view, not just the center. With glasses, test different distances too. A heatmap estimates gaze, not what a person understood or felt.",
  ],
  [
    "What can I take away from a session?",
    "Export gaze coordinates as CSV or session details as JSON. Recording and heatmap options vary by tracker and browser. Export before closing a temporary session; switching tabs may leave gaps.",
  ],
]

const navigation = [
  ["Overview", "overview"],
  ["Trackers", "trackers"],
  ["Results", "results"],
  ["Journal", "journal"],
  ["FAQ", "faq"],
]
const themeKey = "gazecore.theme"

function readTheme() {
  try {
    return localStorage.getItem(themeKey) === "light" ? "light" : "dark"
  } catch {
    return "dark"
  }
}

function watchTheme(notify: () => void) {
  window.addEventListener("storage", notify)
  window.addEventListener("gazecore-theme-change", notify)
  return () => {
    window.removeEventListener("storage", notify)
    window.removeEventListener("gazecore-theme-change", notify)
  }
}

function Brand() {
  return (
    <a className="gc-brand" href="/#overview">
      <Aperture size={30} strokeWidth={1.6} />
      GazeCore
    </a>
  )
}

function TrackerGuide() {
  return (
    <section id="trackers" className="gc-block">
      <p className="gc-kicker">Choose a setup</p>
      <h2>
        What do you want <em>to see?</em>
      </h2>
      {setups.map((setup) => (
        <article key={setup.slug} className="gc-feature">
          <div>
            <p className="gc-kicker">{setup.name}</p>
            <h3>{setup.title}</h3>
            <p>{setup.description}</p>
            <div className="gc-actions">
              {setup.route && (
                <a href={setup.route} className="gc-action">
                  {setup.action}
                  <ArrowUpRight size={16} />
                </a>
              )}
              <a className="gc-link" href={"/blog/" + setup.slug}>
                {setup.route ? "How it works" : "Read the research note"}
                <ArrowUpRight size={16} />
              </a>
            </div>
          </div>
          <Illustration setup={setup} />
        </article>
      ))}
      <p className="gc-alternative">
        Already have a close-up eye camera?{" "}
        <a className="gc-link" href="/trial/screen-eye-tracking">
          Calibrate directly to a monitor <ArrowUpRight size={16} />
        </a>
      </p>
    </section>
  )
}

function Journal() {
  return (
    <section id="journal" className="gc-block gc-faq gc-journal">
      <div>
        <p className="gc-kicker">Engineering journal</p>
        <h2>
          Behind <em>the gaze.</em>
        </h2>
      </div>
      <div>
        {setups.map((setup) => (
          <a key={setup.slug} href={"/blog/" + setup.slug}>
            <span>
              <small>{setup.name}</small>
              {setup.article}
            </span>
            <ArrowUpRight size={24} />
          </a>
        ))}
      </div>
    </section>
  )
}

const samples = [
  [0, 255, 147],
  [220, 295, 121],
  [380, 498, 172],
  [740, 530, 165],
  [960, 519, 202],
  [1210, 489, 318],
  [1410, 340, 380],
  [1740, 328, 402],
  [1940, 335, 385],
]
const csv = [
  "elapsed_ms,x_px,y_px",
  ...samples.map((row) => row.join(",")),
].join("\n")
const views = [
  [
    "Gaze path",
    "Follow the order of a glance.",
    "The example starts with the birds, crosses to the sun and ends on the cat. The line connects successive sample positions.",
  ],
  [
    "Heatmap",
    "Notice where the gaze rests.",
    "Warm areas show clusters of longer looks. In a moving scene these locations belong to the camera image, not to objects in the world.",
  ],
  [
    "Coordinates",
    "Take a closer look.",
    "Each row pairs elapsed time with a position in the 800 × 480 illustration. Download these sample points to explore them yourself.",
  ],
]

function SessionExample() {
  const [view, setView] = useState(0)
  return (
    <section id="results" className="gc-block">
      <p className="gc-kicker">Session review</p>
      <h2>
        One look, <em>three views.</em>
      </h2>
      <div className="gc-results">
        <div className="gc-sample">
          <div className="gc-sample-top">
            <span>Illustrative session</span>
            <span>00:01.94</span>
          </div>
          {view === 2 ? (
            <table>
              <thead>
                <tr>
                  <th>Time (ms)</th>
                  <th>X (px)</th>
                  <th>Y (px)</th>
                </tr>
              </thead>
              <tbody>
                {samples.map((row) => (
                  <tr key={row[0]}>
                    {row.map((value, index) => (
                      <td key={index}>{value}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="gc-frame">
              <Landscape />
              <svg viewBox="0 0 800 480" aria-hidden="true" key={view}>
                {view === 0 ? (
                  <>
                    <polyline
                      points={samples
                        .map(([, left, top]) => `${left},${top}`)
                        .join(" ")}
                      pathLength="1"
                      fill="none"
                      stroke="#fff4d8"
                      strokeWidth="3"
                    />
                    {samples.map(([time, left, top]) => (
                      <circle
                        key={time}
                        cx={left}
                        cy={top}
                        r="8"
                        fill="#fff2d0"
                        stroke="#592d23"
                        strokeWidth="2"
                        style={{ animationDelay: `${time}ms` }}
                      />
                    ))}
                  </>
                ) : (
                  <>
                    <defs>
                      <radialGradient id="gc-heat">
                        <stop stopColor="#fffbc1" />
                        <stop offset=".18" stopColor="#ffd432" />
                        <stop
                          offset=".43"
                          stopColor="#fa4f1d"
                          stopOpacity=".84"
                        />
                        <stop offset="1" stopColor="#ea2220" stopOpacity="0" />
                      </radialGradient>
                    </defs>
                    {samples.map(([time, left, top], index) => (
                      <circle
                        key={time}
                        cx={left}
                        cy={top}
                        r={((samples[index + 1]?.[0] ?? time) - time) * 0.34}
                        fill="url(#gc-heat)"
                      />
                    ))}
                  </>
                )}
              </svg>
            </div>
          )}
        </div>
        <div>
          <div
            className="gc-tabs"
            role="group"
            aria-label="Sample session view"
          >
            {views.map(([name], index) => (
              <button
                type="button"
                key={name}
                aria-pressed={view === index}
                onClick={() => setView(index)}
              >
                {name}
              </button>
            ))}
          </div>
          <div aria-live="polite" className="gc-reveal" key={view}>
            <h3>{views[view][1]}</h3>
            <p>{views[view][2]}</p>
          </div>
          <a
            download="gazecore-example.csv"
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`}
            className="gc-link"
          >
            <Download size={17} /> Sample CSV
          </a>
        </div>
      </div>
    </section>
  )
}

function readSection() {
  if (window.location.pathname === "/download") return "download"
  if (window.location.pathname.startsWith("/blog/")) {
    return "journal"
  }
  const header = document.querySelector(".gc-header")
  const readingLine = Math.max(
    header?.clientHeight ?? 0,
    window.innerHeight * 0.25
  )
  const active = navigation.findLast(([, id]) => {
    const section = document.getElementById(id)
    return section && section.getBoundingClientRect().top <= readingLine
  })
  return active?.[1] ?? "overview"
}

function watchSection(notify: () => void) {
  window.addEventListener("scroll", notify, { passive: true })
  window.addEventListener("resize", notify)
  return () => {
    window.removeEventListener("scroll", notify)
    window.removeEventListener("resize", notify)
  }
}

function useNavigation() {
  const [open, setOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!open) {
      return
    }
    const mobile = window.matchMedia("(max-width: 940px)")
    function close() {
      setOpen(false)
    }
    function dismissOutside({ target }: Event) {
      if (
        target instanceof Node &&
        !menu.current?.contains(target) &&
        !menuButton.current?.contains(target)
      ) {
        close()
      }
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        close()
        menuButton.current?.focus()
      }
    }
    mobile.addEventListener("change", close)
    document.addEventListener("pointerdown", dismissOutside, true)
    document.addEventListener("focusin", dismissOutside)
    document.addEventListener("keydown", dismissOnEscape)
    return () => {
      mobile.removeEventListener("change", close)
      document.removeEventListener("pointerdown", dismissOutside, true)
      document.removeEventListener("focusin", dismissOutside)
      document.removeEventListener("keydown", dismissOnEscape)
    }
  }, [open])
  return { open, setOpen, menuButton, menu }
}

export function SiteShell({ children }: PropsWithChildren) {
  const saved = useSyncExternalStore(watchTheme, readTheme, () => "dark")
  const [override, setOverride] = useState<string>()
  const { open, setOpen, menuButton, menu } = useNavigation()
  const current = useSyncExternalStore(
    watchSection,
    readSection,
    () => "overview"
  )
  const dark = (override ?? saved) === "dark"
  function switchTheme() {
    const next = dark ? "light" : "dark"
    try {
      localStorage.setItem(themeKey, next)
      window.dispatchEvent(new Event("gazecore-theme-change"))
    } catch {
      setOverride(next)
    }
  }
  return (
    <div className="gc-home" data-theme={dark ? "dark" : "light"} id="overview">
      <header className="gc-header">
        <div className="gc-wrap gc-bar">
          <Brand />
          <div className="gc-tools">
            <button
              type="button"
              onClick={switchTheme}
              aria-label={dark ? "Switch to Latte" : "Switch to Espresso"}
            >
              {dark ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            <a
              className="gc-get"
              href="/download"
              aria-current={current === "download" ? "page" : undefined}
            >
              <Download size={16} /> Download
            </a>
            <a className="gc-dashboard" href="/dashboard?__gc_upgrade=1">
              Dashboard <ArrowUpRight size={15} />
            </a>
            <button
              ref={menuButton}
              type="button"
              className="gc-menu"
              aria-label="Navigation"
              aria-expanded={open}
              aria-controls="gc-navigation"
              onClick={() => setOpen(!open)}
            >
              {open ? <X /> : <Menu />}
            </button>
          </div>
          <nav
            ref={menu}
            aria-label="Main navigation"
            id="gc-navigation"
            data-open={open}
          >
            {navigation.map(([label, id]) => (
              <a
                href={`/#${id}`}
                key={id}
                aria-current={current === id ? "location" : undefined}
                onClick={() => setOpen(false)}
              >
                {label}
              </a>
            ))}
            <a className="gc-mobile-dashboard" href="/dashboard?__gc_upgrade=1">
              Dashboard
            </a>
          </nav>
        </div>
      </header>
      {children}
      <footer className="gc-wrap">
        <Brand />
        <StorageNotice />
        <a href="#overview" className="gc-link">
          Back to top <ArrowUp size={16} />
        </a>
      </footer>
    </div>
  )
}

export function Landing() {
  return (
    <SiteShell>
      {" "}
      <main className="gc-wrap">
        <section className="gc-hero">
          <div className="gc-copy">
            <p className="gc-kicker">Webcam & glasses eye tracking</p>
            <h1>
              Track gaze
              <br />
              <em>in context.</em>
            </h1>
            <p>
              See where someone looks on a page, across a room, or back at their
              PC. Start with a webcam or connect your eye-tracking glasses.
            </p>
            <div className="gc-actions">
              <a href="/download" className="gc-action">
                Download app <Download size={18} />
              </a>
              <a href={setups[0].route} className="gc-link">
                Try in browser <ArrowUpRight size={16} />
              </a>
            </div>
          </div>
          <Studio />
        </section>
        <section className="gc-primer" aria-label="How eye tracking works">
          <div>
            <span>01</span>
            <h3>Capture</h3>
            <p>
              A camera follows changes in your pupil or iris as your eyes move.
            </p>
          </div>
          <div>
            <span>02</span>
            <h3>Calibrate</h3>
            <p>
              Look at known targets to connect eye movement to a place in the
              view.
            </p>
          </div>
          <div>
            <span>03</span>
            <h3>Track</h3>
            <p>
              See a live gaze point, then review where it moved and where it
              paused.
            </p>
          </div>
        </section>
        <TrackerGuide />
        <SessionExample />
        <Journal />
        <section id="faq" className="gc-block gc-faq">
          <div>
            <p className="gc-kicker">Before you start</p>
            <h2>
              A few <em>answers.</em>
            </h2>
          </div>
          <div>
            {questions.map(([question, answer]) => (
              <details key={question}>
                <summary>
                  {question}
                  <Plus size={19} />
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>
        <section className="gc-ending">
          <Aperture size={42} strokeWidth={1.2} />
          <h2>
            See for <em>yourself.</em>
          </h2>
          <a className="gc-action" href={setups[0].route}>
            Try in browser <ArrowUpRight size={18} />
          </a>
          <p>On-device processing · Sign in to get started</p>
        </section>
      </main>
    </SiteShell>
  )
}
