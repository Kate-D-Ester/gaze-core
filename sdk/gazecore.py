"""Read an explicitly authorized desktop stream. No external dependencies."""
import json
import socket
from collections.abc import Iterator
from uuid import UUID


def stream(code: str) -> Iterator[dict]:
    """Yield global physical desktop pixels and normalized display coordinates."""
    port, token = code.strip().split(":", 1)
    with socket.create_connection(("127.0.0.1", int(port)), timeout=3) as client:
        client.sendall(f"{UUID(token)}\n".encode("ascii"))
        with client.makefile("rb") as source:
            if json.loads(source.readline(4096) or b"{}") != {"type": "ready", "version": 1}:
                raise PermissionError("Generate a new access code in GazeCore.")
            client.settimeout(None)
            for line in source:
                sample = json.loads(line)
                if sample.get("type") == "gaze" and sample.get("version") == 1:
                    yield sample


if __name__ == "__main__":
    from getpass import getpass

    for reading in stream(getpass("GazeCore access code: ")):
        print(reading["desktopPixels"] if reading["valid"] else "Unavailable")
