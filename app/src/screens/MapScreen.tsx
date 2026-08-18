import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import MapLibreGL from '@maplibre/maplibre-react-native';
import { boundsOf, circlePolygon, padBounds, simplifyTrack, type LocationFix } from '@locshare/protocol';
import { useStore } from '../state/store';
import { useTheme } from '../app/theme';
import { buildMapStyle } from '../maps/style';
import { getFixes } from '../storage/db';
import { Button } from '../components/ui';
import { LocationActions } from '../components/LocationActions';
import { StatusBanner } from '../components/StatusBanner';

type CameraRef = React.ComponentRef<typeof MapLibreGL.Camera>;

const ROUTE_WINDOW_MS = 12 * 60 * 60 * 1000;

export function MapScreen() {
  const t = useTheme();
  const settings = useStore((s) => s.settings);
  const partner = useStore((s) => s.partner);
  const ownFix = useStore((s) => s.ownFix);
  const geofences = useStore((s) => s.geofences);
  const sendNow = useStore((s) => s.sendNow);

  const cameraRef = useRef<CameraRef>(null);
  const [ownRoute, setOwnRoute] = useState<LocationFix[]>([]);
  const [partnerRoute, setPartnerRoute] = useState<LocationFix[]>([]);
  const [selected, setSelected] = useState<{ fix: LocationFix; label: string } | null>(null);
  const [sending, setSending] = useState(false);

  const mapStyle = useMemo(() => JSON.stringify(buildMapStyle({ dark: t.dark })), [t.dark]);

  const reloadRoutes = useCallback(async () => {
    const from = Date.now() - ROUTE_WINDOW_MS;
    const [mine, theirs] = await Promise.all([
      getFixes('me', from, Date.now()),
      getFixes('partner', from, Date.now()),
    ]);
    setOwnRoute(simplifyTrack(mine, 15));
    setPartnerRoute(simplifyTrack(theirs, 15));
  }, []);

  useEffect(() => {
    void reloadRoutes();
  }, [reloadRoutes, ownFix, partner.lastFix]);

  const centerOn = useCallback((fix: LocationFix | null) => {
    if (!fix) return;
    cameraRef.current?.setCamera({ centerCoordinate: [fix.lon, fix.lat], zoomLevel: 15, animationDuration: 600 });
  }, []);

  const showBoth = useCallback(() => {
    const points = [ownFix, partner.lastFix].filter(Boolean) as LocationFix[];
    if (points.length === 0) return;
    if (points.length === 1) return centerOn(points[0]!);
    const b = padBounds(boundsOf(points)!, 0.35);
    cameraRef.current?.fitBounds([b.minLon, b.minLat], [b.maxLon, b.maxLat], 60, 700);
  }, [ownFix, partner.lastFix, centerOn]);

  const handleSendNow = useCallback(async () => {
    setSending(true);
    const res = await sendNow();
    setSending(false);
    if (!res.ok) Alert.alert('Nicht gesendet', res.reason ?? 'Unbekannter Fehler');
  }, [sendNow]);

  const lineOf = (fixes: LocationFix[]) => ({
    type: 'Feature' as const,
    properties: {},
    geometry: { type: 'LineString' as const, coordinates: fixes.map((f) => [f.lon, f.lat]) },
  });

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <MapLibreGL.MapView
        style={StyleSheet.absoluteFill}
        mapStyle={mapStyle}
        logoEnabled={false}
        attributionPosition={{ bottom: 8, left: 8 }}
        compassEnabled
        onPress={() => setSelected(null)}
      >
        <MapLibreGL.Camera ref={cameraRef} defaultSettings={{ zoomLevel: 12 }} />

        {/* Geofences - drawn from local data only. */}
        {geofences
          .filter((g) => g.enabled)
          .map((g) => (
            <MapLibreGL.ShapeSource
              key={g.id}
              id={`fence-${g.id}`}
              shape={{
                type: 'Feature',
                properties: {},
                geometry: { type: 'Polygon', coordinates: [circlePolygon(g)] },
              }}
            >
              <MapLibreGL.FillLayer id={`fence-fill-${g.id}`} style={{ fillColor: g.color, fillOpacity: 0.15 }} />
              <MapLibreGL.LineLayer id={`fence-line-${g.id}`} style={{ lineColor: g.color, lineWidth: 2 }} />
            </MapLibreGL.ShapeSource>
          ))}

        {ownRoute.length > 1 && (
          <MapLibreGL.ShapeSource id="own-route" shape={lineOf(ownRoute)}>
            <MapLibreGL.LineLayer
              id="own-route-line"
              style={{ lineColor: settings.colors.meRoute, lineWidth: 4, lineOpacity: 0.75, lineCap: 'round' }}
            />
          </MapLibreGL.ShapeSource>
        )}

        {partnerRoute.length > 1 && (
          <MapLibreGL.ShapeSource id="partner-route" shape={lineOf(partnerRoute)}>
            <MapLibreGL.LineLayer
              id="partner-route-line"
              style={{ lineColor: settings.colors.partnerRoute, lineWidth: 4, lineOpacity: 0.75, lineCap: 'round' }}
            />
          </MapLibreGL.ShapeSource>
        )}

        {ownFix && (
          <MapLibreGL.MarkerView id="me" coordinate={[ownFix.lon, ownFix.lat]}>
            <Pressable onPress={() => setSelected({ fix: ownFix, label: 'Mein Standort' })}>
              <Dot color={settings.colors.me} />
            </Pressable>
          </MapLibreGL.MarkerView>
        )}

        {partner.lastFix && (
          <MapLibreGL.MarkerView id="partner" coordinate={[partner.lastFix.lon, partner.lastFix.lat]}>
            <Pressable onPress={() => setSelected({ fix: partner.lastFix!, label: 'Partner' })}>
              <Dot color={settings.colors.partner} />
            </Pressable>
          </MapLibreGL.MarkerView>
        )}
      </MapLibreGL.MapView>

      <StatusBanner />

      <View style={[styles.controls, { backgroundColor: t.card, borderColor: t.border }]}>
        <ControlButton label="Ich" color={settings.colors.me} onPress={() => centerOn(ownFix)} />
        <ControlButton label="Partner" color={settings.colors.partner} onPress={() => centerOn(partner.lastFix)} />
        <ControlButton label="Beide" color={t.textMuted} onPress={showBoth} />
      </View>

      <View style={styles.sendNow}>
        <Button title="Standort jetzt senden" onPress={handleSendNow} busy={sending} />
      </View>

      {selected && (
        <LocationActions
          fix={selected.fix}
          label={selected.label}
          onClose={() => setSelected(null)}
        />
      )}
    </View>
  );
}

function Dot({ color }: { color: string }) {
  return (
    <View
      style={{
        width: 22,
        height: 22,
        borderRadius: 11,
        backgroundColor: color,
        borderWidth: 3,
        borderColor: '#ffffff',
        shadowColor: '#000',
        shadowOpacity: 0.3,
        shadowRadius: 3,
        elevation: 4,
      }}
    />
  );
}

function ControlButton({ label, color, onPress }: { label: string; color: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.control, { opacity: pressed ? 0.6 : 1 }]}>
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} />
      <Text style={{ color: t.text, fontSize: 13, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  controls: {
    position: 'absolute',
    right: 12,
    bottom: 96,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 10,
    gap: 10,
  },
  control: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  sendNow: { position: 'absolute', left: 16, right: 16, bottom: 24 },
});
