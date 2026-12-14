import SwiftUI
import Capacitor
import CallKit

/// Tells the page when a real phone call (or another calling app) is connected, so the
/// private call mutes both ways without hanging up.
final class PhoneCallWatcher: NSObject, CXCallObserverDelegate {
    static let shared = PhoneCallWatcher()
    private let observer = CXCallObserver()
    private var active = false

    func start() {
        observer.setDelegate(self, queue: .main)
    }

    func callObserver(_ callObserver: CXCallObserver, callChanged call: CXCall) {
        let now = callObserver.calls.contains { $0.hasConnected && !$0.hasEnded }
        if now == active { return }
        active = now
        CapacitorView.current?.webView?.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('lp-phonecall',{detail:\(now)}))",
            completionHandler: nil
        )
    }
}

/// Like banking apps: while the screen is recorded or mirrored (Control Center recording,
/// AirPlay, cable) the page closes the private room and keeps it closed until it stops.
final class ScreenCaptureWatcher {
    static let shared = ScreenCaptureWatcher()
    private var token: NSObjectProtocol?

    func start() {
        token = NotificationCenter.default.addObserver(
            forName: UIScreen.capturedDidChangeNotification, object: nil, queue: .main
        ) { _ in ScreenCaptureWatcher.inject() }
    }

    static func inject() {
        let captured = UIScreen.main.isCaptured
        CapacitorView.current?.webView?.evaluateJavaScript(
            "window.lpCaptured=\(captured);window.dispatchEvent(new CustomEvent('lp-capture',{detail:\(captured)}))",
            completionHandler: nil
        )
    }
}

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @Environment(\.scenePhase) private var scenePhase

    init() {
        PhoneCallWatcher.shared.start()
        ScreenCaptureWatcher.shared.start()
    }

    var body: some Scene {
        WindowGroup {
            ZStack {
                CapacitorView()
                    .ignoresSafeArea()
                    .onOpenURL { url in
                        SceneDelegateProxy.shared.handle(openURL: url)
                    }
                    .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                        SceneDelegateProxy.shared.handle(userActivity: activity)
                    }
                // Cover the screen whenever the app is not in front, so the app switcher
                // preview never shows the private chat.
                if scenePhase != .active {
                    Color(red: 0.07, green: 0.07, blue: 0.08).ignoresSafeArea()
                }
            }
            .onChange(of: scenePhase) { phase in
                if phase == .active {
                    PushBridge.inject()
                    ScreenCaptureWatcher.inject()
                }
                if phase == .background {
                    // The page switches back to the AI screen.
                    CapacitorView.current?.webView?.evaluateJavaScript(
                        "window.dispatchEvent(new Event('lp-background'))",
                        completionHandler: nil
                    )
                }
            }
        }
    }
}
