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
  { value: 'interval', label: 'Interval' },
  { value: 'movement', label: 'On movement' },
  { value: 'manual', label: 'Manual only' },
];

const RETENTION: Array<{ value: RetentionPolicy; label: string }> = [
  { value: 'never', label: 'Never' },
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: 'forever', label: 'Forever' },
];

const PAUSE: Array<{ value: PauseDuration; label: string }> = [
  { value: '15m', label: '15 minutes' },
  { value: '1h', label: '1 hour' },
  { value: 'tomorrow', label: 'Until tomorrow' },
  { value: 'indefinite', label: 'Indefinitely' },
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
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void run() },
    ]);

  return (
    <Screen>
      {/* --- sharing --------------------------------------------------- */}
      <Card>
        <Title>Location sharing</Title>
        <Body muted>
          {paused
            ? 'Paused. Your partner sees "paused", not a connection error.'
            : 'Active. Your partner sees your location according to the selected send mode.'}
        </Body>
        {paused ? (
          <Button title="Resume sharing" onPress={() => void store.resume()} />
        ) : (
          <>
            <Body muted>Pause for:</Body>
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
        <Title>Send mode</Title>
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
            Adjusts itself. Rarely while stationary, more often while walking, very often on a bike or in a car.
            On a low battery it sends far less, while charging a little more.
          </Body>
        )}
      </Card>

      {/* --- pairing ------------------------------------------------------ */}
      <Card>
        <Title>Pairing</Title>
        <Row label="Own device ID" value={settings.deviceId ?? '-'} />
        <Row label="Key tag" value={store.identityTag ?? '-'} />
        <Row label="Partner" value={settings.partnerDeviceId ?? 'not paired'} />
        {settings.safetyNumber && (
          <>
            <Divider />
            <Body muted>Safety number (has to be identical on both phones):</Body>
            <Mono>{settings.safetyNumber}</Mono>
            <Text style={{ fontSize: 26, letterSpacing: 4 }}>{settings.sasEmoji.join(' ')}</Text>
          </>
        )}
        <Divider />
        {settings.partnerDeviceId ? (
          <Button
            title="Remove pairing"
            variant="danger"
            onPress={() =>
              confirm(
                'Remove pairing',
                'This deletes the keys, the partner history, and the link on the server. There is no automatic reconnect afterwards, you have to pair again.',
                store.unpair,
              )
            }
          />
        ) : (
          <Button title="Pair a device" onPress={() => setSub('pairing')} />
        )}
      </Card>

      {/* --- server -------------------------------------------------------- */}
      <Card>
        <Title>Server</Title>
        <Row label="Address" value={settings.server.baseUrl || '- none -'} />
        <Row label="Pinning" value={settings.server.pinnedFingerprints.length > 0 ? 'on' : 'off'} />
        <Button title="Set up server" variant="secondary" onPress={() => setSub('server')} />
      </Card>

      {/* --- retention ------------------------------------------------------- */}
      <Card>
        <Title>Local retention</Title>
        <Body muted>
          How long location data stays on this phone. Either way the server keeps it briefly and only encrypted.
        </Body>
        <Segmented options={RETENTION} value={settings.retention} onChange={(v) => void store.setRetention(v)} />
      </Card>

      {/* --- data ------------------------------------------------------------- */}
      <Card>
        <Title>Manage data</Title>
        <Button
          title="Delete own track"
          variant="secondary"
          onPress={() => confirm('Delete own track', 'Delete every location point of your own on this phone?', store.deleteOwnTrack)}
        />
        <Button
          title="Delete partner track"
          variant="secondary"
          onPress={() => confirm('Delete partner track', 'Delete every received location point?', store.deletePartnerTrack)}
        />
        <Button
          title="Delete all location data"
          variant="danger"
          onPress={() =>
            confirm('Delete all location data', 'This deletes your points, your partner\'s points, and the circle states.', store.deleteAllLocationData)
          }
        />
        <Divider />
        <Button title="Manage map downloads" variant="secondary" onPress={() => setSub('maps')} />
      </Card>

      {/* --- notifications ------------------------------------------------------- */}
      <Card>
        <Title>Notifications</Title>
        <ToggleRow
          label="Hide place names on the lock screen"
          value={settings.privacyNotifications}
          onChange={store.togglePrivacyNotifications}
        />
        <ToggleRow
          label="Warn when the partner is offline for a while"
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
          label="Warn when the server is unreachable"
          value={settings.notifyServerUnreachable}
          onChange={(v) => {
            patchSettings({ notifyServerUnreachable: v });
            store.refreshSettings();
          }}
        />
        <ToggleRow
          label="Remind me while sharing is paused"
          value={settings.notifySharingPaused}
          onChange={(v) => {
            patchSettings({ notifySharingPaused: v });
            store.refreshSettings();
          }}
        />
      </Card>

      {/* --- appearance ------------------------------------------------------------ */}
      <Card>
        <Title>Appearance</Title>
        <Segmented
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
          value={settings.theme}
          onChange={(v) => store.setTheme(v as typeof settings.theme)}
        />
        <Divider />
        <Body muted>Colour for "me"</Body>
        <ColorPicker value={settings.colors.me} onChange={(me) => store.setColors({ me, meRoute: me })} />
        <Body muted>Colour for "partner"</Body>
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
        <Title>Permissions</Title>
        <Body muted>
          Background tracking needs "Allow location all the time" on Android, and it keeps a notification on screen
          the whole time. That is deliberate. There is no hidden tracking mode.
        </Body>
        <Button title="Allow location" variant="secondary" onPress={() => void requestForegroundPermission()} />
        <Button title="Allow background" variant="secondary" onPress={() => void requestBackgroundPermission()} />
        <Button title="Allow notifications" variant="secondary" onPress={() => void requestNotificationPermission()} />
      </Card>

      {/* --- danger zone ----------------------------------------------------------------- */}
      <Card>
        <Title>Reset</Title>
        <Body muted>
          Deletes the identity, the keys, the history, the circles, and the registration on the server. Afterwards the
          app behaves like a fresh install.
        </Body>
        <Button
          title="Reset the app completely"
          variant="danger"
          onPress={() =>
            confirm('Reset everything', 'Every key and all data will be deleted for good.', store.factoryReset)
          }
        />
      </Card>

      <View style={{ alignItems: 'center', paddingVertical: 8 }}>
        <Text style={{ color: t.textMuted, fontSize: 12 }}>LocationShare · end-to-end encrypted</Text>
      </View>
    </Screen>
  );
}

