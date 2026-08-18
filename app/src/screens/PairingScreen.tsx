import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import type { PairingSecrets } from '@locshare/protocol';
import { Body, Button, Card, Divider, Field, Mono, Screen, Title } from '../components/ui';
import { useTheme } from '../app/theme';
import { useStore } from '../state/store';
import {
  acceptPairing,
  awaitAcceptance,
  cancelPairing,
  confirmPairing,
  fetchPendingPairing,
  PairingError,
  startPairing,
  type InitiatorSession,
  type ResponderSession,
} from '../state/pairingFlow';

type Step = 'idle' | 'initiator-waiting' | 'responder-code' | 'verify' | 'done';

/**
 * The pairing UI. The safety-number comparison in the `verify` step is the
 * point where the user, not the software, decides that the other side is
 * genuine - so the screen refuses to continue until it is explicitly confirmed.
 */
export function PairingScreen({ onClose, intro }: { onClose?: () => void; intro?: React.ReactNode }) {
  const t = useTheme();
  const settings = useStore((s) => s.settings);
  const refreshSettings = useStore((s) => s.refreshSettings);

  const [step, setStep] = useState<Step>('idle');
  const [targetId, setTargetId] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [initiator, setInitiator] = useState<InitiatorSession | null>(null);
  const [responder, setResponder] = useState<ResponderSession | null>(null);
  const [secrets, setSecrets] = useState<PairingSecrets | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  /* Poll for an incoming request while idle. */
  useEffect(() => {
    if (step !== 'idle') return;
    let cancelled = false;
    const tick = async () => {
      try {
        const pending = await fetchPendingPairing();
        if (!cancelled && pending) {
          setResponder(pending);
          setStep('responder-code');
        }
      } catch {
        // Silent: the relay may be unreachable, the banner already says so.
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [step]);

  /* Initiator waits for the partner to type the code. */
  useEffect(() => {
    if (step !== 'initiator-waiting' || !initiator) return;
    let cancelled = false;
    const timer = setInterval(() => {
      void (async () => {
        try {
          const s = await awaitAcceptance(initiator);
          if (cancelled) return;
          setSecrets(s);
          setStep('verify');
        } catch (err) {
          if (err instanceof PairingError && err.message === 'pending') return;
          if (!cancelled) setNote((err as Error).message);
        }
      })();
    }, 2500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [step, initiator]);

  const begin = useCallback(async () => {
    setBusy(true);
    setNote(null);
    try {
      const session = await startPairing(targetId);
      setInitiator(session);
      setStep('initiator-waiting');
    } catch (err) {
      Alert.alert('Kopplung fehlgeschlagen', translate((err as Error).message));
    } finally {
      setBusy(false);
    }
  }, [targetId]);

  const submitCode = useCallback(async () => {
    if (!responder) return;
    setBusy(true);
    setNote(null);
    try {
      const s = await acceptPairing(responder, codeInput);
      setSecrets(s);
      setStep('verify');
    } catch (err) {
      setNote((err as Error).message);
      if ((err as Error).message.includes('abgebrochen')) {
        setResponder(null);
        setStep('idle');
      }
    } finally {
      setBusy(false);
    }
  }, [responder, codeInput]);

  const confirm = useCallback(async () => {
    const pairingId = initiator?.pairingId ?? responder?.pairingId;
    if (!pairingId) return;
    setBusy(true);
    try {
      const paired = await confirmPairing(pairingId);
      refreshSettings();
      if (paired) {
        setStep('done');
      } else {
        setNote('Warte darauf, dass der Partner die Sicherheitsnummer ebenfalls bestätigt…');
        const timer = setInterval(() => {
          void (async () => {
            const done = await confirmPairing(pairingId).catch(() => false);
            if (done) {
              clearInterval(timer);
              refreshSettings();
              setStep('done');
            }
          })();
        }, 3000);
      }
    } catch (err) {
      Alert.alert('Bestätigung fehlgeschlagen', translate((err as Error).message));
    } finally {
      setBusy(false);
    }
  }, [initiator, responder, refreshSettings]);

  const abort = useCallback(async () => {
    const pairingId = initiator?.pairingId ?? responder?.pairingId;
    if (pairingId) await cancelPairing(pairingId);
    setInitiator(null);
    setResponder(null);
    setSecrets(null);
    setCodeInput('');
    setNote(null);
    setStep('idle');
  }, [initiator, responder]);

  return (
    <Screen>
      {intro}
      <Card>
        <Title>Deine Geräte-ID</Title>
        <Mono>{settings.deviceId ?? '– noch nicht registriert –'}</Mono>
        <Body muted>
          Diese ID gibt dein Partner auf seinem Gerät ein. Sie ist zufällig und verrät nichts über dich.
        </Body>
      </Card>

      {step === 'idle' && (
        <Card>
          <Title>Kopplung starten</Title>
          <Body muted>Gib die Geräte-ID des anderen Telefons ein. Warte alternativ auf dessen Anfrage.</Body>
          <Field
            label="Geräte-ID des Partners"
            value={targetId}
            onChangeText={setTargetId}
            placeholder="ABCDE-12345"
            autoCapitalize="characters"
          />
          <Button title="Anfrage senden" onPress={() => void begin()} busy={busy} disabled={targetId.length < 10} />
        </Card>
      )}

      {step === 'initiator-waiting' && initiator && (
        <Card>
          <Title>Code auf dem anderen Gerät eingeben</Title>
          <View style={{ alignItems: 'center', paddingVertical: 12 }}>
            <Text style={{ color: t.accent, fontSize: 30, fontWeight: '700', letterSpacing: 4 }}>
              {initiator.formattedCode}
            </Text>
          </View>
          <Body muted>
            Sag den Code persönlich durch oder nutze einen Kanal, dem du vertraust. Der Server kennt ihn nicht und kann
            die Kopplung deshalb nicht mitlesen.
          </Body>
          <Body muted>Gültig bis {new Date(initiator.expiresAt).toLocaleTimeString()}.</Body>
          {note && <Body style={{ color: t.warning }}>{note}</Body>}
          <Button title="Abbrechen" variant="secondary" onPress={() => void abort()} />
        </Card>
      )}

      {step === 'responder-code' && responder && (
        <Card>
          <Title>Kopplungsanfrage von {responder.fromDeviceId}</Title>
          <Body muted>Gib den Code ein, der auf dem anderen Gerät angezeigt wird.</Body>
          <Field
            label="Kopplungscode"
            value={codeInput}
            onChangeText={setCodeInput}
            placeholder="ABCDE-FGH12"
            autoCapitalize="characters"
          />
          {note && <Body style={{ color: t.danger }}>{note}</Body>}
          <Button title="Bestätigen" onPress={() => void submitCode()} busy={busy} />
          <Button title="Ablehnen" variant="secondary" onPress={() => void abort()} />
        </Card>
      )}

      {step === 'verify' && secrets && (
        <Card>
          <Title>Sicherheitsnummer vergleichen</Title>
          <Body>
            Beide Geräte müssen exakt dieselbe Nummer und dieselben Symbole anzeigen. Stimmen sie nicht überein, hört
            jemand mit - dann nicht bestätigen.
          </Body>
          <View style={{ paddingVertical: 10, gap: 10 }}>
            <Text style={{ color: t.text, fontFamily: 'monospace', fontSize: 18, lineHeight: 28, letterSpacing: 1 }}>
              {secrets.safetyNumber}
            </Text>
            <Text style={{ fontSize: 30, letterSpacing: 6 }}>{secrets.sasEmoji.join(' ')}</Text>
          </View>
          <Divider />
          {note && <Body muted>{note}</Body>}
          <Button title="Stimmt überein – koppeln" onPress={() => void confirm()} busy={busy} />
          <Button title="Stimmt nicht – abbrechen" variant="danger" onPress={() => void abort()} />
        </Card>
      )}

      {step === 'done' && (
        <Card>
          <Title>Gekoppelt</Title>
          <Body>
            Ihr teilt jetzt Ende-zu-Ende-verschlüsselt. Die Sicherheitsnummer findest du jederzeit in den
            Einstellungen.
          </Body>
          {onClose && <Button title="Fertig" onPress={onClose} />}
        </Card>
      )}
    </Screen>
  );
}

function translate(code: string): string {
  const map: Record<string, string> = {
    'unknown-device': 'Diese Geräte-ID ist auf dem Server nicht bekannt.',
    'already-paired': 'Dieses Gerät ist bereits gekoppelt. Zuerst die alte Kopplung entfernen.',
    'target-already-paired': 'Das andere Gerät ist bereits mit jemandem gekoppelt.',
    'cannot-pair-with-self': 'Das ist deine eigene Geräte-ID.',
    'too-many-open-pairings': 'Zu viele offene Anfragen. Kurz warten und erneut versuchen.',
    'pairing-expired': 'Die Anfrage ist abgelaufen.',
  };
  return map[code] ?? code;
}
