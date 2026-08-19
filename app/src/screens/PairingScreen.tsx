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
      Alert.alert('Pairing failed', translate((err as Error).message));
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
      if ((err as Error).message.includes('cancelled')) {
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
        setNote('Waiting for your partner to confirm the safety number too…');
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
      Alert.alert('Confirmation failed', translate((err as Error).message));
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
        <Title>Your device ID</Title>
        <Mono>{settings.deviceId ?? '- not registered yet -'}</Mono>
        <Body muted>
          Your partner types this ID into their phone. It is random and says nothing about you.
        </Body>
      </Card>

      {step === 'idle' && (
        <Card>
          <Title>Start pairing</Title>
          <Body muted>Enter the other phone's device ID, or wait for its request to arrive.</Body>
          <Field
            label="Partner's device ID"
            value={targetId}
            onChangeText={setTargetId}
            placeholder="ABCDE-12345"
            autoCapitalize="characters"
          />
          <Button title="Send request" onPress={() => void begin()} busy={busy} disabled={targetId.length < 10} />
        </Card>
      )}

      {step === 'initiator-waiting' && initiator && (
        <Card>
          <Title>Enter this code on the other phone</Title>
          <View style={{ alignItems: 'center', paddingVertical: 12 }}>
            <Text style={{ color: t.accent, fontSize: 30, fontWeight: '700', letterSpacing: 4 }}>
              {initiator.formattedCode}
            </Text>
          </View>
          <Body muted>
            Say the code out loud in person, or use a channel you trust. The server never learns it, so it cannot
            read along during pairing.
          </Body>
          <Body muted>Valid until {new Date(initiator.expiresAt).toLocaleTimeString()}.</Body>
          {note && <Body style={{ color: t.warning }}>{note}</Body>}
          <Button title="Cancel" variant="secondary" onPress={() => void abort()} />
        </Card>
      )}

      {step === 'responder-code' && responder && (
        <Card>
          <Title>Pairing request from {responder.fromDeviceId}</Title>
          <Body muted>Enter the code shown on the other phone.</Body>
          <Field
            label="Pairing code"
            value={codeInput}
            onChangeText={setCodeInput}
            placeholder="ABCDE-FGH12"
            autoCapitalize="characters"
          />
          {note && <Body style={{ color: t.danger }}>{note}</Body>}
          <Button title="Confirm" onPress={() => void submitCode()} busy={busy} />
          <Button title="Reject" variant="secondary" onPress={() => void abort()} />
        </Card>
      )}

      {step === 'verify' && secrets && (
        <Card>
          <Title>Compare the safety number</Title>
          <Body>
            Both phones have to show exactly the same number and the same symbols. If they differ, someone is
            listening in - do not confirm.
          </Body>
          <View style={{ paddingVertical: 10, gap: 10 }}>
            <Text style={{ color: t.text, fontFamily: 'monospace', fontSize: 18, lineHeight: 28, letterSpacing: 1 }}>
              {secrets.safetyNumber}
            </Text>
            <Text style={{ fontSize: 30, letterSpacing: 6 }}>{secrets.sasEmoji.join(' ')}</Text>
          </View>
          <Divider />
          {note && <Body muted>{note}</Body>}
          <Button title="They match, pair now" onPress={() => void confirm()} busy={busy} />
          <Button title="They differ, cancel" variant="danger" onPress={() => void abort()} />
        </Card>
      )}

      {step === 'done' && (
        <Card>
          <Title>Paired</Title>
          <Body>
            You are now sharing end-to-end encrypted. The safety number stays available in the settings.
          </Body>
          {onClose && <Button title="Done" onPress={onClose} />}
        </Card>
      )}
    </Screen>
  );
}

function translate(code: string): string {
  const map: Record<string, string> = {
    'unknown-device': 'The server does not know this device ID.',
    'already-paired': 'This device is already paired. Remove the old pairing first.',
    'target-already-paired': 'The other device is already paired with someone.',
    'cannot-pair-with-self': 'That is your own device ID.',
    'too-many-open-pairings': 'Too many open requests. Wait a moment and try again.',
    'pairing-expired': 'The request has expired.',
  };
  return map[code] ?? code;
}
