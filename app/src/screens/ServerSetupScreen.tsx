import React, { useState } from 'react';
import { Alert } from 'react-native';
import { Body, Button, Card, Field, Row, Screen, Title, ToggleRow } from '../components/ui';
import { useStore } from '../state/store';
import { useTheme } from '../app/theme';
import { RelayClient } from '../net/client';
import { normaliseFingerprint, parseServerUrl } from '../net/pinning';

/**
 * Server configuration. Two supported shapes:
 *   - a public domain with a normal TLS certificate
 *   - an IP or hostname inside a VPN / private network, with a pinned
 *     self-signed certificate
 */
export function ServerSetupScreen({ onDone, intro }: { onDone?: () => void; intro?: React.ReactNode }) {
  const t = useTheme();
  const settings = useStore((s) => s.settings);
  const setServer = useStore((s) => s.setServer);

  const [baseUrl, setBaseUrl] = useState(settings.server.baseUrl);
  const [fingerprint, setFingerprint] = useState(settings.server.pinnedFingerprints.join('\n'));
  const [allowInsecureHttp, setAllowInsecureHttp] = useState(settings.server.allowInsecureHttp);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const config = () => ({
    baseUrl: baseUrl.trim(),
    pinnedFingerprints: fingerprint
      .split(/[\n,]/)
      .map(normaliseFingerprint)
      .filter((f) => f.length > 0),
    allowInsecureHttp,
  });

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const client = new RelayClient(config());
      const health = await client.health();
      setResult(
        `OK – ${health.name}, API v${health.apiVersion}. Nachrichten werden nach ${Math.round(
          health.limits.messageTtlSeconds / 3600,
        )} h gelöscht.`,
      );
    } catch (err) {
      setResult(`Fehler: ${(err as Error).message}`);
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    try {
      parseServerUrl(baseUrl);
    } catch (err) {
      Alert.alert('Adresse ungültig', (err as Error).message);
      return;
    }
    await setServer(config());
    onDone?.();
  };

  return (
    <Screen>
      {intro}
      <Card>
        <Title>Eigener Server</Title>
        <Body muted>
          Die App funktioniert nur mit einem Server, den du selbst betreibst. Der Server sieht ausschließlich
          verschlüsselte Pakete – niemals Positionen.
        </Body>
        <Field
          label="Adresse"
          value={baseUrl}
          onChangeText={setBaseUrl}
          placeholder="https://relay.example.org  oder  https://192.168.1.50:8443"
          keyboardType="url"
        />
      </Card>

      <Card>
        <Title>Zertifikat-Pinning</Title>
        <Body muted>
          Für selbstsignierte Zertifikate im eigenen Netz oder VPN. Den SHA-256-Fingerprint gibt
          `server/scripts/gen-cert.sh` aus. Mehrere Werte durch Zeilenumbruch trennen.
        </Body>
        <Field
          label="SHA-256 Public-Key-Fingerprints"
          value={fingerprint}
          onChangeText={setFingerprint}
          placeholder="AA:BB:CC:…"
        />
      </Card>

      <Card>
        <Title>Ausnahmen</Title>
        <ToggleRow
          label="Unverschlüsseltes HTTP erlauben"
          value={allowInsecureHttp}
          onChange={setAllowInsecureHttp}
        />
        <Body muted>
          Nur sinnvoll, wenn der Server ausschließlich über ein WireGuard-/Tailscale-Netz erreichbar ist. Die
          Ende-zu-Ende-Verschlüsselung bleibt in jedem Fall aktiv – ohne TLS sieht ein Netzwerkbeobachter aber, wann
          und wie oft ihr Daten austauscht.
        </Body>
      </Card>

      <Card>
        <Title>Verbindung testen</Title>
        <Button title="Test" variant="secondary" onPress={() => void test()} busy={testing} />
        {result && <Body style={{ color: result.startsWith('OK') ? t.success : t.danger }}>{result}</Body>}
      </Card>

      <Row label="Aktuell gespeichert" value={settings.server.baseUrl || '– keiner –'} />
      <Button title="Speichern" onPress={() => void save()} disabled={baseUrl.trim().length === 0} />
    </Screen>
  );
}
