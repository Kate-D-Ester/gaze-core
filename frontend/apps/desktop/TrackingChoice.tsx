export function TrackingChoice({
  account,
  onWebcam,
  onScene,
  onSignOut,
}: {
  account: string
  onWebcam: () => void
  onScene?: () => void
  onSignOut: () => void
}) {
  return (
    <main className="onboard">
      <section>
        <small>{account}</small>
        <h1>Choose tracking</h1>
        <button onClick={onWebcam}>Webcam tracking</button>
        <p>Use one webcam to track gaze on your screen.</p>
        {onScene ? (
          <>
            <button onClick={onScene}>Scene tracking</button>
            <p>Set up eye and scene cameras with the 3D assembly guide.</p>
          </>
        ) : (
          <p>
            Scene tracking requires an account session. Sign out and use Google
            or email instead of an API key.
          </p>
        )}
        <button className="secondary" onClick={onSignOut}>
          Sign out
        </button>
      </section>
    </main>
  )
}
