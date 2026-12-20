/** Subscribe from a trusted app. Keep API keys out of browser bundles. */
export async function subscribe(
  service: string,
  credential: string,
  onPoint: (reading: {
    valid: boolean;
    normalized: [number, number] | null;
    desktopPixels: [number, number] | null;
    timestampMs: number;
    sequence: number;
    quality: number;
  }) => void,
  onClose: (code: number) => void,
) {
  const url = new URL("/api/tracking/ticket", service);
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost"].includes(url.hostname)
    )
  )
    throw Error("Use HTTPS for remote connections.");
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: "Bearer " + credential },
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error("GazeCore authorization failed");
  const { ticket } = await response.json();
  url.pathname = "/api/tracking/relay";
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url);
  socket.onopen = () => socket.send(JSON.stringify({ ticket }));
  socket.onmessage = ({ data }) => {
    const reading = JSON.parse(data);
    if (reading.type === "gaze" && reading.version === 1) onPoint(reading);
  };
  socket.onclose = (event) => onClose(event.code);
  return () => socket.close();
}
