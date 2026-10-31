import Foundation
import Network
import Darwin

final class MjpegServer {
  private static let streamPort: UInt16 = 8080

  private final class Client {
    let connection: NWConnection
    var streaming = false
    var sending = false
    var lastFrame = 0

    init(connection: NWConnection) {
      self.connection = connection
    }
  }

  private let queue = DispatchQueue(label: "com.gazecore.mjpeg-server")
  private let onClientCount: (Int) -> Void
  private var listener: NWListener?
  private var clients: [ObjectIdentifier: Client] = [:]
  private var latestFrame: Data?
  private var frameNumber = 0
  private var stopped = false

  init(onClientCount: @escaping (Int) -> Void) {
    self.onClientCount = onClientCount
  }

  func start(completion: @escaping (Result<[String: Any], Error>) -> Void) {
    queue.async { [weak self] in
      guard let self else { return }
      guard self.listener == nil else {
        completion(.failure(CameraRuntimeError("The MJPEG server is already running.")))
        return
      }
      guard let address = Self.localAddress() else {
        completion(.failure(CameraRuntimeError("Connect this device to Wi-Fi before starting a stream.")))
        return
      }
      do {
        guard let streamPort = NWEndpoint.Port(rawValue: Self.streamPort) else {
          throw CameraRuntimeError("The MJPEG server port is invalid.")
        }
        let listener = try NWListener(using: .tcp, on: streamPort)
        self.stopped = false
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
            completion(.success(["url": "http://\(address):\(port)/stream", "port": Int(port)]))
          case .failed(let error):
            completion(.failure(error))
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

  func publish(_ frame: Data) {
    guard !frame.isEmpty else { return }
    queue.async { [weak self] in
      guard let self, !self.stopped else { return }
      self.latestFrame = frame
      self.frameNumber &+= 1
      self.clients.values.forEach(self.sendLatestFrame)
    }
  }

  func stop() {
    queue.async { [weak self] in
      guard let self else { return }
      self.stopped = true
      self.listener?.cancel()
      self.listener = nil
      self.clients.values.forEach { $0.connection.cancel() }
      self.clients.removeAll()
      self.latestFrame = nil
      self.onClientCount(0)
    }
  }

  private func accept(_ connection: NWConnection) {
    guard clients.count < 4 else {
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
      let path = request.components(separatedBy: "\r\n").first?.split(separator: " ").dropFirst().first.map(String.init) ?? "/"
      guard path == "/" || path.split(separator: "?").first == "/stream" else {
        let body = Data("MJPEG stream: /stream\n".utf8)
        let header = Data("HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n".utf8)
        client.connection.send(content: header + body, completion: .contentProcessed { _ in client.connection.cancel() })
        return
      }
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
    guard client.streaming, !client.sending, client.lastFrame != frameNumber,
      let frame = latestFrame else { return }
    let frameId = frameNumber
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
