import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @Environment(\.scenePhase) private var scenePhase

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
