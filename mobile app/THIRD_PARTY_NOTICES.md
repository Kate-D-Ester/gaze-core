# Third-party notices

## Droid UVC

Android USB UVC camera streaming uses `io.github.mikimn:droiduvc:0.2.1`.
The library is distributed under Apache License 2.0. Its published AAR bundles
`libusb`, which is licensed under LGPL-2.1-or-later and statically linked into
the native library. The app distribution must include the applicable notices
and be reviewed for the source/relinking requirements of the bundled library.

- Droid UVC source and license: <https://github.com/mikimn/droiduvc>
- Droid UVC license: <https://www.apache.org/licenses/LICENSE-2.0>
- libusb license: <https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html>

The package also bundles `libuvc` (BSD-3-Clause) and `libjpeg-turbo` (IJG,
BSD-3-Clause, and zlib). Review the upstream notices before distributing a
binary.

## MediaPipe Tasks Vision

Android fingertip landmarks use `com.google.mediapipe:tasks-vision:0.10.32`,
distributed under Apache License 2.0. The pinned hand-landmarker model asset and
its source/checksum are documented in `assets/models/README.md`.

- MediaPipe license: <https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE>
- Apache License 2.0: <https://www.apache.org/licenses/LICENSE-2.0>
