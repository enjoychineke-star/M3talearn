import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { SyncEngine } from '../sync/syncEngine.js';
import type { FocusTopicItem, SyncBootstrapPayload } from '../types/api.js';

export interface DashboardScreenProps {
  readonly bootstrap: SyncBootstrapPayload;
  readonly focusTopics: readonly FocusTopicItem[];
  readonly pendingOutboxCount: number;
  readonly isOffline: boolean;
  readonly syncEngine: SyncEngine;
  readonly onRefresh: () => void;
}

export function DashboardScreen({
  bootstrap,
  focusTopics,
  pendingOutboxCount,
  isOffline,
  syncEngine,
  onRefresh,
}: DashboardScreenProps) {
  return (
    <View style={styles.container}>
      {isOffline ? (
        <View style={styles.offlineBanner}>
          <Text style={styles.offlineText}>
            Offline Mode Active · {pendingOutboxCount} queued changes ready to sync
          </Text>
        </View>
      ) : null}

      <Text style={styles.heading}>Welcome back, {bootstrap.student.name}</Text>
      <Text style={styles.subheading}>
        Streak: {bootstrap.recentPerformance.streakDays} days · Forecast GPA: {bootstrap.recentPerformance.predictedGpa.toFixed(2)}
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Today's Focus ({bootstrap.today.studyWindow})</Text>
        {focusTopics.map((topic) => (
          <TouchableOpacity
            key={topic.id}
            style={styles.topicRow}
            onPress={async () => {
              await syncEngine.toggleFocusTopic(topic.id, !topic.done);
              onRefresh();
            }}
          >
            <Text style={styles.topicText}>
              [{topic.done ? 'x' : ' '}] {topic.name} ({topic.subject})
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0B0F14', padding: 20 },
  offlineBanner: { backgroundColor: '#E09F3E', padding: 10, borderRadius: 8, marginBottom: 12 },
  offlineText: { color: '#000', fontWeight: '600', fontSize: 13 },
  heading: { color: '#E9EDF5', fontSize: 24, fontWeight: '700', marginBottom: 4 },
  subheading: { color: '#A7B0C0', fontSize: 14, marginBottom: 18 },
  card: { backgroundColor: '#171C24', padding: 16, borderRadius: 16, gap: 10 },
  cardTitle: { color: '#6C8CFF', fontSize: 14, fontWeight: '700', marginBottom: 6 },
  topicRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#252C38' },
  topicText: { color: '#E9EDF5', fontSize: 15 },
});
