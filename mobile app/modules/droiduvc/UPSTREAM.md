# Droid UVC source

This source module is based on [mikimn/droiduvc](https://github.com/mikimn/droiduvc), commit `78727ff66f8337af7f473b16a9625d07c51bef9a`.

The bundled `libuvc` source is pinned to commit `448d78b9aa4f54172c1ca5b5d1b4a6b9b93f7957`, which includes the upstream configurable isochronous packet limit. `build.gradle` sets `LIBUVC_PACKETS_PER_TRANSFER_MAX=8` to keep Android usbfs transfer buffers small enough for devices that reject the default 32-packet transfers.

The bundled third-party source revisions are:

- libjpeg-turbo: `81feffa632bcd928d4cd1c35e5bb6c1eb02ac199`
- libusb: `43107c84e4a5f6b15c296eff8cc3578100f35dce`

See `LICENSE` and each third-party directory's license file for terms.
