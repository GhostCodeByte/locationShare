import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { isPaused, type PauseDuration, type RetentionPolicy, type SendMode } from '@locshare/protocol';
import { Body, Button, Card, ColorPicker, Divider, Field, Mono, Row, Screen, Segmented, Title, ToggleRow } from '../components/ui';
import { useTheme } from '../app/theme';
import { useStore } from '../state/store';
import { PairingScreen } from './PairingScreen';
import { ServerSetupScreen } from './ServerSetupScreen';
import { OfflineMapsScreen } from './OfflineMapsScreen';
import { requestBackgroundPermission, requestForegroundPermission, requestNotificationPermission } from '../location/permissions';
import { updateSettings, type AppSettings } from '../storage/settings';

/** Writes settings that have no dedicated store action, then refreshes the UI. */
const patchSettings = (patch: Partial<AppSettings>) => updateSettings(patch);

type Sub = null | 'server' | 'pairing' | 'maps';

const SEND_MODES: Array<{ value: SendMode; label: string }> = [
  { value: 'smart', label: 'Smart' },
  { value: 'interval', label: 'Intervall' },
  { value: 'movement', label: 'Bei Bewegung' },
  { value: 'manual', label: 'Nur manuell' },
];

const RETENTION: Array<{ value: RetentionPolicy; label: string }> = [
  { value: 'never', label: 'Nie' },
  { value: '24h', label: '24 Stunden' },
  { value: '7d', label: '7 Tage' },
  { value: '30d', label: '30 Tage' },
  { value: 'forever', label: 'Unbegrenzt' },
];

const PAUSE: Array<{ value: PauseDuration; label: string }> = [
  { value: '15m', label: '15 Minuten' },
  { value: '1h', label: '1 Stunde' },
  { value: 'tomorrow', label: 'Bis morgen' },
  { value: 'indefinite', label: 'Unbegrenzt' },
];

export function SettingsScreen() {
  const t = useTheme();
  const store = useStore();
  const settings = store.settings;
  const [sub, setSub] = useState<Sub>(null);

  if (sub === 'server') return <ServerSetupScreen onDone={() => setSub(null)} />;
  if (sub === 'pairing') return <PairingScreen onClose={() => setSub(null)} />;
  if (sub === 'maps') return <OfflineMapsScreen />;

  const paused = isPaused({ paused: settings.paused, pausedUntil: settings.pausedUntil });

  const confirm = (title: string, message: string, run: () => Promise<void>) =>
    Alert.alert(title, message, [
      { text: 'Abbrechen', style: 'cancel' },
      { text: 'Löschen', style: 'destructive', onPress: () => void run() },
    ]);

  return (
    <Screen>
      {/* --- sharing --------------------------------------------------- */}
      <Card>
        <Title>Standortfreigabe</Title>
        <Body muted>
          {paused
            ? 'Pausiert. Dein Partner sieht ausdrücklich „pausiert“ und keinen Verbindungsfehler.'
            : 'Aktiv. Dein Partner sieht deinen Standort gemäß dem gewählten Sendemodus.'}
        </Body>
        {paused ? (
          <Button title="Freigabe fortsetzen" onPress={() => void store.resume()} />
        ) : (
          <>
            <Body muted>Pausieren für:</Body>
            <Segmented
              options={PAUSE.map((p) => ({ value: p.value, label: p.label }))}
              value={'' as PauseDuration}
              onChange={(d) => void store.pause(d)}
            />
          </>
        )}
      </Card>

      {/* --- send mode -------------------------------------------------- */}
      <Card>
        <Title>Sendemodus</Title>
        <Segmented options={SEND_MODES} value={settings.send.mode} onChange={(mode) => void store.setSendConfig({ mode })} />
        {settings.send.mode === 'interval' && (
          <Segmented
            options={[30, 60, 120, 300, 900].map((s) => ({ value: String(s), label: s < 60 ? `${s} s` : `${s / 60} min` }))}
            value={String(settings.send.intervalSeconds)}
            onChange={(v) => void store.setSendConfig({ intervalSeconds: Number(v) })}
          />
        )}
        {settings.send.mode === 'movement' && (
          <Segmented
            options={[50, 100, 150, 300, 500].map((m) => ({ value: String(m), label: `${m} m` }))}
            value={String(settings.send.movementThresholdM)}
            onChange={(v) => void store.setSendConfig({ movementThresholdM: Number(v) })}
          />
        )}
        {settings.send.mode === 'smart' && (
          <Body muted>
            Passt sich automatisch an: Stillstand selten, Gehen häufiger, Rad und Auto sehr häufig. Bei niedrigem Akku
            wird deutlich sparsamer gesendet, beim Laden etwas häufiger.
          </Body>
        )}
      </Card>

      {/* --- pairing ------------------------------------------------------ */}
      <Card>
        <Title>Kopplung</Title>
        <Row label="Eigene Geräte-ID" value={settings.deviceId ?? '–'} />
        <Row label="Schlüssel-Kürzel" value={store.identityTag ?? '–'} />
        <Row label="Partner" value={settings.partnerDeviceId ?? 'nicht gekoppelt'} />
        {settings.safetyNumber && (
          <>
            <Divider />
            <Body muted>Sicherheitsnummer (muss auf beiden Geräten identisch sein):</Body>
            <Mono>{settings.safetyNumber}</Mono>
            <Text style={{ fontSize: 26, letterSpacing: 4 }}>{settings.sasEmoji.join(' ')}</Text>
          </>
        )}
        <Divider />
        {settings.partnerDeviceId ? (
          <Button
            title="Kopplung entfernen"
            variant="danger"
            onPress={() =>
              confirm(
                'Kopplung entfernen',
                'Schlüssel, Partnerverlauf und die Verbindung auf dem Server werden gelöscht. Eine automatische Wiederverbindung ist danach nicht möglich – ihr müsst neu koppeln.',
                store.unpair,
              )
            }
          />
        ) : (
          <Button title="Gerät koppeln" onPress={() => setSub('pairing')} />
        )}
      </Card>

      {/* --- server -------------------------------------------------------- */}
      <Card>
        <Title>Server</Title>
        <Row label="Adresse" value={settings.server.baseUrl || '– keiner –'} />
        <Row label="Pinning" value={settings.server.pinnedFingerprints.length > 0 ? 'aktiv' : 'aus'} />
        <Button title="Server einrichten" variant="secondary" onPress={() => setSub('server')} />
      </Card>

      {/* --- retention ------------------------------------------------------- */}
      <Card>
        <Title>Lokale Aufbewahrung</Title>
        <Body muted>
          Wie lange Standortdaten auf diesem Gerät bleiben. Der Server speichert unabhängig davon nur kurz und nur
          verschlüsselt.
        </Body>
        <Segmented options={RETENTION} value={settings.retention} onChange={(v) => void store.setRetention(v)} />
      </Card>

      {/* --- data ------------------------------------------------------------- */}
      <Card>
        <Title>Daten verwalten</Title>
        <Button
          title="Eigene Route löschen"
          variant="secondary"
          onPress={() => confirm('Eigene Route löschen', 'Alle eigenen Standortpunkte auf diesem Gerät löschen?', store.deleteOwnTrack)}
        />
        <Button
          title="Partnerroute löschen"
          variant="secondary"
          onPress={() => confirm('Partnerroute löschen', 'Alle empfangenen Standortpunkte löschen?', store.deletePartnerTrack)}
        />
        <Button
          title="Alle Standortdaten löschen"
          variant="danger"
          onPress={() =>
            confirm('Alle Standortdaten löschen', 'Eigene und Partner-Punkte sowie Kreis-Zustände werden gelöscht.', store.deleteAllLocationData)
          }
        />
        <Divider />
        <Button title="Karten-Downloads verwalten" variant="secondary" onPress={() => setSub('maps')} />
      </Card>

      {/* --- notifications ------------------------------------------------------- */}
      <Card>
        <Title>Benachrichtigungen</Title>
        <ToggleRow
          label="Ortsnamen auf dem Sperrbildschirm verbergen"
          value={settings.privacyNotifications}
          onChange={store.togglePrivacyNotifications}
        />
        <ToggleRow
          label="Warnen, wenn Partner länger offline"
          value={settings.notifyPartnerOffline}
          onChange={(v) => {
            patchSettings({ notifyPartnerOffline: v });
            store.refreshSettings();
          }}
        />
        {settings.notifyPartnerOffline && (
          <Segmented
            options={[30, 60, 120, 360].map((m) => ({ value: String(m), label: m < 60 ? `${m} min` : `${m / 60} h` }))}
            value={String(settings.partnerOfflineMinutes)}
            onChange={(v) => {
              patchSettings({ partnerOfflineMinutes: Number(v) });
              store.refreshSettings();
            }}
          />
        )}
        <ToggleRow
          label="Warnen, wenn Server nicht erreichbar"
          value={settings.notifyServerUnreachable}
          onChange={(v) => {
            patchSettings({ notifyServerUnreachable: v });
            store.refreshSettings();
          }}
        />
        <ToggleRow
          label="Erinnerung, wenn Freigabe pausiert ist"
          value={settings.notifySharingPaused}
          onChange={(v) => {
            patchSettings({ notifySharingPaused: v });
            store.refreshSettings();
          }}
        />
      </Card>

      {/* --- appearance ------------------------------------------------------------ */}
      <Card>
        <Title>Darstellung</Title>
        <Segmented
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Hell' },
            { value: 'dark', label: 'Dunkel' },
          ]}
          value={settings.theme}
          onChange={(v) => store.setTheme(v as typeof settings.theme)}
        />
        <Divider />
        <Body muted>Farbe „Ich"</Body>
        <ColorPicker value={settings.colors.me} onChange={(me) => store.setColors({ me, meRoute: me })} />
        <Body muted>Farbe „Partner"</Body>
        <ColorPicker
          value={settings.colors.partner}
          onChange={(partner) => store.setColors({ partner, partnerRoute: partner })}
        />
        <Divider />
        <Segmented
          options={[
            { value: 'metric', label: 'km / km-h' },
            { value: 'imperial', label: 'mi / mph' },
          ]}
          value={settings.units}
          onChange={(v) => {
            patchSettings({ units: v as 'metric' | 'imperial' });
            store.refreshSettings();
          }}
        />
      </Card>

      {/* --- permissions --------------------------------------------------------------- */}
      <Card>
        <Title>Berechtigungen</Title>
        <Body muted>
          Für Hintergrund-Tracking braucht Android „Standort immer zulassen" und zeigt dauerhaft eine
          Benachrichtigung an. Das ist Absicht: einen versteckten Tracking-Modus gibt es nicht.
        </Body>
        <Button title="Standort erlauben" variant="secondary" onPress={() => void requestForegroundPermission()} />
        <Button title="Hintergrund erlauben" variant="secondary" onPress={() => void requestBackgroundPermission()} />
        <Button title="Benachrichtigungen erlauben" variant="secondary" onPress={() => void requestNotificationPermission()} />
      </Card>

      {/* --- danger zone ----------------------------------------------------------------- */}
      <Card>
        <Title>Zurücksetzen</Title>
        <Body muted>
          Löscht Identität, Schlüssel, Verlauf, Kreise und die Registrierung auf dem Server. Danach verhält sich die
          App wie frisch installiert.
        </Body>
        <Button
          title="App vollständig zurücksetzen"
          variant="danger"
          onPress={() =>
            confirm('Alles zurücksetzen', 'Alle Schlüssel und Daten werden unwiderruflich gelöscht.', store.factoryReset)
          }
        />
      </Card>

      <View style={{ alignItems: 'center', paddingVertical: 8 }}>
        <Text style={{ color: t.textMuted, fontSize: 12 }}>LocationShare · Ende-zu-Ende-verschlüsselt</Text>
      </View>
    </Screen>
  );
}

