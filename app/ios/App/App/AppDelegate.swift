import UIKit
import Capacitor
import UserNotifications
import ActivityKit

/// Apple push token for the page: the page registers it on our own server, which then sends
/// plain "Lampoff AI" tips (never message text) while the app is closed.
enum PushBridge {
    static var token: String?
    /// Live Activity push-to-start token (iOS 17.2+): lets the server show the lamp glow.
    static var laToken: String?

    static func inject() {
        guard token != nil || laToken != nil else { return }
        // The token often arrives before the page has finished loading, and a page load wipes
        // window.lpPushToken. Hand it over again a few times so the page always gets it.
        for delay in [0.0, 1.5, 4.0, 10.0] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { send() }
        }
    }

    private static func send() {
        let t = token ?? ""
        let la = laToken ?? ""
        CapacitorView.current?.webView?.evaluateJavaScript(
            "if(window.lpPushToken!=='\(t)'||window.lpLaToken!=='\(la)'){window.lpPushToken='\(t)';window.lpLaToken='\(la)';window.dispatchEvent(new Event('lp-pushtoken'))}",
            completionHandler: nil
        )
    }
}

/// Same name and fields as in the LampGlow widget extension.
struct LampAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        var g: Int
    }
}

/// The lamp glow on the Dynamic Island / Lock Screen. The server starts it with a push while
/// the app is closed; the system then wakes the app briefly, and we end it after a few seconds
/// so it is only a short glow, never a lasting badge.
@available(iOS 17.2, *)
enum LampLive {
    static func start() {
        Task {
            for await data in Activity<LampAttributes>.pushToStartTokenUpdates {
                PushBridge.laToken = data.map { String(format: "%02x", $0) }.joined()
                PushBridge.inject()
            }
        }
        Task {
            for await activity in Activity<LampAttributes>.activityUpdates {
                endSoon(activity)
            }
        }
        for activity in Activity<LampAttributes>.activities { endSoon(activity) }
    }

    static func endSoon(_ activity: Activity<LampAttributes>) {
        Task {
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            await activity.end(nil, dismissalPolicy: .immediate)
        }
    }

    /// Opening the app clears any glow that is still showing.
    static func endAll() {
        for activity in Activity<LampAttributes>.activities {
            Task { await activity.end(nil, dismissalPolicy: .immediate) }
        }
    }
}

class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in
            DispatchQueue.main.async { application.registerForRemoteNotifications() }
        }
        if #available(iOS 17.2, *) { LampLive.start() }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        PushBridge.token = deviceToken.map { String(format: "%02x", $0) }.joined()
        PushBridge.inject()
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        // No push (simulator or no capability): the app still works, just without closed-app tips.
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        ApplicationDelegateProxy.shared.application(application, supportedInterfaceOrientationsFor: window)
    }
}
