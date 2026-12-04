import Foundation

/// App-private append-only gaze and hand session storage.
final class RecordingSessionStore {
  private let root: URL
  private let lock = NSLock()
  private let maximumBatchBytes = 512 * 1024
  private let maximumSessionBytes = 128 * 1024 * 1024

  init() {
    let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    root = documents.appendingPathComponent("recordings/sessions", isDirectory: true)
  }

  func begin(sessionId: String, metadataJson: String) throws {
    lock.lock()
    defer { lock.unlock() }
    let directory = try sessionDirectory(sessionId)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    guard let data = metadataJson.data(using: .utf8),
      var metadata = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      throw CameraRuntimeError("Recording session metadata could not be saved.")
    }
    metadata.removeValue(forKey: "records")
    metadata.removeValue(forKey: "handObservations")
    metadata.removeValue(forKey: "eyeObservations")
    metadata.removeValue(forKey: "captureGaps")
    try writeManifest([
      "metadata": metadata,
      "finished": false,
      "gazeCount": 0,
      "handCount": 0,
      "eyeCount": 0,
      "gapCount": 0,
      "bytesWritten": 0,
    ], in: directory)
    try? FileManager.default.removeItem(at: directory.appendingPathComponent("observations.jsonl"))
  }

  func append(sessionId: String, batchJson: String) throws {
    lock.lock()
    defer { lock.unlock() }
    let directory = try sessionDirectory(sessionId)
    var manifest = try readManifest(in: directory)
    guard let batchData = batchJson.data(using: .utf8), batchData.count <= maximumBatchBytes,
      let batch = try JSONSerialization.jsonObject(with: batchData) as? [String: Any] else {
      throw CameraRuntimeError("The recording batch is too large or malformed.")
    }
    let records = batch["records"] as? [[String: Any]] ?? []
    let hands = batch["handObservations"] as? [[String: Any]] ?? []
    let eyes = batch["eyeObservations"] as? [[String: Any]] ?? []
    let gaps = batch["captureGaps"] as? [[String: Any]] ?? []
    let gazeCount = manifest["gazeCount"] as? Int ?? 0
    let handCount = manifest["handCount"] as? Int ?? 0
    let eyeCount = manifest["eyeCount"] as? Int ?? 0
    let gapCount = manifest["gapCount"] as? Int ?? 0
    let bytesWritten = manifest["bytesWritten"] as? Int ?? 0
    guard gazeCount + records.count <= 18_000,
      handCount + hands.count <= 18_000,
      eyeCount + eyes.count <= 36_000,
      gapCount + gaps.count <= 10_000,
      bytesWritten + batchData.count <= maximumSessionBytes else {
      throw CameraRuntimeError("The recording session reached its local data limit.")
    }

    let log = directory.appendingPathComponent("observations.jsonl")
    if !FileManager.default.fileExists(atPath: log.path) {
      FileManager.default.createFile(atPath: log.path, contents: nil)
    }
    let handle = try FileHandle(forWritingTo: log)
    defer { try? handle.close() }
    try handle.seekToEnd()
    try handle.write(contentsOf: batchData)
    try handle.write(contentsOf: Data([0x0A]))
    try handle.synchronize()
    manifest["gazeCount"] = gazeCount + records.count
    manifest["handCount"] = handCount + hands.count
    manifest["eyeCount"] = eyeCount + eyes.count
    manifest["gapCount"] = gapCount + gaps.count
    manifest["bytesWritten"] = bytesWritten + batchData.count
    try writeManifest(manifest, in: directory)
  }

  func load(sessionId: String) throws -> String? {
    lock.lock()
    defer { lock.unlock() }
    let directory = try sessionDirectory(sessionId)
    let manifestUrl = directory.appendingPathComponent("manifest.json")
    guard FileManager.default.fileExists(atPath: manifestUrl.path) else { return nil }
    let manifest = try readManifest(in: directory)
    guard var session = manifest["metadata"] as? [String: Any] else { return nil }
    var records: [[String: Any]] = []
    var hands: [[String: Any]] = []
    var eyes: [[String: Any]] = []
    var gaps: [[String: Any]] = []
    let log = directory.appendingPathComponent("observations.jsonl")
    if let data = try? Data(contentsOf: log), let contents = String(data: data, encoding: .utf8) {
      for line in contents.split(whereSeparator: \.isNewline) {
        guard let lineData = String(line).data(using: .utf8),
          let batch = try? JSONSerialization.jsonObject(with: lineData) as? [String: Any] else { continue }
        records.append(contentsOf: batch["records"] as? [[String: Any]] ?? [])
        hands.append(contentsOf: batch["handObservations"] as? [[String: Any]] ?? [])
        eyes.append(contentsOf: batch["eyeObservations"] as? [[String: Any]] ?? [])
        gaps.append(contentsOf: batch["captureGaps"] as? [[String: Any]] ?? [])
      }
    }
    session["records"] = records
    session["handObservations"] = hands
    session["eyeObservations"] = eyes
    session["captureGaps"] = gaps
    let result = try JSONSerialization.data(withJSONObject: session, options: [.sortedKeys])
    return String(data: result, encoding: .utf8)
  }

  func updateMetadata(sessionId: String, metadataJson: String) throws {
    lock.lock()
    defer { lock.unlock() }
    let directory = try sessionDirectory(sessionId)
    var manifest = try readManifest(in: directory)
    guard manifest["finished"] as? Bool != true else {
      throw CameraRuntimeError("This recording session is already finalized.")
    }
    guard let data = metadataJson.data(using: .utf8),
      let patch = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      throw CameraRuntimeError("Recording session metadata could not be updated.")
    }
    var metadata = manifest["metadata"] as? [String: Any] ?? [:]
    merge(patch, into: &metadata)
    manifest["metadata"] = metadata
    try writeManifest(manifest, in: directory)
  }

  func finish(sessionId: String, finalMetadataJson: String) throws {
    lock.lock()
    defer { lock.unlock() }
    let directory = try sessionDirectory(sessionId)
    var manifest = try readManifest(in: directory)
    guard let data = finalMetadataJson.data(using: .utf8),
      let patch = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      throw CameraRuntimeError("Recording session final metadata could not be saved.")
    }
    var metadata = manifest["metadata"] as? [String: Any] ?? [:]
    merge(patch, into: &metadata)
    manifest["metadata"] = metadata
    manifest["finished"] = true
    try writeManifest(manifest, in: directory)
  }

  private func merge(_ patch: [String: Any], into metadata: inout [String: Any]) {
    for (key, value) in patch where !["records", "handObservations", "eyeObservations", "captureGaps"].contains(key) {
      metadata[key] = value
    }
  }

  private func sessionDirectory(_ sessionId: String) throws -> URL {
    guard sessionId.range(of: "^[A-Za-z0-9._-]{1,80}$", options: .regularExpression) != nil else {
      throw CameraRuntimeError("The recording session id is invalid.")
    }
    return root.appendingPathComponent(sessionId, isDirectory: true)
  }

  private func readManifest(in directory: URL) throws -> [String: Any] {
    let data = try Data(contentsOf: directory.appendingPathComponent("manifest.json"))
    guard let manifest = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      throw CameraRuntimeError("The recording session manifest is invalid.")
    }
    return manifest
  }

  private func writeManifest(_ manifest: [String: Any], in directory: URL) throws {
    let data = try JSONSerialization.data(withJSONObject: manifest, options: [.sortedKeys])
    try data.write(to: directory.appendingPathComponent("manifest.json"), options: .atomic)
  }
}
