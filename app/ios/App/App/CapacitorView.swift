import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    /// The running bridge, so the app can tell the page when it goes to the background.
    static weak var current: CAPBridgeViewController?

    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        let vc = CAPBridgeViewController()
        CapacitorView.current = vc
        return vc
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
