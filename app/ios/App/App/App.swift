import SwiftUI
import Capacitor
import CallKit
import AudioToolbox
import AVFoundation
import CoreLocation
import CoreMotion
import LocalAuthentication
import CryptoKit
import WebKit
import UserNotifications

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

/// Live location while the app is in the background: the page hands over only the share's
/// own key (never the chat key); updates go straight to our own server, sealed with it.
/// iOS shows the blue location pill while this runs. Stops when the share ends.
final class LiveLocation: NSObject, CLLocationManagerDelegate, WKScriptMessageHandler {
    static let shared = LiveLocation()
    private let manager = CLLocationManager()
    private var share: [String: Any]?
    private var last: CLLocation?
    private var lastSentAt: TimeInterval = 0
    private var installed = false
    private var timer: Timer?
    private static let safe: CharacterSet = {
        var set = CharacterSet.alphanumerics
        set.insert(charactersIn: "-_.~")
        return set
    }()

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = 15
        manager.pausesLocationUpdatesAutomatically = false
        if let saved = UserDefaults.standard.dictionary(forKey: "lp_loc_share") { start(saved) }
    }

    /// Lets the page call window.webkit.messageHandlers.lpLoc.postMessage(json).
    func install(retries: Int = 10) {
        guard !installed else { return }
        guard let web = CapacitorView.current?.webView else {
            if retries > 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.install(retries: retries - 1) }
            }
            return
        }
        installed = true
        web.configuration.userContentController.add(self, name: "lpLoc")
    }

    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let text = message.body as? String, let data = text.data(using: .utf8),
              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
        if obj["op"] as? String == "start" { start(obj) } else { stop() }
    }

    private func start(_ obj: [String: Any]) {
        let until = (obj["until"] as? NSNumber)?.doubleValue ?? 0
        guard until / 1000 > Date().timeIntervalSince1970 else { stop(); return }
        share = obj
        UserDefaults.standard.set(obj, forKey: "lp_loc_share")
        manager.requestWhenInUseAuthorization()
        manager.allowsBackgroundLocationUpdates = true
        manager.showsBackgroundLocationIndicator = true
        manager.startUpdatingLocation()
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: until / 1000 - Date().timeIntervalSince1970, repeats: false) { [weak self] _ in
            self?.stop()
        }
    }

    private func stop() {
        share = nil
        timer?.invalidate()
        timer = nil
        UserDefaults.standard.removeObject(forKey: "lp_loc_share")
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
    }

    func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let loc = locations.last, let share = share else { return }
        let now = Date().timeIntervalSince1970
        let until = ((share["until"] as? NSNumber)?.doubleValue ?? 0) / 1000
        if now >= until { stop(); return }
        let moved = last.map { loc.distance(from: $0) } ?? .greatestFiniteMagnitude
        last = loc
        // While the app is open the page sends the updates itself.
        if UIApplication.shared.applicationState == .active { return }
        let elapsed = now - lastSentAt
        if !((moved >= 20 && elapsed >= 8) || elapsed >= 55) { return }
        lastSentAt = now
        send(loc, share: share)
    }

    private func send(_ loc: CLLocation, share: [String: Any]) {
        guard let keyB64 = share["key"] as? String, let keyData = Data(base64Encoded: keyB64), keyData.count == 32,
              let shareId = share["id"] as? String, let relay = share["relay"] as? String,
              let topic = (share["topic"] as? String)?.addingPercentEncoding(withAllowedCharacters: LiveLocation.safe),
              let url = URL(string: "\(relay)/t/\(topic)"), relay.hasPrefix("https://") || relay.hasPrefix("http://") else { return }
        let ms = Int64(Date().timeIntervalSince1970 * 1000)
        let fix: [String: Any] = ["lat": loc.coordinate.latitude, "lng": loc.coordinate.longitude, "acc": Int(loc.horizontalAccuracy.rounded()), "t": ms]
        guard let fixData = try? JSONSerialization.data(withJSONObject: fix), let fixText = String(data: fixData, encoding: .utf8) else { return }
        let id = UUID().uuidString.lowercased()
        let payload: [String: Any] = [
            "v": 1, "id": id, "t": "loc", "s": share["s"] as? String ?? "", "n": share["n"] as? String ?? "",
            "b": fixText, "ts": ms, "targetId": shareId,
        ]
        guard let plain = try? JSONSerialization.data(withJSONObject: payload),
              let sealed = try? AES.GCM.seal(plain, using: SymmetricKey(data: keyData)) else { return }
        let env: [String: Any] = [
            "v": 1, "id": id, "lk": shareId,
            "iv": Data(sealed.nonce).base64EncodedString(),
            "ct": (sealed.ciphertext + sealed.tag).base64EncodedString(),
        ]
        guard let body = try? JSONSerialization.data(withJSONObject: env) else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("text/plain;charset=utf-8", forHTTPHeaderField: "Content-Type")
        req.httpBody = body
        URLSession.shared.dataTask(with: req) { [weak self] _, resp, err in
            if err != nil || (resp as? HTTPURLResponse)?.statusCode ?? 500 >= 300 { self?.lastSentAt = 0 }
        }.resume()
    }

    func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
        if (error as? CLError)?.code == .denied { stop() }
    }
}

/// Entry lock: Face ID / Touch ID (or the phone's own code) for the private room.
/// The page calls window.webkit.messageHandlers.lpBio.postMessage({op, id}) and gets the
/// answer as an 'lp-bio' event. Nothing about the result is stored here.
final class BioAuth: NSObject, WKScriptMessageHandler {
    static let shared = BioAuth()
    private var installed = false

    func install(retries: Int = 10) {
        guard !installed else { return }
        guard let web = CapacitorView.current?.webView else {
            if retries > 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.install(retries: retries - 1) }
            }
            return
        }
        installed = true
        web.configuration.userContentController.add(self, name: "lpBio")
    }

    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let obj = message.body as? [String: Any],
              let op = obj["op"] as? String,
              let id = obj["id"] as? String else { return }
        let ctx = LAContext()
        let canAny = ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
        if op == "check" {
            var kind = canAny ? "code" : "none"
            if ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) {
                switch ctx.biometryType {
                case .faceID: kind = "face"
                case .touchID: kind = "touch"
                default: kind = "bio"
                }
            }
            reply(id, kind)
            return
        }
        guard canAny else { reply(id, "unavailable"); return }
        ctx.localizedFallbackTitle = "Telefon şifresi"
        ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Devam etmek için doğrula") { ok, error in
            var r = ok ? "ok" : "fail"
            if !ok, let code = (error as? LAError)?.code,
               code == .userCancel || code == .appCancel || code == .systemCancel {
                r = "cancel"
            }
            DispatchQueue.main.async { self.reply(id, r) }
        }
    }

    private func reply(_ id: String, _ r: String) {
        let safeId = String(id.filter { $0.isLetter || $0.isNumber }.prefix(32))
        CapacitorView.current?.webView?.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('lp-bio',{detail:{id:'\(safeId)',r:'\(r)'}}))",
            completionHandler: nil
        )
    }
}

/// Home screen icon: the page asks for "default", "calc", "notes" or "weather".
/// (iOS keeps the app name; it shows its own short notice when the icon changes.)
/// Call audio output for the page: earpiece (ahize), loudspeaker, Bluetooth, headphones.
/// WebKit runs the call's audio session; we only steer where it goes.
final class AudioRouteBridge: NSObject, WKScriptMessageHandler {
    static let shared = AudioRouteBridge()
    private var installed = false

    func install(retries: Int = 10) {
        guard !installed else { return }
        guard let web = CapacitorView.current?.webView else {
            if retries > 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.install(retries: retries - 1) }
            }
            return
        }
        installed = true
        web.configuration.userContentController.add(self, name: "lpAudio")
    }

    private func routes() -> [[String: Any]] {
        let s = AVAudioSession.sharedInstance()
        let outs = s.currentRoute.outputs.map { $0.portType }
        let speakerOn = outs.contains(.builtInSpeaker)
        var list: [[String: Any]] = []
        var external = false
        for input in s.availableInputs ?? [] {
            switch input.portType {
            case .bluetoothHFP, .bluetoothLE:
                external = true
                let on = outs.contains(.bluetoothHFP) || outs.contains(.bluetoothLE) || outs.contains(.bluetoothA2DP)
                list.append(["id": "bt:" + input.uid, "kind": "bluetooth", "label": input.portName, "active": on])
            case .headsetMic:
                external = true
                list.append(["id": "wired", "kind": "wired", "label": input.portName, "active": outs.contains(.headphones)])
            default:
                break
            }
        }
        list.insert(["id": "earpiece", "kind": "earpiece", "label": "", "active": outs.contains(.builtInReceiver) || (!speakerOn && !external && outs.isEmpty)], at: 0)
        list.insert(["id": "speaker", "kind": "speaker", "label": "", "active": speakerOn], at: 1)
        return list
    }

    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let obj = message.body as? [String: Any], let op = obj["op"] as? String else { return }
        let s = AVAudioSession.sharedInstance()
        if op == "set", let id = obj["id"] as? String {
            do {
                if s.category != .playAndRecord || !s.categoryOptions.contains(.allowBluetooth) {
                    try s.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .allowBluetoothA2DP])
                }
                if id == "speaker" {
                    try s.overrideOutputAudioPort(.speaker)
                } else {
                    try s.overrideOutputAudioPort(.none)
                    let inputs = s.availableInputs ?? []
                    if id.hasPrefix("bt:") {
                        let uid = String(id.dropFirst(3))
                        try s.setPreferredInput(inputs.first { $0.uid == uid })
                    } else if id == "wired" {
                        try s.setPreferredInput(inputs.first { $0.portType == .headsetMic })
                    } else {
                        try s.setPreferredInput(inputs.first { $0.portType == .builtInMic })
                    }
                }
            } catch {
                // keep the current route
            }
        }
        guard let data = try? JSONSerialization.data(withJSONObject: routes()),
              let json = String(data: data, encoding: .utf8) else { return }
        let escaped = json.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "'", with: "\\'")
        CapacitorView.current?.webView?.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('lp-audio-routes',{detail:'\(escaped)'}))",
            completionHandler: nil
        )
    }
}

/// The page asks for one plain "Lampoff AI" tip (a call while the AI screen is shown). iPhone
/// shows our own notifications in front only if we say so, hence the delegate.
final class NotifyBridge: NSObject, WKScriptMessageHandler, UNUserNotificationCenterDelegate {
    static let shared = NotifyBridge()
    private var installed = false

    func install(retries: Int = 10) {
        guard !installed else { return }
        guard let web = CapacitorView.current?.webView else {
            if retries > 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.install(retries: retries - 1) }
            }
            return
        }
        installed = true
        web.configuration.userContentController.add(self, name: "lpNotify")
        if UNUserNotificationCenter.current().delegate == nil {
            UNUserNotificationCenter.current().delegate = self
        }
    }

    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        let content = UNMutableNotificationContent()
        content.title = "Lampoff AI"
        content.body = (message.body as? String) ?? "Yanıtın hazır ✓"
        content.sound = .default
        content.threadIdentifier = "lampoff"
        let req = UNNotificationRequest(identifier: "lampoff-local", content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        // Only our own in-app tip; server tips while the app is open stay hidden as before.
        completionHandler(notification.request.identifier == "lampoff-local" ? [.banner, .sound] : [])
    }
}

/// navigator.vibrate for the page (iPhone has none): short patterns tap, long ones buzz.
final class HapticBridge: NSObject, WKScriptMessageHandler {
    static let shared = HapticBridge()
    private var installed = false

    func install(retries: Int = 10) {
        guard !installed else { return }
        guard let web = CapacitorView.current?.webView else {
            if retries > 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.install(retries: retries - 1) }
            }
            return
        }
        installed = true
        web.configuration.userContentController.add(self, name: "lpHaptic")
    }

    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        let ms = (message.body as? NSNumber)?.intValue ?? 20
        if ms >= 70 {
            AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
        } else {
            let gen = UIImpactFeedbackGenerator(style: ms >= 30 ? .medium : .light)
            gen.impactOccurred()
        }
    }
}

final class IconSwitcher: NSObject, WKScriptMessageHandler {
    static let shared = IconSwitcher()
    private var installed = false
    private let names = ["calc": "AppIcon-Calc", "notes": "AppIcon-Notes", "weather": "AppIcon-Weather"]

    func install(retries: Int = 10) {
        guard !installed else { return }
        guard let web = CapacitorView.current?.webView else {
            if retries > 0 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.install(retries: retries - 1) }
            }
            return
        }
        installed = true
        web.configuration.userContentController.add(self, name: "lpIcon")
        inject()
    }

    private func inject() {
        let cur = UIApplication.shared.alternateIconName
        let key = names.first(where: { $0.value == cur })?.key ?? "default"
        CapacitorView.current?.webView?.evaluateJavaScript("window.lpIconName='\(key)'", completionHandler: nil)
    }

    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let name = message.body as? String, UIApplication.shared.supportsAlternateIcons else { return }
        let target = names[name]
        if name != "default" && target == nil { return }
        UIApplication.shared.setAlternateIconName(target) { _ in
            DispatchQueue.main.async { self.inject() }
        }
    }
}

/// Panic move: phone turned face down (screen to the table) -> the page goes back to the AI screen.
final class FaceDownWatcher {
    static let shared = FaceDownWatcher()
    private let motion = CMMotionManager()
    private var downSince: Date?
    private var sent = false

    func start() {
        guard motion.isAccelerometerAvailable, !motion.isAccelerometerActive else { return }
        motion.accelerometerUpdateInterval = 0.2
        motion.startAccelerometerUpdates(to: .main) { [weak self] data, _ in
            guard let self = self, let a = data?.acceleration else { return }
            // Face up z is about -1 g, face down about +1 g.
            if a.z > 0.8 {
                if self.downSince == nil { self.downSince = Date() }
                if !self.sent, let since = self.downSince, Date().timeIntervalSince(since) > 0.4 {
                    self.sent = true
                    CapacitorView.current?.webView?.evaluateJavaScript(
                        "window.dispatchEvent(new Event('lp-facedown'))",
                        completionHandler: nil
                    )
                }
            } else {
                self.downSince = nil
                self.sent = false
            }
        }
    }

    func stop() {
        motion.stopAccelerometerUpdates()
        downSince = nil
        sent = false
    }
}

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @Environment(\.scenePhase) private var scenePhase
    @State private var wasAway = false

    init() {
        PhoneCallWatcher.shared.start()
        ScreenCaptureWatcher.shared.start()
        _ = LiveLocation.shared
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
                    if wasAway {
                        // The page may have been frozen before it got 'lp-background': send it
                        // again on the way back, so the app always returns to the AI screen.
                        wasAway = false
                        CapacitorView.current?.webView?.evaluateJavaScript(
                            "window.dispatchEvent(new Event('lp-background'))",
                            completionHandler: nil
                        )
                    }
                    PushBridge.inject()
                    if #available(iOS 17.2, *) { LampLive.endAll() }
                    ScreenCaptureWatcher.inject()
                    LiveLocation.shared.install()
                    BioAuth.shared.install()
                    IconSwitcher.shared.install()
                    HapticBridge.shared.install()
                    NotifyBridge.shared.install()
                    AudioRouteBridge.shared.install()
                    FaceDownWatcher.shared.start()
                }
                if phase == .inactive {
                    // App switcher (swipe up and hold): the app only goes "inactive", never to the
                    // background, if the person comes straight back. Like Android, return to the AI
                    // screen right here (the page skips this while its own permission/Face ID
                    // sheets are open).
                    wasAway = true
                    CapacitorView.current?.webView?.evaluateJavaScript(
                        "window.dispatchEvent(new Event('lp-background'))",
                        completionHandler: nil
                    )
                }
                if phase == .background {
                    wasAway = true
                    FaceDownWatcher.shared.stop()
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
