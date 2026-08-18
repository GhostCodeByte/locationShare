import {
  derivePairingCodeKey,
  derivePairingSecrets,
  formatPairingCode,
  fromBase64,
  generatePairingCode,
  generatePairingNonce,
  isValidPairingCode,
  normalisePairingCode,
  openPairingIdentity,
  sealPairingIdentity,
  toBase64,
  type PairingSecrets,
  type PendingPairing,
} from '@locshare/protocol';
import { loadIdentity, saveRootKey } from '../storage/keystore';
import { getSettings, updateSettings } from '../storage/settings';
import { sync } from '../net/sync';

/**
 * Drives the pairing UI. The security-relevant steps live in
 * `@locshare/protocol`; this file only sequences the network calls and stores
 * the result.
 */

export interface InitiatorSession {
  role: 'initiator';
  pairingId: string;
  /** Shown on this device, typed on the other one. */
  code: string;
  formattedCode: string;
  pairingNonce: Uint8Array;
  expiresAt: number;
}

export interface ResponderSession {
  role: 'responder';
  pairingId: string;
  fromDeviceId: string;
  pairingNonce: Uint8Array;
  sealedInit: { nonce: string; ciphertext: string };
  attemptsLeft: number;
}

export class PairingError extends Error {}

/** Step 3: this device starts the pairing with the partner's device id. */
export async function startPairing(targetDeviceId: string): Promise<InitiatorSession> {
  const identity = await loadIdentity();
  const settings = getSettings();
  if (!settings.deviceId) throw new PairingError('Gerät ist noch nicht beim Server registriert.');

  const code = generatePairingCode();
  const pairingNonce = generatePairingNonce();
  const codeKey = derivePairingCodeKey(code, pairingNonce);
  const sealedInit = sealPairingIdentity('init', codeKey, pairingNonce, identity, settings.deviceId);

  const res = await sync.getClient().pairRequest({
    targetDeviceId: normaliseDeviceIdInput(targetDeviceId),
    pairingNonce: toBase64(pairingNonce),
    sealedInit,
  });

  return {
    role: 'initiator',
    pairingId: res.pairingId,
    code,
    formattedCode: formatPairingCode(code),
    pairingNonce,
    expiresAt: res.expiresAt,
  };
}

/** Step 4: the other device sees the incoming request. */
export async function fetchPendingPairing(): Promise<ResponderSession | null> {
  const res = await sync.getClient().pendingPairings();
  const item: PendingPairing | undefined = res.items[0];
  if (!item) return null;
  return {
    role: 'responder',
    pairingId: item.pairingId,
    fromDeviceId: item.fromDeviceId,
    pairingNonce: fromBase64(item.pairingNonce),
    sealedInit: item.sealedInit,
    attemptsLeft: item.attemptsLeft,
  };
}

/**
 * Step 5+6: the code from the initiator is typed here. A wrong code fails the
 * AEAD check locally - the relay never sees the code and cannot help an
 * attacker guess it.
 */
export async function acceptPairing(session: ResponderSession, codeInput: string): Promise<PairingSecrets> {
  if (!isValidPairingCode(codeInput)) throw new PairingError('Der Code hat ein ungültiges Format.');
  const code = normalisePairingCode(codeInput);
  const identity = await loadIdentity();
  const settings = getSettings();
  if (!settings.deviceId) throw new PairingError('Gerät ist noch nicht beim Server registriert.');

  const codeKey = derivePairingCodeKey(code, session.pairingNonce);

  let peer;
  try {
    peer = openPairingIdentity('init', codeKey, session.pairingNonce, session.sealedInit);
  } catch {
    const left = await sync.getClient().pairAttemptFailed(session.pairingId).catch(() => ({ attemptsLeft: 0 }));
    throw new PairingError(
      left.attemptsLeft > 0
        ? `Code falsch. Noch ${left.attemptsLeft} Versuche.`
        : 'Zu viele Fehlversuche. Die Kopplung wurde abgebrochen.',
    );
  }

  if (peer.deviceId !== session.fromDeviceId) {
    throw new PairingError('Die Geräte-ID im verschlüsselten Paket passt nicht zum Absender.');
  }

  const sealedAccept = sealPairingIdentity('accept', codeKey, session.pairingNonce, identity, settings.deviceId);
  await sync.getClient().pairAccept(session.pairingId, sealedAccept);

  const secrets = derivePairingSecrets(identity, peer.pub, codeKey);
  stashPeer(secrets, peer.deviceId);
  return secrets;
}

/** Initiator side of step 6: waits for the accept blob and derives the secrets. */
export async function awaitAcceptance(session: InitiatorSession): Promise<PairingSecrets> {
  const identity = await loadIdentity();
  const codeKey = derivePairingCodeKey(session.code, session.pairingNonce);
  const status = await sync.getClient().pairStatus(session.pairingId);

  if (status.state === 'expired') throw new PairingError('Die Kopplungsanfrage ist abgelaufen.');
  if (!status.sealedAccept) throw new PairingError('pending');

  let peer;
  try {
    peer = openPairingIdentity('accept', codeKey, session.pairingNonce, status.sealedAccept);
  } catch {
    throw new PairingError('Die Antwort konnte nicht entschlüsselt werden. Kopplung abbrechen und neu starten.');
  }
  if (peer.deviceId !== status.targetDeviceId) {
    throw new PairingError('Die Geräte-ID im verschlüsselten Paket passt nicht zum Empfänger.');
  }

  const secrets = derivePairingSecrets(identity, peer.pub, codeKey);
  stashPeer(secrets, peer.deviceId);
  return secrets;
}

let pendingPeerDeviceId: string | null = null;
let pendingSecrets: PairingSecrets | null = null;

function stashPeer(secrets: PairingSecrets, peerDeviceId: string): void {
  pendingSecrets = secrets;
  pendingPeerDeviceId = peerDeviceId;
}

/**
 * Step 7: called only after the user confirmed that both safety numbers match.
 * This is the moment the pairing becomes permanent.
 */
export async function confirmPairing(pairingId: string): Promise<boolean> {
  if (!pendingSecrets || !pendingPeerDeviceId) throw new PairingError('Kein offener Kopplungsvorgang.');
  const res = await sync.getClient().pairConfirm(pairingId);

  await saveRootKey(pendingSecrets.rootKey);
  updateSettings({
    partnerDeviceId: pendingPeerDeviceId,
    partnerSignPk: toBase64(pendingSecrets.peer.signPk),
    partnerKxPk: toBase64(pendingSecrets.peer.kxPk),
    isLow: pendingSecrets.isLow,
    safetyNumber: pendingSecrets.safetyNumber,
    sasEmoji: pendingSecrets.sasEmoji,
    sendCounter: 0,
    replayHighest: 0,
    replayBitmap: '0',
  });

  if (res.paired) {
    pendingSecrets = null;
    pendingPeerDeviceId = null;
    await sync.connect();
  }
  return res.paired;
}

export async function cancelPairing(pairingId: string): Promise<void> {
  pendingSecrets = null;
  pendingPeerDeviceId = null;
  await sync.getClient().pairCancel(pairingId).catch(() => undefined);
}

function normaliseDeviceIdInput(input: string): string {
  const n = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V');
  return n.length === 10 ? `${n.slice(0, 5)}-${n.slice(5)}` : input.trim().toUpperCase();
}
