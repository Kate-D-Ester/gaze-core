import UIKit
import WebKit

@main
final class GazeCore: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = Tracker()
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
    func applicationDidEnterBackground(_ application: UIApplication) {
        (window?.rootViewController as? Tracker)?.pause()
    }
}

final class Tracker: UIViewController, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    private static func origin(_ key: String, port: Int) -> String {
        Bundle.main.object(forInfoDictionaryKey: key) as? String ?? "http://localhost:\(port)"
    }
    private let page = URL(string: origin("GazeCoreMobileOrigin", port: 4081) + "/")!
    private let site = origin("GazeCoreSiteOrigin", port: 4078)
    private let browser = WKWebView(frame: .zero, configuration: {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        return config
    }())

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        browser.navigationDelegate = self
        browser.uiDelegate = self
        browser.configuration.userContentController.add(self, name: "gazeCore")
        view.addSubview(browser)
        browser.translatesAutoresizingMaskIntoConstraints = false
        let guide = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            browser.topAnchor.constraint(equalTo: guide.topAnchor),
            browser.bottomAnchor.constraint(equalTo: guide.bottomAnchor),
            browser.leadingAnchor.constraint(equalTo: guide.leadingAnchor),
            browser.trailingAnchor.constraint(equalTo: guide.trailingAnchor)
        ])
        browser.load(URLRequest(url: page))
    }
    func pause() {
        browser.setCameraCaptureState(.none)
        browser.evaluateJavaScript("window.dispatchEvent(new Event('gaze-stop'))")
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url == page && action.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let valid = frame.isMainFrame && webView.url == page && type == .camera && UIApplication.shared.applicationState == .active
        decisionHandler(valid ? .prompt : .deny)
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, browser.url == page, let body = message.body as? String,
              let value = try? JSONDecoder().decode([String:String].self, from: Data(body.utf8)),
              value["type"] == "google", let code = value["code"],
              code.range(of:"^[A-Z0-9]{8}$", options: .regularExpression) != nil,
              let url = URL(string: site + "/device?user_code=" + code) else { return }
        UIApplication.shared.open(url)
    }
}
