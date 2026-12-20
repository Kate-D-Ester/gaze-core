# /// script
# requires-python = ">=3.11"
# dependencies = ["websockets>=14,<17", "httpx>=0.27,<1"]
# ///
"""Read the coordinates shared with one GazeCore API key."""
import json
from collections.abc import Iterator
from urllib.parse import urlsplit

import httpx
from websockets.sync.client import connect


def stream(api_key: str, service: str = "http://localhost:4000") -> Iterator[dict]:
    """Yield live readings until tracking stops or the key is revoked."""
    url = urlsplit(service)
    local = url.scheme == "http" and url.hostname in {"localhost", "127.0.0.1"}
    if not local and url.scheme != "https":
        raise ValueError("Use HTTPS for remote connections.")
    if not url.hostname or url.username is not None or url.password is not None:
        raise ValueError("Provide a GazeCore service URL without credentials.")
    endpoint = f"{url.scheme}://{url.netloc}/api/tracking"
    response = httpx.post(
        endpoint + "/ticket",
        headers={"Authorization": f"Bearer {api_key}"},
        timeout=10,
        follow_redirects=False,
    )
    response.raise_for_status()
    protocol = "ws" if local else "wss"
    with connect(f"{protocol}://{url.netloc}/api/tracking/relay") as socket:
        socket.send(json.dumps({"ticket": response.json()["ticket"]}))
        for message in socket:
            sample = json.loads(message)
            if sample.get("type") == "gaze" and sample.get("version") == 1:
                yield sample


if __name__ == "__main__":
    from getpass import getpass

    for reading in stream(getpass("GazeCore API key: ")):
        print((reading["desktopPixels"] or reading["normalized"]) if reading["valid"] else "Unavailable")
