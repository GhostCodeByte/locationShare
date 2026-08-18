import React from 'react';
import { Text, View } from 'react-native';
import { isPaused } from '@locshare/protocol';
import { useStore } from '../state/store';
import { useTheme } from '../app/theme';

function relative(ts: number | null): string {
  if (ts === null) return 'nie';
  const minutes = Math.round((Date.now() - ts) / 60_000);
  if (minutes < 1) return 'gerade eben';
  if (minutes < 60) return `vor ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `vor ${hours} h`;
  return `vor ${Math.round(hours / 24)} d`;
}

/**
 * Always-visible sharing and connection state. The user must be able to tell
 * at a glance whether their own location is currently being shared.
 */
export function StatusBanner() {
  const t = useTheme();
  const settings = useStore((s) => s.settings);
  const connection = useStore((s) => s.connection);
  const trackerState = useStore((s) => s.trackerState);
  const partner = useStore((s) => s.partner);

  const paused = isPaused({ paused: settings.paused, pausedUntil: settings.pausedUntil });

  const own = paused
    ? { color: t.warning, text: pausedText(settings.pausedUntil) }
    : trackerState === 'no-permission'
      ? { color: t.danger, text: 'Keine Standortberechtigung' }
      : trackerState === 'running'
        ? { color: t.success, text: 'Dein Standort wird geteilt' }
        : { color: t.textMuted, text: 'Standortfreigabe inaktiv' };

  const link =
    connection === 'online'
      ? { color: t.success, text: `Partner: ${partnerText(partner)}` }
      : connection === 'unpaired'
        ? { color: t.warning, text: 'Nicht gekoppelt' }
        : connection === 'connecting'
          ? { color: t.textMuted, text: 'Verbinde…' }
          : connection === 'error'
            ? { color: t.danger, text: 'Serverfehler' }
            : { color: t.danger, text: 'Server nicht erreichbar' };

  return (
    <View
      style={{
        position: 'absolute',
        top: 12,
        left: 12,
        right: 12,
        backgroundColor: t.card,
        borderColor: t.border,
        borderWidth: 1,
        borderRadius: 12,
        padding: 10,
        gap: 6,
      }}
    >
      <Line color={own.color} text={own.text} />
      <Line color={link.color} text={link.text} />
    </View>
  );

  function partnerText(p: typeof partner): string {
    if (p.sharing === 'paused') return `pausiert${p.pausedUntil ? ` bis ${new Date(p.pausedUntil).toLocaleTimeString()}` : ''}`;
    return relative(p.lastSeenAt);
  }
}

function pausedText(until: number | null): string {
  if (until === null) return 'Standortfreigabe pausiert (unbegrenzt)';
  return `Standortfreigabe pausiert bis ${new Date(until).toLocaleTimeString()}`;
}

function Line({ color, text }: { color: string; text: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: color }} />
      <Text style={{ color: t.text, fontSize: 13, flexShrink: 1 }}>{text}</Text>
    </View>
  );
}
