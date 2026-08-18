import React, { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import type { Geofence } from '@locshare/protocol';
import { Body, Button, Card, Screen, Title } from '../components/ui';
import { useTheme } from '../app/theme';
import { useStore } from '../state/store';
import { CircleEditor } from './CircleEditScreen';

/**
 * "Kreise" (geofences). Purely local: creation, evaluation and notification
 * all happen on the device. The relay has no endpoint that could receive them.
 */
export function CirclesScreen() {
  const t = useTheme();
  const geofences = useStore((s) => s.geofences);
  const removeGeofence = useStore((s) => s.removeGeofence);
  const ownFix = useStore((s) => s.ownFix);
  const [editing, setEditing] = useState<Geofence | null>(null);

  const createNew = () => {
    setEditing({
      id: `g-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
      name: '',
      lat: ownFix?.lat ?? 52.520008,
      lon: ownFix?.lon ?? 13.404954,
      radiusM: 150,
      color: '#27ae60',
      enabled: true,
      notifyEnter: true,
      notifyExit: true,
      target: 'both',
      createdAt: Date.now(),
    });
  };

  const confirmDelete = (fence: Geofence) => {
    Alert.alert('Kreis löschen', `„${fence.name || 'Ohne Namen'}" wirklich löschen?`, [
      { text: 'Abbrechen', style: 'cancel' },
      { text: 'Löschen', style: 'destructive', onPress: () => void removeGeofence(fence.id) },
    ]);
  };

  if (editing) {
    return <CircleEditor fence={editing} onDone={() => setEditing(null)} />;
  }

  return (
    <Screen>
      <Card>
        <Title>Kreise</Title>
        <Body muted>
          Kreise werden nur auf diesem Gerät gespeichert und ausgewertet. Name, Ort und Auslöser verlassen das Gerät
          nie.
        </Body>
        <Button title="Neuen Kreis anlegen" onPress={createNew} />
      </Card>

      {geofences.length === 0 && (
        <Card>
          <Body muted>Noch keine Kreise. Typische Beispiele: Zuhause, Schule, Arbeit.</Body>
        </Card>
      )}

      {geofences.map((g) => (
        <Card key={g.id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: g.color }} />
            <Text style={{ color: t.text, fontSize: 16, fontWeight: '700', flex: 1 }}>{g.name || 'Ohne Namen'}</Text>
            <Text style={{ color: g.enabled ? t.success : t.textMuted, fontSize: 12 }}>
              {g.enabled ? 'aktiv' : 'inaktiv'}
            </Text>
          </View>
          <Body muted>
            Radius {Math.round(g.radiusM)} m · {targetLabel(g.target)} ·{' '}
            {[g.notifyEnter ? 'Eintritt' : null, g.notifyExit ? 'Austritt' : null].filter(Boolean).join(' + ') ||
              'keine Benachrichtigung'}
          </Body>
          <Body muted>
            {g.lat.toFixed(5)}, {g.lon.toFixed(5)}
          </Body>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button title="Bearbeiten" variant="secondary" onPress={() => setEditing(g)} />
            </View>
            <Pressable onPress={() => confirmDelete(g)} style={{ justifyContent: 'center', paddingHorizontal: 12 }}>
              <Text style={{ color: t.danger, fontWeight: '600' }}>Löschen</Text>
            </Pressable>
          </View>
        </Card>
      ))}
    </Screen>
  );
}

const targetLabel = (t: Geofence['target']) => ({ me: 'nur ich', partner: 'nur Partner', both: 'beide' })[t];
