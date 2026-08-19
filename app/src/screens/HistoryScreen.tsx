import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { computeTrackStats, type LocationFix, type TrackStats } from '@locshare/protocol';
import { Body, Button, Card, Divider, Row, Screen, Segmented, Title } from '../components/ui';
import { useTheme } from '../app/theme';
import { getFixes } from '../storage/db';
import { exportGpx } from '../export/exporters';
import { useStore } from '../state/store';

type RangeId = 'today' | 'yesterday' | '24h' | '7d' | 'custom';
type SubjectId = 'me' | 'partner';

const RANGES: Array<{ value: RangeId; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: 'custom', label: 'Custom' },
];

function rangeBounds(range: RangeId, customDays: number): { from: number; to: number } {
  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  switch (range) {
    case 'today':
      return { from: startOfToday.getTime(), to: now };
    case 'yesterday':
      return { from: startOfToday.getTime() - 86_400_000, to: startOfToday.getTime() };
    case '24h':
      return { from: now - 86_400_000, to: now };
    case '7d':
      return { from: now - 7 * 86_400_000, to: now };
    case 'custom':
      return { from: now - customDays * 86_400_000, to: now };
  }
}

/** Everything on this screen is computed locally from the encrypted database. */
export function HistoryScreen() {
  const t = useTheme();
  const units = useStore((s) => s.settings.units);
  const [range, setRange] = useState<RangeId>('today');
  const [subject, setSubject] = useState<SubjectId>('me');
  const [customDays, setCustomDays] = useState(30);
  const [fixes, setFixes] = useState<LocationFix[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const { from, to } = rangeBounds(range, customDays);
    setFixes(await getFixes(subject, from, to));
    setLoading(false);
  }, [range, subject, customDays]);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo<TrackStats>(() => computeTrackStats(fixes), [fixes]);

  return (
    <Screen>
      <Card>
        <Title>Period</Title>
        <Segmented options={RANGES} value={range} onChange={setRange} />
        {range === 'custom' && (
          <Segmented
            options={[
              { value: '14', label: '14 days' },
              { value: '30', label: '30 days' },
              { value: '90', label: '90 days' },
              { value: '365', label: '1 year' },
            ]}
            value={String(customDays)}
            onChange={(v) => setCustomDays(Number(v))}
          />
        )}
      </Card>

      <Card>
        <Title>Whose history</Title>
        <Segmented
          options={[
            { value: 'me', label: 'Me' },
            { value: 'partner', label: 'Partner' },
          ]}
          value={subject}
          onChange={setSubject}
        />
      </Card>

      <Card>
        <Title>Summary</Title>
        {loading ? (
          <Body muted>Calculating…</Body>
        ) : stats.points === 0 ? (
          <Body muted>No location data in this period.</Body>
        ) : (
          <>
            <Row label="Distance" value={formatDistance(stats.distanceM, units)} />
            <Divider />
            <Row label="Start" value={stats.startTs ? new Date(stats.startTs).toLocaleString() : '-'} />
            <Row label="End" value={stats.endTs ? new Date(stats.endTs).toLocaleString() : '-'} />
            <Row label="Duration" value={formatDuration(stats.durationMs)} />
            <Divider />
            <Row label="Avg speed" value={formatSpeed(stats.avgSpeed, units)} />
            <Row label="Top speed" value={formatSpeed(stats.maxSpeed, units)} />
            <Divider />
            <Row label="Time moving" value={formatDuration(stats.movingMs)} />
            <Row label="Time stationary" value={formatDuration(stats.stationaryMs)} />
            <Divider />
            <Row label="Points" value={String(stats.points)} />
            <Row label="Avg accuracy" value={`±${Math.round(stats.avgAccuracy)} m`} />
            <Row label="Largest gap" value={formatDuration(stats.maxGapMs)} />
            <Row
              label="Quality"
              right={
                <Text style={{ color: qualityColor(stats.quality, t), fontWeight: '600' }}>
                  {qualityLabel(stats.quality)}
                </Text>
              }
            />
          </>
        )}
      </Card>

      <Card>
        <Title>Export</Title>
        <Body muted>
          The export writes a GPX file on this device. You pick where it goes in the share sheet.
        </Body>
        <Button
          title="Export GPX"
          variant="secondary"
          onPress={() => void exportGpx(fixes, `${subject === 'me' ? 'me' : 'partner'}-${range}`)}
        />
      </Card>

      <View style={{ height: 8 }} />
    </Screen>
  );
}

function formatDistance(m: number, units: 'metric' | 'imperial'): string {
  if (units === 'imperial') {
    const miles = m / 1609.344;
    return miles < 0.2 ? `${Math.round(m * 3.2808)} ft` : `${miles.toFixed(2)} mi`;
  }
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`;
}

function formatSpeed(mps: number, units: 'metric' | 'imperial'): string {
  return units === 'imperial' ? `${(mps * 2.23694).toFixed(1)} mph` : `${(mps * 3.6).toFixed(1)} km/h`;
}

function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h === 0 && m === 0) return `${total} s`;
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

const qualityLabel = (q: TrackStats['quality']) =>
  ({ good: 'good', fair: 'fair', poor: 'patchy', unknown: 'unknown' })[q];

const qualityColor = (q: TrackStats['quality'], t: { success: string; warning: string; danger: string; textMuted: string }) =>
  ({ good: t.success, fair: t.warning, poor: t.danger, unknown: t.textMuted })[q];
