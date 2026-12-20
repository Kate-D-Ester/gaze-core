export async function googleSignIn(
  endpoint: string,
  client: string,
  signal: AbortSignal,
  open: (code: string) => Promise<void>
) {
  const post = (route: string, body: object) =>
    fetch(endpoint + "/api/auth/device/" + route, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      body: JSON.stringify({ client_id: "gazecore-" + client, ...body }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    })
  const start = await post("code", {})
  if (!start.ok)
    throw Error("Google sign-in unavailable. Check your connection.")
  const grant = await start.json()
  if (!/^[A-Z0-9]{8}$/.test(grant.user_code) || !grant.device_code)
    throw Error("Invalid sign-in request.")
  const deadline = Date.now() + Math.min(300, grant.expires_in) * 1000
  let delay = Math.max(grant.interval, 3) * 1000
  signal.throwIfAborted()
  await open(grant.user_code)
  while (Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, delay + 100))
    signal.throwIfAborted()
    const result = await post("token", {
      device_code: grant.device_code,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    })
    if (result.ok) {
      const token = result.headers.get("set-auth-token")
      if (!token) throw Error("Session was not signed.")
      return token
    }
    const { error } = await result.json()
    if (error === "authorization_pending") continue
    if (error === "slow_down") {
      delay += 5000
      continue
    }
    if (error === "access_denied") throw Error("Sign-in declined.")
    break
  }
  throw Error("Sign-in expired. Please try again.")
}
