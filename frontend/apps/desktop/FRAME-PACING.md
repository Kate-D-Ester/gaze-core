# Diagnosing webcam frame rate

Open **Tracking FPS** above the preview. **Video input** counts presented video frames when the platform exposes a counter. **Tracking FPS** counts completed analyses, including frames that lost the eyes. Neither value measures the bubble animation or network delivery rate.

## Why the earlier Preview showed 4 FPS

The reported trace showed 30 FPS video input, 76 ms total processing latency and 177 ms between frames. A serial cycle of roughly 253 ms allows about four analyses per second. The largest delay was outside inference. A 76 ms processing time alone would still limit a serial pipeline to about 13 FPS if it stayed constant.

Preview used the displayed-frame count from getVideoPlaybackQuality to decide when new pixels arrived. A WebKit counter that updates in batches can look unchanged across several exposures. Updating the counter every 250 ms in a replay reproduced the low rate. The trace by itself cannot establish exactly how the physical camera behaved.

## What changed

- In 0.1.8, desktop began using requestVideoFrameCallback for visible video. During inference it retains only the newest presentation metadata. As soon as the worker finishes, it can sample the latest available image. There is no accumulating queue of frames.
- When presentation callbacks go quiet for 150 ms, the desktop clock can check for a fresh frame. This matters when the window is hidden. The clock also keeps running where frame callbacks are unavailable.
- A separate macOS worker change reads the small WebGL prediction result synchronously to avoid timer delays while polling for completion.
- In 0.1.9, the browser webcam path also takes a pending frame when the worker becomes available. Both views show completed analyses per elapsed second over a rolling window, with a short warm-up and one decimal place. Whole-number rounding could previously hide small changes. There is no artificial variation or fixed tracking target.

The main implementation is in [session.ts](../web/src/features/remote-eye-tracking/session.ts). See [scheduling tests](../../tests/remote-eye-tracking/session.test.ts) and [the native clock](clock.ts).

## Verification and limits

An Apple silicon Mac replay used the real vision models on a 1080p image with simulated 30 Hz frame notifications and batched playback counters. Two visible intervals measured 21.5 and 21.9 FPS. Two hidden intervals measured 23.6 and 22.4 FPS. This isolates scheduling with a repeatable input. It cannot verify live USB camera throughput, pose changes or other hardware.

For a live comparison, use the same camera, lighting, resolution and power mode. Run one client at a time. Wait for model warm-up, then compare video input, time between frames, capture, face detection, appearance and total latency. A long wait suggests checking frame delivery first. A long processing time points to the model or capture stages. Browser and desktop graphics runtimes can differ even with the same settings.

## Background delivery in 0.1.10

The original scheduling test measured the worker in isolation. Adding calibration, the live prediction socket and an SDK subscriber exposed another delay when the main window was hidden. In a Mac replay, the SDK received only 21 valid samples over 8.2 seconds after closing the window.

WebKit delayed requests to Tauri's custom IPC protocol in this state. The desktop content security policy now excludes the `ipc:` scheme from `connect-src`. Tauri 2.13.1 automatically falls back to its native postMessage transport on WebKit. A console warning about switching transport can appear at startup. Windows retains its loopback IPC origins. Recheck this behavior after upgrading Tauri or changing the policy.

To verify delivery, keep one SDK reader connected, close the Preview window and count valid messages over a fixed wall-clock interval. Repeat with the floating bubble on. The visible FPS label can stop repainting while the window is hidden.

The local Mac test ran real 1080p model inference with simulated frame notifications and replayed recorded measurements through the prediction service. A TypeScript reader received 185 valid samples in 8.22 seconds with the overlay off and 329 in 15.01 seconds with it on. These are short replay results. Network latency, camera delivery and model performance will affect live throughput. A sample already in flight at close can arrive during the measured interval.
