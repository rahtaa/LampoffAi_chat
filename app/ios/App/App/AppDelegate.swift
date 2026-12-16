import UIKit
import Capacitor
import UserNotifications

/// Apple push token for the page: the page registers it on our own server, which then sends
/// plain "Lampoff AI" tips (never message text) while the app is closed.
enum PushBridge {
    static var token: String?

    static func inject() {
        guard token != nil else { return }
        // The token often arrives before the page has finished loading, and a page load wipes
        // window.lpPushToken. Hand it over again a few times so the page always gets it.
        for delay in [0.0, 1.5, 4.0, 10.0] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { send() }
        }
    }

    private static func send() {
        guard let t = token else { return }
        CapacitorView.current?.webView?.evaluateJavaScript(
            "if(window.lpPushToken!=='\(t)'){window.lpPushToken='\(t)';window.dispatchEvent(new Event('lp-pushtoken'))}",
            completionHandler: nil
        )
    }
}

class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in
            DispatchQueue.main.async { application.registerForRemoteNotifications() }
        }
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
