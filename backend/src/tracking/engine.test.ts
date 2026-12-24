import { test, expect } from "bun:test";
import { TrackingEngine } from "./engine";
import { trackingRoutes } from "./routes";
import {
  createAdaptiveCalibration,
  finishAdaptiveCapture,
} from "./algorithm/adaptive-calibration";
import { WebcamPrediction } from "./algorithm/calibration";
import {
  measurement,
  training,
} from "../../../frontend/apps/web/src/features/remote-eye-tracking/preview";
import type { CalibrationSample } from "../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

const initial = createAdaptiveCalibration("webcam", false, false, true);
const viewport = { width: 1200, height: 800 };
const samples: CalibrationSample[] = initial.setupTargets.flatMap(
  (target, targetId) =>
    Array.from({ length: 18 }, (_, frame) => ({
      target,
      targetId,
      observation: {
        timestamp: targetId * 10000 + frame * 100,
        width: 640,
        height: 480,
        quality: 0.9,
        reason: null,
        feature: [(target[0] - 0.5) * 2, (target[1] - 0.5) * 2, 0],
        basePoint: [(target[0] - 0.03) / 1.1, (target[1] + 0.02) / 0.9],
        baseModelVersion: "blazegaze-v1",
        pose: {
          kind: "face",
          yaw: 0,
          pitch: 0,
          roll: 0,
          x: 0.5,
          y: 0.5,
          scale: 0.2,
        },
        eyes: [],
        faceBox: null,
        method: "fixture",
        processingMs: 1,
        appearanceEmbedding: [2, 3, 4],
      },
    })),
);
const fit = { type: "fit", samples: training(samples), viewport };
const local = finishAdaptiveCapture(initial, samples, viewport).result!.model;
const frame = {
  type: "frame",
  sequence: 1,
  epoch: 0,
  observation: measurement(samples[0]!.observation),
};
test("five-point wire and saved-model parity with the production predictor", () => {
  const engine = new TrackingEngine();
  expect(engine.handle(fit)).toEqual({ type: "ready", model: local });
  const reference = new WebcamPrediction(local);
  const restored = new TrackingEngine();
  restored.handle({ type: "restore", model: local });
  for (const [index, { observation }] of samples.entries()) {
    const obs = {
      ...observation,
      timestamp: index * 32,
      basePoint: [
        Math.sin(index) * 0.45 + 0.5,
        Math.cos(index) * 0.48 + 0.5,
      ] as [number, number],
    };
    const message = {
      ...frame,
      sequence: index,
      observation: measurement(obs),
    };
    const expected = reference.predict(obs);
    expect(expected).not.toBeNull();
    for (const runtime of [engine, restored])
      expect(runtime.handle(message).point).toEqual(expected);
  }
  expect(() => engine.handle(frame)).toThrow();
  expect(
    engine.handle({
      ...frame,
      sequence: 99,
      observation: { ...frame.observation, unavailable: true },
    }).point,
  ).toBeNull();
});
test("pixels and embeddings cannot enter the tracking protocol", () => {
  expect(JSON.stringify(fit)).not.toContain("appearanceEmbedding");
  const engine = new TrackingEngine();
  engine.handle(fit);
  for (const field of ["image", "pixels", "appearanceEmbedding", "rawVideo"]) {
    expect(() =>
      engine.handle({
        ...frame,
        observation: { ...frame.observation, [field]: [] },
      }),
    ).toThrow();
  }
});
test("real loopback WebSocket, one-use ticket, fit and live prediction", async () => {
  const app = trackingRoutes(async (headers) =>
    headers.get("authorization") === "Bearer fixture"
      ? { check: async () => true, account: { id: "account-a", label: "Ada" } }
      : null,
  ).listen({ hostname: "127.0.0.1", port: 0 });
  const url = "127.0.0.1:" + app.server!.port + "/api/tracking/";
  try {
    const accountUrl = "http://" + url + "account";
    expect((await fetch(accountUrl)).status).toBe(401);
    const identity = await fetch(accountUrl, {
      headers: { Authorization: "Bearer fixture" },
    });
    expect(identity.headers.get("cache-control")).toBe("no-store");
    expect(await identity.json()).toEqual({
      account: { id: "account-a", label: "Ada" },
    });
    const issue = (origin: string) =>
      fetch("http://" + url + "ticket", {
        method: "POST",
        headers: { Origin: origin, Authorization: "Bearer fixture" },
      });
    expect((await issue("https://untrusted.example")).status).toBe(403);
    const { ticket } = await (await issue("http://localhost:4001")).json();
    const run = () =>
      new Promise<number>((resolve, reject) => {
        const socket = new WebSocket("ws://" + url + "stream");
        const timer = setTimeout(() => {
          socket.close();
          reject(Error("timeout"));
        }, 3000);
        socket.onopen = () => socket.send(JSON.stringify({ ticket }));
        socket.onmessage = ({ data }) => {
          const response = JSON.parse(data);
          if (response.type === "authorized") socket.send(JSON.stringify(fit));
          if (response.type === "ready") socket.send(JSON.stringify(frame));
          if (response.type === "point") {
            if (
              JSON.stringify(response.point) !==
              JSON.stringify(
                new WebcamPrediction(local).predict(samples[0]!.observation),
              )
            )
              reject(Error("prediction mismatch"));
            socket.close(1000);
          }
        };
        socket.onclose = (e) => {
          clearTimeout(timer);
          resolve(e.code);
        };
      });
    expect(await run()).toBe(1000);
    expect(await run()).toBe(4401);
  } finally {
    await app.stop(true);
  }
});

test("mobile calibration supports five targets and restores the same predictions", () => {
  const engine = new TrackingEngine();
  const response = engine.handle({ ...fit, mode: "mobile" });
  expect(response.model?.mode).toBe("mobile");
  const restored = new TrackingEngine();
  restored.handle({ type: "restore", model: response.model });
  expect(restored.handle(frame)).toEqual(engine.handle(frame));
  expect(() => engine.handle({ ...fit, mode: "scene" })).toThrow();
});

for (const channel of ["stream", "relay"]) {
  test(channel + " closes an active socket after revocation", async () => {
    let valid = true;
    const app = trackingRoutes(
      async () => ({
        check: async () => valid,
        account: { id: "account-b", label: "B" },
      }),
      25,
      async () => [{ id: "fixture", name: "Test" }],
    ).listen({
      hostname: "127.0.0.1",
      port: 0,
    });
    try {
      const host = "127.0.0.1:" + app.server!.port + "/api/tracking/";
      const response = await fetch(
        "http://" +
          host +
          "ticket" +
          (channel === "relay" ? "?publishTo=fixture" : ""),
        {
          method: "POST",
        },
      );
      const { ticket } = await response.json();
      const result = await new Promise<number>((resolve, reject) => {
        const socket = new WebSocket("ws://" + host + channel);
        const timeout = setTimeout(() => {
          socket.close();
          reject(Error("revocation timeout"));
        }, 2000);
        socket.onopen = () => socket.send(JSON.stringify({ ticket }));
        socket.onmessage = () => {
          valid = false;
        };
        socket.onclose = (event) => {
          clearTimeout(timeout);
          resolve(event.code);
        };
      });
      expect(valid).toBe(false);
      expect(result).toBe(4401);
    } finally {
      await app.stop(true);
    }
  });
}

test("sharing authorization limits keys to the verified account and the current key", async () => {
  const app = trackingRoutes(
    async (headers) => ({
      account: { id: "alice", label: "A" },
      check: async () => true,
      keyId: headers.get("authorization") === "key" ? "a" : undefined,
    }),
    1000,
    async (access, id) =>
      ["a", "b"].filter((k) => !id || k === id).map((id) => ({ id, name: id })),
  ).listen({ hostname: "127.0.0.1", port: 0 });
  try {
    const url =
      "http://127.0.0.1:" +
      app.server!.port +
      "/api/tracking/ticket?publishTo=";
    for (const [credential, key, expected] of [
      ["session", "foreign", 403],
      ["key", "b", 403],
      ["key", "a", 200],
      ["session", "b", 200],
    ] as const) {
      const response = await fetch(url + key, {
        method: "POST",
        headers: { authorization: credential },
      });
      expect(response.status).toBe(expected);
    }
  } finally {
    await app.stop(true);
  }
});

test("new clients calibrate on a ticketed socket and receive server-adjusted coordinates", async () => {
  const { configurePreview, trackingTicket } =
    await import("../../../frontend/apps/web/src/features/remote-eye-tracking/preview");
  const { serverCalibration } =
    await import("../../../frontend/apps/web/src/features/remote-eye-tracking/server-calibration");
  const app = trackingRoutes(async (headers) =>
    headers.get("authorization") === "Bearer fixture"
      ? { account: { id: "account-a", label: "A" }, check: async () => true }
      : null,
  ).listen({ hostname: "127.0.0.1", port: 0 });
  const endpoint = "http://127.0.0.1:" + app.server!.port;
  try {
    configurePreview({
      desktop: false,
      endpoint,
      ticket: () => trackingTicket(endpoint, "fixture"),
    });
    for (const mode of ["webcam", "mobile"] as const) {
      const result = await serverCalibration.fit(
        {
          state: createAdaptiveCalibration(mode, false, true, true),
          samples,
          viewport,
          attempts: samples,
        },
        new AbortController().signal,
      );
      expect(result.result?.samples[2]).toBe(samples[2]);
      expect(result.result?.model.mode).toBe(mode);
      const engine = new TrackingEngine();
      engine.handle({ type: "restore", model: result.result!.model });
      const answer = engine.handle({
        ...frame,
        display: { offset: [0.02, 0.03], alignment: null },
      });
      if (!("calibrated" in answer)) throw Error("No server coordinate");
      expect(answer.calibrated![0]).toBeCloseTo(answer.point![0] + 0.02);
      expect(answer.calibrated![1]).toBeCloseTo(answer.point![1] + 0.03);
    }
    const signal = new AbortController().signal;
    const movement = await serverCalibration.movement(
      "x",
      samples,
      viewport,
      (o) => o.basePoint,
      signal,
    );
    expect(movement.axis).toBe("x");
    expect(movement.candidate).toBeNull();
    expect(
      await serverCalibration.movement(
        local.poseBounds,
        samples,
        viewport,
        (o) => o.basePoint,
        signal,
      ),
    ).toBeNull();
    configurePreview(undefined);
    await expect(
      serverCalibration.fit(
        { state: initial, samples, viewport, attempts: samples },
        new AbortController().signal,
      ),
    ).rejects.toThrow("Sign in");
  } finally {
    configurePreview(undefined);
    await app.stop(true);
  }
});

test("IR sweep batches accept numeric geometry only and stay bounded", () => {
  const engine = new TrackingEngine();
  const item = {
    ...fit.samples[0]!,
    observation: {
      ...frame.observation,
      binocularGeometry: {
        version: "ir-rigid-head-v2",
        headConfidence: 1,
        frame: {
          rotation: [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ],
          translation: [0, 0, -600],
          intrinsics: { fx: 800, fy: 800, cx: 320, cy: 240 },
        },
        pupils: [{ center: [320, 240], confidence: 1 }, null],
      },
    },
  };
  expect(engine.handle({ type: "sweep", attempts: [item] }).type).toBe(
    "received",
  );
  expect(() =>
    engine.handle({ type: "sweep", attempts: [{ ...item, video: "pixels" }] }),
  ).toThrow();
  expect(() =>
    engine.handle({ type: "sweep", attempts: Array(201).fill(item) }),
  ).toThrow();
});
