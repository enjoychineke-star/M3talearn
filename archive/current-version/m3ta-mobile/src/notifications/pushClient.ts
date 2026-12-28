import type { MobileHttpClient } from '../sync/syncEngine.js';
import type { PlatformOS, PushTokenRegistration } from '../types/api.js';

export interface NotificationTrigger {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly scheduledHourLocal: number;
  readonly deepLink: string;
}

export class MobilePushClient {
  private readonly http: MobileHttpClient;
  private registeredToken: string | null = null;

  constructor(http: MobileHttpClient) {
    this.http = http;
  }

  async registerDevice(input: PushTokenRegistration): Promise<{ registered: boolean; platform: PlatformOS }> {
    const res = await this.http.post<{ ok: boolean; platform: PlatformOS }>(
      '/api/notifications/push-tokens',
      input,
    );
    if (res.ok) {
      this.registeredToken = input.deviceToken;
    }
    return { registered: res.ok, platform: input.platform };
  }

  async unregisterDevice(): Promise<void> {
    if (!this.registeredToken) return;
    await this.http.post('/api/notifications/push-tokens/revoke', {
      deviceToken: this.registeredToken,
    });
    this.registeredToken = null;
  }

  getActiveToken(): string | null {
    return this.registeredToken;
  }

  /**
   * Generates local scheduled notifications for Streak Saver (7:00 PM)
   * and Diagnostic Study Window (6:00 AM morning / 5:00 PM evening).
   */
  buildDailyReminders(
    studentName: string,
    streakDays: number,
    studyWindow: 'morning' | 'afternoon' | 'evening',
    topFocusTopic: string,
  ): NotificationTrigger[] {
    const studyHour = studyWindow === 'morning' ? 6 : studyWindow === 'afternoon' ? 14 : 17;
    return [
      {
        id: 'study-window-reminder',
        title: 'M3taLearn Study Window',
        body: `It's your prime study hour, ${studentName}. Today's focus topic: ${topFocusTopic}.`,
        scheduledHourLocal: studyHour,
        deepLink: 'm3talearn://dashboard',
      },
      {
        id: 'streak-saver-alert',
        title: 'Protect Your Streak',
        body: `Don't lose your ${streakDays}-day streak! Complete a quick 5-minute quiz before midnight.`,
        scheduledHourLocal: 19,
        deepLink: 'm3talearn://quizzes',
      },
    ];
  }
}
