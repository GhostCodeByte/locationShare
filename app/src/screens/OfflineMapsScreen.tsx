import React, { useCallback, useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import { Body, Button, Card, Divider, Row, Screen, Title } from '../components/ui';
import { useTheme } from '../app/theme';
import {
  COUNTRY_PACKS,
  GLOBAL_BASE,
  deletePack,
  downloadPack,
  listDownloadedPacks,
  type MapRegion,
  type PackStatus,
} from '../maps/offline';

/**
 * Offline map management. Packs are generated from the reduced style, so they
 * are much smaller than a full offline map - and they contain no POI data.
 */
export function OfflineMapsScreen() {
  const t = useTheme();
  const [packs, setPacks] = useState<Record<string, PackStatus>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const list = await listDownloadedPacks().catch(() => []);
    setPacks(Object.fromEntries(list.map((p) => [p.id, p])));
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const start = async (region: MapRegion) => {
    setBusy(region.id);
    try {
      await downloadPack(region, t.dark, (status) => {
        setPacks((prev) => ({ ...prev, [status.id]: status }));
        if (status.state === 'complete' || status.state === 'error') setBusy(null);
      });
    } catch (err) {
      setBusy(null);
      Alert.alert('Download fehlgeschlagen', (err as Error).message);
    }
  };

  const remove = async (region: MapRegion) => {
    await deletePack(region.id).catch(() => undefined);
    await reload();
  };

  const renderRegion = (region: MapRegion) => {
    const status = packs[region.id];
    const done = status?.downloaded ?? false;
    return (
      <View key={region.id} style={{ gap: 8 }}>
        <Row
          label={region.name}
          value={
            done
              ? `${(status!.sizeBytes / 1024 / 1024).toFixed(0)} MB`
              : status && status.percentage > 0
                ? `${Math.round(status.percentage)} %`
                : `ca. ${region.approxMb} MB`
          }
        />
        {done ? (
          <Button title="Löschen" variant="secondary" onPress={() => void remove(region)} />
        ) : (
          <Button
            title="Herunterladen"
            variant="secondary"
            busy={busy === region.id}
            disabled={busy !== null && busy !== region.id}
            onPress={() => void start(region)}
          />
        )}
        <Divider />
      </View>
    );
  };

  return (
    <Screen>
      <Card>
        <Title>Offline-Karten</Title>
        <Body muted>
          Die Karten enthalten bewusst nur Straßen, Wege, Rad- und Fußwege, Gebäude, Wasser, grobe Vegetation,
          Ortsnamen und Grenzen – keine Restaurants, Läden oder Öffnungszeiten. Das hält die Downloads klein und die
          Karte lesbar.
        </Body>
      </Card>

      <Card>
        <Title>Globale Basiskarte</Title>
        <Body muted>Sehr grob, aber die Karte ist damit nie leer.</Body>
        {renderRegion(GLOBAL_BASE)}
      </Card>

      <Card>
        <Title>Länder</Title>
        <Body muted>Regionen innerhalb eines Landes folgen später.</Body>
        {COUNTRY_PACKS.map(renderRegion)}
      </Card>
    </Screen>
  );
}
