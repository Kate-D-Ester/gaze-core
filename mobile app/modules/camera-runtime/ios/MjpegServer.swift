import Foundation
import Network
import Darwin

final class MjpegServer {
  private static let streamPort: UInt16 = 8080
  private static let maximumClients = 12

  private final class FrameChannel {
    var data: Data?
    var sequence = 0
  }

  private final class Client {
    let connection: NWConnection
    var streaming = false
    var sending = false
    var sourceId: String?
    var lastFrame = 0

    init(connection: NWConnection) {
      self.connection = connection
    }
  }

  private let queue = DispatchQueue(label: "com.gazecore.mjpeg-server")
  private let onClientCount: (Int) -> Void
  private var listener: NWListener?
  private var clients: [ObjectIdentifier: Client] = [:]
  private var channels: [String: FrameChannel] = [:]
  private var host: String?
  private var stopped = false
  private var paused = false

  init(onClientCount: @escaping (Int) -> Void) {
    self.onClientCount = onClientCount
  }

  func start(completion: @escaping (Result<[String: Any], Error>) -> Void) {
    start(sourceIds: ["scene"], completion: completion)
  }

  func start(sourceIds: [String], completion: @escaping (Result<[String: Any], Error>) -> Void) {
    queue.async { [weak self] in
      guard let self else { return }
      guard self.listener == nil else {
        completion(.failure(CameraRuntimeError("The MJPEG server is already running.")))
        return
      }
      guard !sourceIds.isEmpty else {
        completion(.failure(CameraRuntimeError("Select at least one camera to stream.")))
        return
      }
      guard let address = Self.localAddress() else {
        completion(.failure(CameraRuntimeError("Connect this device to Wi-Fi before starting a stream.")))
        return
      }
      do {
        guard let port = NWEndpoint.Port(rawValue: Self.streamPort) else {
          throw CameraRuntimeError("The MJPEG server port is invalid.")
        }
        let listener = try NWListener(using: .tcp, on: port)
        self.channels = Dictionary(uniqueKeysWithValues: sourceIds.map { ($0, FrameChannel()) })
        self.host = address
        self.stopped = false
        self.paused = false
        self.listener = listener
        listener.newConnectionHandler = { [weak self] connection in
          self?.accept(connection)
        }
        listener.stateUpdateHandler = { [weak self, weak listener] state in
          guard let self else { return }
          switch state {
          case .ready:
            guard let port = listener?.port?.rawValue else {
              completion(.failure(CameraRuntimeError("The MJPEG listener did not receive a port.")))
              self.stop()
              return
            }
            DispatchQueue.global().async { completion(.success(["host": address, "port": Int(port)])) }
          case .failed(let error):
            DispatchQueue.global().async { completion(.failure(error)) }
            self.stop()
          default:
            break
          }
        }
        listener.start(queue: self.queue)
      } catch {
        completion(.failure(error))
      }
    }
  }

  func url(for sourceId: String) -> String? {
    queue.sync {
      guard channels[sourceId] != nil, let host, let port = listener?.port?.rawValue else { return nil }
      let encoded = sourceId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/%?#"))) ?? sourceId
      return "http://\(host):\(port)/camera/\(encoded)/stream"
    }
  }

  func publish(_ frame: Data) {
    publish(frame, sourceId: "scene")
  }

  func publish(_ frame: Data, sourceId: String) {
    guard !frame.isEmpty else { return }
    queue.async { [weak self] in
      guard let self, !self.stopped, !self.paused, let channel = self.channels[sourceId] else { return }
      channel.data = frame
      channel.sequence &+= 1
      self.clients.values.filter { $0.sourceId == sourceId }.forEach(self.sendLatestFrame)
    }
  }

  func removeSource(_ sourceId: String) {
    queue.async { [weak self] in
      guard let self else { return }
      self.channels.removeValue(forKey: sourceId)
      let affected = self.clients.values.filter { $0.sourceId == sourceId }
      affected.forEach(self.remove)
    }
  }

  func pause() {
    queue.async { [weak self] in
      guard let self else { return }
      self.paused = true
      self.clients.values.forEach { $0.connection.cancel() }
      self.clients.removeAll()
      self.onClientCount(0)
    }
  }

  func resume() {
    queue.async { [weak self] in self?.paused = false }
  }

  func stop(completion: (() -> Void)? = nil) {
    queue.async { [weak self] in
      guard let self else { completion?(); return }
      self.stopped = true
      self.listener?.cancel()
      self.listener = nil
      self.clients.values.forEach { $0.connection.cancel() }
      self.clients.removeAll()
      self.channels.removeAll()
      self.host = nil
      self.paused = false
      self.onClientCount(0)
      completion?()
    }
  }

  private func accept(_ connection: NWConnection) {
    guard !paused, clients.count < Self.maximumClients else {
      connection.cancel()
      return
    }
    let client = Client(connection: connection)
    clients[ObjectIdentifier(client)] = client
    connection.stateUpdateHandler = { [weak self, weak client] state in
      guard let self, let client else { return }
      if case .failed = state { self.remove(client) }
      if case .cancelled = state { self.remove(client) }
    }
    connection.start(queue: queue)
    receiveRequest(client)
  }

  private func receiveRequest(_ client: Client) {
    client.connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self, weak client] data, _, complete, error in
      guard let self, let client else { return }
      if error != nil || complete { self.remove(client); return }
      let request = String(decoding: data ?? Data(), as: UTF8.self)
      guard request.contains("\r\n\r\n") else { self.receiveRequest(client); return }
      let target = request.components(separatedBy: "\r\n").first?.split(separator: " ").dropFirst().first.map(String.init) ?? "/"
      guard let sourceId = self.sourceId(for: target), self.channels[sourceId] != nil else {
        let body = Data("Unknown MJPEG camera route.\n".utf8)
        let header = Data("HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n".utf8)
        client.connection.send(content: header + body, completion: .contentProcessed { _ in client.connection.cancel() })
        return
      }
      client.sourceId = sourceId
      let headers = Data((
        "HTTP/1.1 200 OK\r\n" +
          "Content-Type: multipart/x-mixed-replace; boundary=frame\r\n" +
          "Cache-Control: no-store, no-cache, must-revalidate, max-age=0\r\n" +
          "Pragma: no-cache\r\n" +
          "Connection: close\r\n\r\n"
      ).utf8)
      client.connection.send(content: headers, completion: .contentProcessed { [weak self, weak client] error in
        guard let self, let client else { return }
        guard error == nil else { self.remove(client); return }
        client.streaming = true
        self.onClientCount(self.clients.count)
        self.sendLatestFrame(client)
      })
    }
  }

  private func sendLatestFrame(_ client: Client) {
    guard !paused, client.streaming, !client.sending,
      let sourceId = client.sourceId,
      let channel = channels[sourceId],
      client.lastFrame != channel.sequence,
      let frame = channel.data else { return }
    let frameId = channel.sequence
    var packet = Data("--frame\r\nContent-Type: image/jpeg\r\nContent-Length: \(frame.count)\r\n\r\n".utf8)
    packet.append(frame)
    packet.append(Data("\r\n".utf8))
    client.sending = true
    client.connection.send(content: packet, completion: .contentProcessed { [weak self, weak client] error in
      guard let self, let client else { return }
      if error != nil { self.remove(client); return }
      client.sending = false
      client.lastFrame = frameId
      self.sendLatestFrame(client)
    })
  }

  private func sourceId(for target: String) -> String? {
    let path = target.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? target
    if path == "/" || path == "/stream" { return "scene" }
    guard path.hasPrefix("/camera/"), path.hasSuffix("/stream") else { return nil }
    let encoded = String(path.dropFirst("/camera/".count).dropLast("/stream".count))
    guard !encoded.isEmpty, !encoded.contains("/") else { return nil }
    return encoded.removingPercentEncoding
  }

  private func remove(_ client: Client) {
    let key = ObjectIdentifier(client)
    guard clients.removeValue(forKey: key) != nil else { return }
    client.connection.cancel()
    onClientCount(clients.count)
  }

  private static func localAddress() -> String? {
    var addresses: [String] = []
    var head: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&head) == 0, let first = head else { return nil }
    defer { freeifaddrs(head) }
    var cursor: UnsafeMutablePointer<ifaddrs>? = first
    while let item = cursor {
      let interface = item.pointee
      if let address = interface.ifa_addr, address.pointee.sa_family == UInt8(AF_INET),
        let name = String(validatingUTF8: interface.ifa_name), name != "lo0" {
        var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
        if getnameinfo(address, socklen_t(address.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0,
          let value = String(validatingUTF8: host), value != "127.0.0.1" {
          addresses.append((name == "en0" ? "0" : "1") + value)
        }
      }
      cursor = interface.ifa_next
    }
    return addresses.sorted().first.map { String($0.dropFirst()) }
  }
}
