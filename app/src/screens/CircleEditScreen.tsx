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
      Alert.alert('Name missing', 'Give the circle a name, for example Home.');
      return;
    }
    if (!Number.isFinite(draft.lat) || !Number.isFinite(draft.lon) || Math.abs(draft.lat) > 90 || Math.abs(draft.lon) > 180) {
      Alert.alert('Invalid coordinates', 'Check the latitude and longitude.');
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
        <Title>Edit circle</Title>
        <Field label="Name" value={draft.name} onChangeText={(name) => patch({ name })} placeholder="Home" />
      </Card>

      <Card>
        <Title>Centre</Title>
        <Field
          label="Latitude"
          value={String(draft.lat)}
          keyboardType="numeric"
          onChangeText={(v) => patch({ lat: Number(v.replace(',', '.')) })}
        />
        <Field
          label="Longitude"
          value={String(draft.lon)}
          keyboardType="numeric"
          onChangeText={(v) => patch({ lon: Number(v.replace(',', '.')) })}
        />
        <Button
          title="Use current location"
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
          Small radii fire less reliably when GPS reception is poor. Below 100 m is often unreliable indoors.
        </Body>
      </Card>

      <Card>
        <Title>Colour</Title>
        <ColorPicker value={draft.color} onChange={(color) => patch({ color })} />
      </Card>

      <Card>
        <Title>Triggers</Title>
        <ToggleRow label="Enabled" value={draft.enabled} onChange={(enabled) => patch({ enabled })} />
        <ToggleRow label="Notify on entry" value={draft.notifyEnter} onChange={(notifyEnter) => patch({ notifyEnter })} />
        <ToggleRow label="Notify on exit" value={draft.notifyExit} onChange={(notifyExit) => patch({ notifyExit })} />
      </Card>

      <Card>
        <Title>Applies to</Title>
        <Segmented
          options={[
            { value: 'both', label: 'Both' },
            { value: 'me', label: 'Me only' },
            { value: 'partner', label: 'Partner only' },
          ]}
          value={draft.target}
          onChange={(target) => patch({ target: target as Geofence['target'] })}
        />
      </Card>

      <Button title="Save" onPress={() => void save()} busy={saving} />
      <Button title="Cancel" variant="secondary" onPress={onDone} />
    </Screen>
  );
}
