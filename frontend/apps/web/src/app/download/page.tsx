import { SiteShell } from "../home/landing"
import "../home/landing.css"
import "../home/studio.css"
import "./download.css"

export const metadata = { title: "Download GazeCore for desktop" }
const platforms = [
  ["Apple silicon", "macos-arm64", "dmg"],
  ["Intel Mac", "macos-x64", "dmg"],
  ["Windows · x64", "windows-x64", "exe"],
  ["Linux · x64", "linux-x64", "AppImage"],
]
export default function DownloadPage() {
  const version = process.env.GAZECORE_RELEASE_VERSION
  const repository = process.env.GAZECORE_RELEASE_REPOSITORY
  const published =
    version &&
    /^\d+\.\d+\.\d+$/.test(version) &&
    repository &&
    /^[\w.-]+\/[\w.-]+$/.test(repository)
  return (
    <SiteShell>
      <main className="gc-wrap gc-download">
        <p className="gc-kicker">GazeCore for desktop</p>
        <h1>
          Take gaze tracking <em>beyond the browser.</em>
        </h1>
        <p>
          Use a webcam to follow your gaze across your display. Show a floating
          bubble or connect a trusted app. Camera video stays on your computer.
        </p>
        <section aria-label="Installers">
          {platforms.map(([platform, target, extension]) => (
            <div key={target}>
              <strong>{platform}</strong>
              {published ? (
                <a
                  className="gc-link"
                  href={`https://github.com/${repository}/releases/download/v${version}/GazeCore-${version}-${target}.${extension}`}
                >
                  Download {extension} · v{version}
                </a>
              ) : (
                <span>In testing</span>
              )}
            </div>
          ))}
        </section>
        <a className="gc-action" href="/trial/remote-eye-tracking">
          Try the browser version
        </a>
      </main>
    </SiteShell>
  )
}
