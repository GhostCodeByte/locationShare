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
        `OK - ${health.name}, API v${health.apiVersion}. Messages are deleted after ${Math.round(
          health.limits.messageTtlSeconds / 3600,
        )} h.`,
      );
    } catch (err) {
      setResult(`Error: ${(err as Error).message}`);
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    try {
      parseServerUrl(baseUrl);
    } catch (err) {
      Alert.alert('Invalid address', (err as Error).message);
      return;
    }
    await setServer(config());
    onDone?.();
  };

  return (
    <Screen>
      {intro}
      <Card>
        <Title>Your own server</Title>
        <Body muted>
          The app only works with a server you run yourself. That server sees encrypted packets and nothing
          else, never a position.
        </Body>
        <Field
          label="Address"
          value={baseUrl}
          onChangeText={setBaseUrl}
          placeholder="https://relay.example.org  or  https://192.168.1.50:8443"
          keyboardType="url"
        />
      </Card>

      <Card>
        <Title>Certificate pinning</Title>
        <Body muted>
          For self-signed certificates on your own network or VPN. `server/scripts/gen-cert.sh` prints the
          SHA-256 fingerprint. Separate multiple values with a line break.
        </Body>
        <Field
          label="SHA-256 Public-Key-Fingerprints"
          value={fingerprint}
          onChangeText={setFingerprint}
          placeholder="AA:BB:CC:…"
        />
      </Card>

      <Card>
        <Title>Exceptions</Title>
        <ToggleRow
          label="Allow unencrypted HTTP"
          value={allowInsecureHttp}
          onChange={setAllowInsecureHttp}
        />
        <Body muted>
          Only worth it if the server is reachable through a WireGuard or Tailscale network alone. End-to-end
          encryption stays on either way, but without TLS a network observer sees when and how often you exchange
          data.
        </Body>
      </Card>

      <Card>
        <Title>Test the connection</Title>
        <Button title="Test" variant="secondary" onPress={() => void test()} busy={testing} />
        {result && <Body style={{ color: result.startsWith('OK') ? t.success : t.danger }}>{result}</Body>}
      </Card>

      <Row label="Currently saved" value={settings.server.baseUrl || '- none -'} />
      <Button title="Save" onPress={() => void save()} disabled={baseUrl.trim().length === 0} />
    </Screen>
  );
}
