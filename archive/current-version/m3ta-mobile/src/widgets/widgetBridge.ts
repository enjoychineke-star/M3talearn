import type { MobileHttpClient } from '../sync/syncEngine.js';
import type { WidgetSummaryPayload } from '../types/api.js';

export interface NativeWidgetSnapshot {
  readonly appGroupId: 'group.com.m3tadevs.m3talearn';
  readonly streakDays: number;
  readonly streakProtected: boolean;
  readonly studyMinutes: number;
  readonly targetMinutes: number;
  readonly studyProgressRatio: number;
  readonly predictedGpaText: string;
  readonly confidencePercent: number;
  readonly topFocusTopics: ReadonlyArray<{ readonly id: string; readonly name: string; readonly done: boolean }>;
  readonly updatedAt: string;
}

/**
 * Shared Widget Bridge pushing server summaries to Android Jetpack Glance (SharedPreferences)
 * and iOS WidgetKit (App Group UserDefaults).
 */
export class WidgetBridge {
  private readonly http: MobileHttpClient;
  private lastSnapshot: NativeWidgetSnapshot | null = null;

  constructor(http: MobileHttpClient) {
    this.http = http;
  }

  async refreshFromServer(timeZone = 'Africa/Lagos'): Promise<NativeWidgetSnapshot> {
    const summary = await this.http.get<WidgetSummaryPayload>(
      `/api/widgets/summary?tz=${encodeURIComponent(timeZone)}`,
    );
    const snapshot = this.formatSnapshot(summary);
    this.lastSnapshot = snapshot;
    return snapshot;
  }

  formatSnapshot(summary: WidgetSummaryPayload): NativeWidgetSnapshot {
    const target = Math.max(1, summary.todayStudy.targetMinutes);
    const ratio = Math.min(1, Math.max(0, Math.round((summary.todayStudy.minutes / target) * 100) / 100));
    return {
      appGroupId: 'group.com.m3tadevs.m3talearn',
      streakDays: summary.streak.days,
      streakProtected: summary.streak.protected,
      studyMinutes: summary.todayStudy.minutes,
      targetMinutes: summary.todayStudy.targetMinutes,
      studyProgressRatio: ratio,
      predictedGpaText: `${summary.predictedGpa.value.toFixed(2)} / ${summary.predictedGpa.scale}`,
      confidencePercent: summary.confidencePercent,
      topFocusTopics: summary.focusTopics.slice(0, 3).map((t) => ({
        id: t.id,
        name: t.name,
        done: t.done,
      })),
      updatedAt: summary.updatedAt,
    };
  }

  getLastSnapshot(): NativeWidgetSnapshot | null {
    return this.lastSnapshot;
  }
}
