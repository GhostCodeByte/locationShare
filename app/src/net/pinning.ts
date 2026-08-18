import { addSslPinningErrorListener, initializeSslPinning, disableSslPinning } from 'react-native-ssl-public-key-pinning';
import type { ServerConfig } from '../storage/settings';

/**
 * Transport hardening.
 *
 * End-to-end encryption does not depend on TLS - a hostile relay learns nothing
 * either way. TLS and pinning exist to protect *metadata* (which device talks
 * to which, and when) and to stop an attacker from feeding the app a forged
 * relay during pairing.
 *
 * Two supported deployments:
 *   1. Public domain + a certificate from a normal CA. Optionally pin it.
 *   2. Private IP/VPN + a self-signed certificate. Pinning is then mandatory,
 *      because there is no CA to validate against.
 */

export class InsecureServerError extends Error {}

export function parseServerUrl(baseUrl: string): { origin: string; host: string; https: boolean } {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) throw new InsecureServerError('Keine Serveradresse konfiguriert');
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = new URL(withScheme);
  return { origin: url.origin, host: url.hostname, https: url.protocol === 'https:' };
}

export function validateServerConfig(config: ServerConfig): void {
  const { https } = parseServerUrl(config.baseUrl);
  if (!https && !config.allowInsecureHttp) {
    throw new InsecureServerError(
      'Nur HTTPS ist erlaubt. Für einen Server ohne TLS im eigenen VPN muss die Ausnahme in den Einstellungen aktiviert werden.',
    );
  }
}

let applied: string | null = null;

/**
 * Applies certificate pinning for the configured host. Fingerprints are
 * SHA-256 hashes of the certificate's public key, as printed by
 * `server/scripts/gen-cert.sh`.
 */
export async function applyPinning(config: ServerConfig): Promise<void> {
  const signature = JSON.stringify(config);
  if (applied === signature) return;

  if (config.pinnedFingerprints.length === 0) {
    await disableSslPinning();
    applied = signature;
    return;
  }

  const { host } = parseServerUrl(config.baseUrl);
  await initializeSslPinning({
    [host]: {
      includeSubdomains: false,
      publicKeyHashes: config.pinnedFingerprints.map(normaliseFingerprint),
    },
  });
  applied = signature;
}

/** Accepts `AA:BB:...` and bare base64 forms. */
export function normaliseFingerprint(input: string): string {
  return input.trim().replace(/\s/g, '');
}

export function onPinningError(handler: (host: string) => void): () => void {
  const sub = addSslPinningErrorListener((event) => handler(event.serverHostname));
  return () => sub.remove();
}
