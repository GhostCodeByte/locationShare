import React, { useState } from 'react';
import { Alert } from 'react-native';
import type { Geofence } from '@locshare/protocol';
import { Body, Button, Card, ColorPicker, Field, Screen, Segmented, Title, ToggleRow } from '../components/ui';
import { useStore } from '../state/store';

const RADII = [50, 100, 150, 250, 500, 1000];

export function CircleEditor({ fence, onDone }: { fence: Geofence; onDone: () => void }) {
  const saveGeofence = useStore((s) => s.saveGeofence);
  const ownFix = useStore((s) => s.ownFix);
  const [draft, setDraft] = useState<Geofence>(fence);
  const [saving, setSaving] = useState(false);

  const patch = (p: Partial<Geofence>) => setDraft((d) => ({ ...d, ...p }));

  const save = async () => {
    if (!draft.name.trim()) {
      Alert.alert('Name fehlt', 'Gib dem Kreis einen Namen, z. B. Zuhause.');
      return;
    }
    if (!Number.isFinite(draft.lat) || !Number.isFinite(draft.lon) || Math.abs(draft.lat) > 90 || Math.abs(draft.lon) > 180) {
      Alert.alert('Koordinaten ungültig', 'Bitte Breitengrad und Längengrad prüfen.');
      return;
    }
    setSaving(true);
    await saveGeofence({ ...draft, name: draft.name.trim() });
    setSaving(false);
    onDone();
  };

  return (
    <Screen>
      <Card>
        <Title>Kreis bearbeiten</Title>
        <Field label="Name" value={draft.name} onChangeText={(name) => patch({ name })} placeholder="Zuhause" />
      </Card>

      <Card>
        <Title>Mittelpunkt</Title>
        <Field
          label="Breitengrad"
          value={String(draft.lat)}
          keyboardType="numeric"
          onChangeText={(v) => patch({ lat: Number(v.replace(',', '.')) })}
        />
        <Field
          label="Längengrad"
          value={String(draft.lon)}
          keyboardType="numeric"
          onChangeText={(v) => patch({ lon: Number(v.replace(',', '.')) })}
        />
        <Button
          title="Aktuellen Standort übernehmen"
          variant="secondary"
          disabled={!ownFix}
          onPress={() => ownFix && patch({ lat: ownFix.lat, lon: ownFix.lon })}
        />
      </Card>

      <Card>
        <Title>Radius</Title>
        <Segmented
          options={RADII.map((r) => ({ value: String(r), label: `${r} m` }))}
          value={String(draft.radiusM)}
          onChange={(v) => patch({ radiusM: Number(v) })}
        />
        <Body muted>
          Kleine Radien lösen bei schlechtem GPS-Empfang seltener aus. Unter 100 m ist in Gebäuden oft unzuverlässig.
        </Body>
      </Card>

      <Card>
        <Title>Farbe</Title>
        <ColorPicker value={draft.color} onChange={(color) => patch({ color })} />
      </Card>

      <Card>
        <Title>Auslöser</Title>
        <ToggleRow label="Aktiv" value={draft.enabled} onChange={(enabled) => patch({ enabled })} />
        <ToggleRow label="Benachrichtigung bei Eintritt" value={draft.notifyEnter} onChange={(notifyEnter) => patch({ notifyEnter })} />
        <ToggleRow label="Benachrichtigung bei Austritt" value={draft.notifyExit} onChange={(notifyExit) => patch({ notifyExit })} />
      </Card>

      <Card>
        <Title>Zielperson</Title>
        <Segmented
          options={[
            { value: 'both', label: 'Beide' },
            { value: 'me', label: 'Nur ich' },
            { value: 'partner', label: 'Nur Partner' },
          ]}
          value={draft.target}
          onChange={(target) => patch({ target: target as Geofence['target'] })}
        />
      </Card>

      <Button title="Speichern" onPress={() => void save()} busy={saving} />
      <Button title="Abbrechen" variant="secondary" onPress={onDone} />
    </Screen>
  );
}
