import WidgetKit
import SwiftUI
import AppIntents

struct M3taFocusEntry: TimelineEntry {
    let date: Date
    let streakDays: Int
    let studyMinutes: Int
    let targetMinutes: Int
    let predictedGpa: String
    let topTopic: String
}

struct M3taProvider: TimelineProvider {
    private let suiteName = "group.com.m3tadevs.m3talearn"

    func placeholder(in context: Context) -> M3taFocusEntry {
        M3taFocusEntry(date: Date(), streakDays: 7, studyMinutes: 45, targetMinutes: 60, predictedGpa: "4.62", topTopic: "Calculus: Integration")
    }

    func getSnapshot(in context: Context, completion: @escaping (M3taFocusEntry) -> Void) {
        completion(loadEntry())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<M3taFocusEntry>) -> Void) {
        let entry = loadEntry()
        let nextRefresh = Calendar.current.date(byAdding: .minute, value: 30, to: Date()) ?? Date()
        completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
    }

    private func loadEntry() -> M3taFocusEntry {
        let defaults = UserDefaults(suiteName: suiteName)
        let streak = defaults?.integer(forKey: "streakDays") ?? 0
        let mins = defaults?.integer(forKey: "studyMinutes") ?? 0
        let target = max(1, defaults?.integer(forKey: "targetMinutes") ?? 60)
        let gpa = defaults?.string(forKey: "predictedGpaText") ?? "4.50"
        let topic = defaults?.string(forKey: "topFocusTopic") ?? "Daily Revision Quiz"
        return M3taFocusEntry(date: Date(), streakDays: streak, studyMinutes: mins, targetMinutes: target, predictedGpa: gpa, topTopic: topic)
    }
}

struct M3taWidgetView: View {
    var entry: M3taFocusEntry
    @Environment(\.widgetFamily) var family

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("M3taLearn · \(entry.streakDays)d streak")
                .font(.caption.bold())
                .foregroundColor(Color(red: 0.42, green: 0.55, blue: 1.0))
            if family == .accessoryCircular {
                Text("\(entry.streakDays)d")
                    .font(.headline.monospacedDigit())
            } else {
                Text("\(entry.studyMinutes)m / \(entry.targetMinutes)m")
                    .font(.title3.bold().monospacedDigit())
                Text("GPA \(entry.predictedGpa) · \(entry.topTopic)")
                    .font(.caption2)
                    .lineLimit(2)
                    .foregroundColor(.secondary)
            }
        }
        .padding()
        .containerBackground(Color(red: 0.04, green: 0.06, blue: 0.08), for: .widget)
    }
}

@main
struct M3taWidgetBundle: Widget {
    let kind = "M3taFocusWidget"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: M3taProvider()) { entry in
            M3taWidgetView(entry: entry)
        }
        .configurationDisplayName("Study Streak & Focus")
        .description("Track your daily study goal, WAEC GPA forecast, and streak.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
    }
}
