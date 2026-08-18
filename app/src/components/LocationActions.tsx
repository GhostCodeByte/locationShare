import React from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { formatCoordinates, type LocationFix } from '@locshare/protocol';
import { useTheme } from '../app/theme';
import {
  copyCoordinates,
  exportGpx,
  openInAppleMaps,
  openInGeoApp,
  openInGoogleMaps,
  openInOsm,
} from '../export/exporters';

/** Actions for one selected position. Every entry is an explicit user choice. */
export function LocationActions({
  fix,
  label,
  onClose,
}: {
  fix: LocationFix;
  label: string;
  onClose: () => void;
}) {
  const t = useTheme();

  const actions: Array<{ title: string; run: () => void | Promise<unknown> }> = [
    { title: 'Koordinaten kopieren', run: () => copyCoordinates(fix) },
    { title: 'In CoMaps / Organic Maps öffnen', run: () => openInGeoApp(fix, label) },
    { title: 'In OpenStreetMap öffnen', run: () => openInOsm(fix) },
    { title: 'In Google Maps öffnen', run: () => openInGoogleMaps(fix) },
    { title: 'In Apple Maps öffnen', run: () => openInAppleMaps(fix, label) },
    { title: 'Als GPX exportieren', run: () => exportGpx([fix], label) },
  ];

  return (
    <Modal transparent animationType="slide" visible onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: '#00000066' }} onPress={onClose} />
      <View style={{ backgroundColor: t.card, borderTopWidth: 1, borderColor: t.border, padding: 16, gap: 4 }}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '700' }}>{label}</Text>
        <Text selectable style={{ color: t.textMuted, fontSize: 13, marginBottom: 8 }}>
          {formatCoordinates(fix.lat, fix.lon)} · ±{Math.round(fix.acc)} m ·{' '}
          {new Date(fix.ts).toLocaleString()}
        </Text>
        {actions.map((a) => (
          <Pressable
            key={a.title}
            onPress={() => {
              void a.run();
              onClose();
            }}
            style={({ pressed }) => ({
              paddingVertical: 13,
              borderTopWidth: 1,
              borderColor: t.border,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text style={{ color: t.text, fontSize: 15 }}>{a.title}</Text>
          </Pressable>
        ))}
        <Pressable onPress={onClose} style={{ paddingVertical: 14, alignItems: 'center' }}>
          <Text style={{ color: t.accent, fontSize: 15, fontWeight: '600' }}>Schließen</Text>
        </Pressable>
      </View>
    </Modal>
  );
}
