import type { CameraSource } from "../types"

export class StreamUrlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "StreamUrlError"
  }
}

export function createStreamSource(input: string): CameraSource {
  const value = input.trim()
  let url: URL

  try {
    url = new URL(value)
  } catch {
    throw new StreamUrlError("Enter a complete HTTP or HTTPS stream URL.")
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new StreamUrlError("Use an HTTP or HTTPS MJPEG / video stream URL.")
  }

  if (url.username || url.password) {
    throw new StreamUrlError("Enter a URL without embedded login credentials.")
  }

  if (!url.hostname) {
    throw new StreamUrlError("The stream URL must include a host name or IP address.")
  }

  url.hash = ""
  const normalizedUrl = url.toString()
  const location = url.port ? `${url.hostname}:${url.port}` : url.hostname

  return {
    id: `stream:${normalizedUrl}`,
    kind: "stream",
    label: `Stream · ${location}`,
    url: normalizedUrl,
  }
}
