import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OfflineLocalDb, scheduleLocalCard } from '../src/storage/localDb.ts';
import { SyncEngine, type MobileHttpClient } from '../src/sync/syncEngine.ts';
import { MobilePushClient } from '../src/notifications/pushClient.ts';
import { WidgetBridge } from '../src/widgets/widgetBridge.ts';
import type { SyncBootstrapPayload, WidgetSummaryPayload } from '../src/types/api.ts';

describe('M3taLearn Mobile App Client', () => {
  it('bootstraps offline store from /api/sync/bootstrap and hydrates curriculum & focus', async () => {
    const db = new OfflineLocalDb();
    const bootstrapPayload: SyncBootstrapPayload = {
      version: '1.0',
      syncedAt: '2026-12-03T10:00:00.000Z',
      student: {
        id: 'stud-101',
        name: 'Chidi Amadi',
        gradeLevel: 'SS 3',
        careerInterest: 'Software Engineering',
      },
      today: {
        date: '2026-12-03',
        studyWindow: 'evening',
        targetMinutes: 90,
        focusTopics: [
          { id: 'math-calc', name: 'Integration by Parts', subject: 'Mathematics', done: false },
          { id: 'phys-elec', name: 'Electromagnetism', subject: 'Physics', done: false },
        ],
      },
      curriculum: {
        availableTopics: [
          { id: 'math-calc', name: 'Integration by Parts', subject: 'Mathematics', level: 'ss3' },
          { id: 'phys-elec', name: 'Electromagnetism', subject: 'Physics', level: 'ss3' },
        ],
      },
      recentPerformance: {
        streakDays: 14,
        confidencePercent: 84,
        predictedGpa: 4.65,
      },
    };

    const http: MobileHttpClient = {
      get: async <T>(path: string) => {
        assert.match(path, /^\/api\/sync\/bootstrap\?tz=/);
        return bootstrapPayload as unknown as T;
      },
      post: async <T>() => ({ ok: true } as unknown as T),
    };

    const sync = new SyncEngine(db, http, true);
    const hydrated = await sync.bootstrap('Africa/Lagos');

    assert.equal(hydrated.student.name, 'Chidi Amadi');
    assert.equal(db.listCurriculum().length, 2);
    assert.equal(db.listFocusTopics().length, 2);
    assert.equal(db.getLastSyncedAt(), '2026-12-03T10:00:00.000Z');
  });

  it('queues offline quiz submissions, flashcard SM-2 reviews, and focus marks, then flushes on reconnect', async () => {
    const db = new OfflineLocalDb();
    db.replaceFocusTopics([
      { id: 'math-calc', name: 'Integration by Parts', subject: 'Mathematics', done: false },
    ]);
    db.upsertQuestions([
      {
        id: 'q-1',
        topicId: 'math-calc',
        prompt: 'Integral of 2x dx?',
        options: ['x^2 + C', '2', 'x + C', '2x^2'],
        correctIndex: 0,
        explanation: 'Power rule',
        difficulty: 2,
      },
      {
        id: 'q-2',
        topicId: 'math-calc',
        prompt: 'Integral of cos(x) dx?',
        options: ['-sin(x)', 'sin(x) + C', 'cos(x)', 'tan(x)'],
        correctIndex: 1,
        explanation: 'Derivative of sin(x) is cos(x)',
        difficulty: 2,
      },
    ]);
    db.upsertFlashcards([
      {
        id: 'card-1',
        deckId: 'deck-1',
        front: 'Define Newton Second Law',
        back: 'F = ma',
        ease: 2.5,
        intervalDays: 0,
        repetitions: 0,
        dueAt: '2026-12-01T00:00:00.000Z',
      },
    ]);

    const postedBatches: any[] = [];
    const http: MobileHttpClient = {
      get: async () => ({} as any),
      post: async <T>(path: string, body: unknown) => {
        if (path === '/api/sync/batch') postedBatches.push(body);
        return { ok: true, processed: 3, syncedAt: '2026-12-03T12:30:00.000Z' } as unknown as T;
      },
    };

    // Start OFFLINE
    const sync = new SyncEngine(db, http, false);

    // 1. Offline Focus Toggle (with LWW deduplication)
    await sync.toggleFocusTopic('math-calc', true, new Date('2026-12-03T11:00:00.000Z'));
    assert.equal(db.listFocusTopics()[0]?.done, true);

    // 2. Offline Quiz Evaluation
    const quizRes = await sync.submitQuizOfflineFirst('local-att-1', 'math-calc', [
      { questionId: 'q-1', chosenIndex: 0 },
      { questionId: 'q-2', chosenIndex: 1 },
    ]);
    assert.equal(quizRes.correctCount, 2);
    assert.equal(quizRes.scorePercent, 100);

    // 3. Offline SM-2 Flashcard Review
    const reviewed = await sync.reviewFlashcardOfflineFirst(
      'card-1',
      'good',
      new Date('2026-12-03T11:05:00.000Z'),
    );
    assert.ok(reviewed);
    assert.equal(reviewed.repetitions, 1);
    assert.equal(reviewed.intervalDays, 1);

    assert.equal(db.pendingOutboxCount(), 3);
    assert.equal(postedBatches.length, 0);

    // Reconnect and flush outbox
    sync.setConnectivity(true);
    const flush = await sync.flushOutbox();
    assert.equal(flush.flushed, true);
    assert.equal(flush.processedFocusMarks, 1);
    assert.equal(flush.processedQuizAttempts, 1);
    assert.equal(flush.processedReviews, 1);
    assert.equal(db.pendingOutboxCount(), 0);
    assert.equal(postedBatches.length, 1);
  });

  it('enforces SM-2 "again" reset (10m interval) and LWW note conflict resolution', () => {
    const db = new OfflineLocalDb();
    const now = new Date('2026-12-03T10:00:00.000Z');
    const card = scheduleLocalCard(
      {
        id: 'c-2',
        deckId: 'd-1',
        front: 'Q',
        back: 'A',
        ease: 2.5,
        intervalDays: 6,
        repetitions: 2,
        dueAt: now.toISOString(),
      },
      'again',
      now,
    );
    assert.equal(card.repetitions, 0);
    assert.equal(card.intervalDays, 0);
    assert.equal(card.dueAt, '2026-12-03T10:10:00.000Z');

    db.upsertNote({
      id: 'n-1',
      title: 'Updated Note',
      subject: 'Physics',
      body: 'Newer body',
      updatedAt: '2026-12-03T12:00:00.000Z',
    });
    // Stale sync write should NOT overwrite newer local note
    db.upsertNote({
      id: 'n-1',
      title: 'Stale Note',
      subject: 'Physics',
      body: 'Older body',
      updatedAt: '2026-12-03T09:00:00.000Z',
    });
    assert.equal(db.listNotes()[0]?.title, 'Updated Note');
  });

  it('registers Android/iOS push tokens, generates Streak Saver triggers, and bridges native widget payloads', async () => {
    const calls: any[] = [];
    const widgetPayload: WidgetSummaryPayload = {
      streak: { days: 12, protected: true },
      todayStudy: { minutes: 45, targetMinutes: 90 },
      predictedGpa: { value: 4.72, scale: 5 },
      confidencePercent: 88,
      focusTopics: [{ id: 'math-calc', name: 'Calculus', subject: 'Mathematics', done: false }],
      preferredStudyWindow: 'evening',
      updatedAt: '2026-12-03T12:00:00.000Z',
    };

    const http: MobileHttpClient = {
      get: async <T>(path: string) => {
        assert.match(path, /^\/api\/widgets\/summary/);
        return widgetPayload as unknown as T;
      },
      post: async <T>(path: string, body: unknown) => {
        calls.push({ path, body });
        return { ok: true, platform: 'android' } as unknown as T;
      },
    };

    const push = new MobilePushClient(http);
    const reg = await push.registerDevice({
      deviceToken: 'fcm_token_android_xyz',
      platform: 'android',
      deviceName: 'Samsung Galaxy A14',
      appVersion: '1.0.0',
    });
    assert.equal(reg.registered, true);
    assert.equal(push.getActiveToken(), 'fcm_token_android_xyz');

    const triggers = push.buildDailyReminders('Chidi', 12, 'evening', 'Integration');
    assert.equal(triggers.length, 2);
    assert.equal(triggers[0]?.scheduledHourLocal, 17); // evening window
    assert.equal(triggers[1]?.scheduledHourLocal, 19); // 7 PM streak saver

    const bridge = new WidgetBridge(http);
    const snap = await bridge.refreshFromServer('Africa/Lagos');
    assert.equal(snap.appGroupId, 'group.com.m3tadevs.m3talearn');
    assert.equal(snap.streakDays, 12);
    assert.equal(snap.studyProgressRatio, 0.5);
    assert.equal(snap.predictedGpaText, '4.72 / 5');
  });
});
