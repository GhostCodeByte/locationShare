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
  { value: 'today', label: 'Heute' },
  { value: 'yesterday', label: 'Gestern' },
  { value: '24h', label: '24 Stunden' },
  { value: '7d', label: '7 Tage' },
  { value: 'custom', label: 'Benutzerdefiniert' },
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
        <Title>Zeitraum</Title>
        <Segmented options={RANGES} value={range} onChange={setRange} />
        {range === 'custom' && (
          <Segmented
            options={[
              { value: '14', label: '14 Tage' },
              { value: '30', label: '30 Tage' },
              { value: '90', label: '90 Tage' },
              { value: '365', label: '1 Jahr' },
            ]}
            value={String(customDays)}
            onChange={(v) => setCustomDays(Number(v))}
          />
        )}
      </Card>

      <Card>
        <Title>Wessen Verlauf</Title>
        <Segmented
          options={[
            { value: 'me', label: 'Ich' },
            { value: 'partner', label: 'Partner' },
          ]}
          value={subject}
          onChange={setSubject}
        />
      </Card>

      <Card>
        <Title>Auswertung</Title>
        {loading ? (
          <Body muted>Wird berechnet…</Body>
        ) : stats.points === 0 ? (
          <Body muted>Keine Standortdaten in diesem Zeitraum.</Body>
        ) : (
          <>
            <Row label="Distanz" value={formatDistance(stats.distanceM, units)} />
            <Divider />
            <Row label="Start" value={stats.startTs ? new Date(stats.startTs).toLocaleString() : '–'} />
            <Row label="Ende" value={stats.endTs ? new Date(stats.endTs).toLocaleString() : '–'} />
            <Row label="Dauer" value={formatDuration(stats.durationMs)} />
            <Divider />
            <Row label="Ø Geschwindigkeit" value={formatSpeed(stats.avgSpeed, units)} />
            <Row label="Höchstgeschwindigkeit" value={formatSpeed(stats.maxSpeed, units)} />
            <Divider />
            <Row label="Bewegungszeit" value={formatDuration(stats.movingMs)} />
            <Row label="Stillstandszeit" value={formatDuration(stats.stationaryMs)} />
            <Divider />
            <Row label="Punkte" value={String(stats.points)} />
            <Row label="Ø Genauigkeit" value={`±${Math.round(stats.avgAccuracy)} m`} />
            <Row label="Größte Lücke" value={formatDuration(stats.maxGapMs)} />
            <Row
              label="Qualität"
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
          Der Export erzeugt eine GPX-Datei auf diesem Gerät. Wohin sie geht, entscheidest du im Teilen-Dialog.
        </Body>
        <Button
          title="GPX exportieren"
          variant="secondary"
          onPress={() => void exportGpx(fixes, `${subject === 'me' ? 'ich' : 'partner'}-${range}`)}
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
  ({ good: 'gut', fair: 'brauchbar', poor: 'lückenhaft', unknown: 'unbekannt' })[q];

const qualityColor = (q: TrackStats['quality'], t: { success: string; warning: string; danger: string; textMuted: string }) =>
  ({ good: t.success, fair: t.warning, poor: t.danger, unknown: t.textMuted })[q];
