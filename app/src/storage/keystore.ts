import * as Keychain from 'react-native-keychain';
import { fromBase64, toBase64, generateIdentitySeed, deriveIdentity, type Identity } from '@locshare/protocol';
import { initCrypto } from '../crypto/sodiumProvider';

/**
 * Every long-lived secret lives here and nowhere else:
 *
 *  - the 32 byte identity seed (all device keys derive from it)
 *  - the pairing root key
 *  - the relay bearer token
 *  - the SQLCipher key for the local history database
 *
 * Storage is the platform keystore: Android Keystore (hardware backed where
 * available) and iOS Keychain with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, so the
 * secrets are excluded from iCloud/Google backups and never leave the device.
 */

const SERVICE = {
  identitySeed: 'locationshare.identity.seed',
  rootKey: 'locationshare.pairing.rootkey',
  deviceToken: 'locationshare.relay.token',
  dbKey: 'locationshare.db.key',
} as const;

type Slot = keyof typeof SERVICE;

const OPTIONS: Keychain.SetOptions = {
  accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  securityLevel: Keychain.SECURITY_LEVEL.SECURE_SOFTWARE,
};

async function setSecret(slot: Slot, value: string): Promise<void> {
  await Keychain.setGenericPassword('locationshare', value, { ...OPTIONS, service: SERVICE[slot] });
}

async function getSecret(slot: Slot): Promise<string | null> {
  const result = await Keychain.getGenericPassword({ service: SERVICE[slot] });
  return result ? result.password : null;
}

async function clearSecret(slot: Slot): Promise<void> {
  await Keychain.resetGenericPassword({ service: SERVICE[slot] });
}

/* --- identity --------------------------------------------------------- */

let cachedIdentity: Identity | null = null;

/** Loads the device identity, generating it on first launch. */
export async function loadIdentity(): Promise<Identity> {
  if (cachedIdentity) return cachedIdentity;
  await initCrypto();

  let seedB64 = await getSecret('identitySeed');
  if (!seedB64) {
    seedB64 = toBase64(generateIdentitySeed());
    await setSecret('identitySeed', seedB64);
  }
  cachedIdentity = deriveIdentity(fromBase64(seedB64));
  return cachedIdentity;
}

/**
 * Destroys the identity. The next launch generates a fresh one, which means
 * the old pairing can never be resumed - by design.
 */
export async function destroyIdentity(): Promise<void> {
  cachedIdentity = null;
  await clearSecret('identitySeed');
}

/* --- pairing root key --------------------------------------------------- */

let cachedRootKey: Uint8Array | null = null;

export async function saveRootKey(rootKey: Uint8Array): Promise<void> {
  cachedRootKey = rootKey;
  await setSecret('rootKey', toBase64(rootKey));
}

export async function loadRootKey(): Promise<Uint8Array | null> {
  if (cachedRootKey) return cachedRootKey;
  const raw = await getSecret('rootKey');
  if (!raw) return null;
  cachedRootKey = fromBase64(raw);
  return cachedRootKey;
}

export async function clearRootKey(): Promise<void> {
  if (cachedRootKey) cachedRootKey.fill(0);
  cachedRootKey = null;
  await clearSecret('rootKey');
}

/* --- relay token -------------------------------------------------------- */

let cachedToken: string | null = null;

export async function saveDeviceToken(token: string): Promise<void> {
  cachedToken = token;
  await setSecret('deviceToken', token);
}

export async function loadDeviceToken(): Promise<string | null> {
  if (cachedToken) return cachedToken;
  cachedToken = await getSecret('deviceToken');
  return cachedToken;
}

export async function clearDeviceToken(): Promise<void> {
  cachedToken = null;
  await clearSecret('deviceToken');
}

/* --- local database key --------------------------------------------------- */

/** 32 byte SQLCipher key, generated once and kept in the keystore. */
export async function loadDatabaseKey(): Promise<string> {
  await initCrypto();
  let key = await getSecret('dbKey');
  if (!key) {
    key = toBase64(generateIdentitySeed());
    await setSecret('dbKey', key);
  }
  return key;
}

/** Nuclear option used by "delete everything". */
export async function wipeKeystore(): Promise<void> {
  cachedIdentity = null;
  cachedRootKey = null;
  cachedToken = null;
  await Promise.all([
    clearSecret('identitySeed'),
    clearSecret('rootKey'),
    clearSecret('deviceToken'),
    clearSecret('dbKey'),
  ]);
}
