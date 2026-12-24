import ActivityKit
import SwiftUI
import WidgetKit

/// Must match LampAttributes in the app (AppDelegate.swift): same name, same fields.
/// The server starts it with APNs ("attributes-type": "LampAttributes") when the other side
/// presses the lamp while this iPhone's app is closed.
struct LampAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        var g: Int
    }
}

/// A small warm-yellow glow, no lamp and no text: the iPhone version of Android's glow.
private struct Glow: View {
    var size: CGFloat
    var body: some View {
        Circle()
            .fill(
                RadialGradient(
                    colors: [Color(red: 1, green: 0.86, blue: 0.45), Color(red: 1, green: 0.72, blue: 0.25).opacity(0.55), .clear],
                    center: .center, startRadius: 0, endRadius: size / 2
                )
            )
            .frame(width: size, height: size)
            .shadow(color: Color(red: 1, green: 0.8, blue: 0.35).opacity(0.8), radius: size / 3)
    }
}

private struct GlowBand: View {
    var body: some View {
        RadialGradient(
            colors: [Color(red: 1, green: 0.84, blue: 0.4).opacity(0.85), Color(red: 1, green: 0.7, blue: 0.25).opacity(0.25), .clear],
            center: .top, startRadius: 0, endRadius: 160
        )
        .frame(height: 70)
        .frame(maxWidth: .infinity)
    }
}

struct LampGlowLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LampAttributes.self) { _ in
            GlowBand()
                .activityBackgroundTint(Color(red: 0.07, green: 0.06, blue: 0.04))
                .activitySystemActionForegroundColor(Color(red: 1, green: 0.84, blue: 0.4))
        } dynamicIsland: { _ in
            DynamicIsland {
                DynamicIslandExpandedRegion(.center) {
                    Glow(size: 44)
                }
            } compactLeading: {
                Glow(size: 18)
            } compactTrailing: {
                Glow(size: 18)
            } minimal: {
                Glow(size: 18)
            }
            .keylineTint(Color(red: 1, green: 0.84, blue: 0.4))
        }
    }
}

@main
struct LampGlowBundle: WidgetBundle {
    var body: some Widget {
        LampGlowLiveActivity()
    }
}
