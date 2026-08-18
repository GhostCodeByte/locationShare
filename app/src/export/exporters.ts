import { Alert, Linking, Platform, Share } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import RNFS from 'react-native-fs';
import {
  appleMapsUrl,
  formatCoordinates,
  geoUri,
  googleMapsUrl,
  osmUrl,
  toGpx,
  type LocationFix,
} from '@locshare/protocol';

/**
 * Handing a single position to another app. All of these are explicit,
 * one-off user actions - nothing is shared with a third party in the
 * background.
 */

export async function copyCoordinates(fix: LocationFix): Promise<void> {
  Clipboard.setString(formatCoordinates(fix.lat, fix.lon));
}

async function openUrl(url: string, fallbackLabel: string): Promise<void> {
  const supported = await Linking.canOpenURL(url).catch(() => false);
  if (!supported) {
    Alert.alert('Nicht verfügbar', `${fallbackLabel} ist auf diesem Gerät nicht installiert.`);
    return;
  }
  await Linking.openURL(url);
}

export const openInGoogleMaps = (fix: LocationFix) => openUrl(googleMapsUrl(fix.lat, fix.lon), 'Google Maps');

export const openInAppleMaps = (fix: LocationFix, label?: string) =>
  openUrl(appleMapsUrl(fix.lat, fix.lon, label), 'Apple Maps');

/** geo: URI - CoMaps, Organic Maps, OsmAnd and most other OSM apps accept it. */
export const openInGeoApp = (fix: LocationFix, label?: string) => openUrl(geoUri(fix.lat, fix.lon, label), 'Karten-App');

export const openInOsm = (fix: LocationFix) => openUrl(osmUrl(fix.lat, fix.lon), 'OpenStreetMap');

/**
 * Writes a GPX file into the app's own document directory and opens the system
 * share sheet so the user picks the destination.
 */
export async function exportGpx(fixes: LocationFix[], name: string): Promise<string | null> {
  if (fixes.length === 0) {
    Alert.alert('Nichts zu exportieren', 'Für den gewählten Zeitraum gibt es keine Standortdaten.');
    return null;
  }
  const safeName = name.replace(/[^\w\-]+/g, '_');
  const path = `${RNFS.DocumentDirectoryPath}/${safeName}-${Date.now()}.gpx`;
  await RNFS.writeFile(path, toGpx(fixes, { name }), 'utf8');

  await Share.share(
    Platform.OS === 'ios'
      ? { url: `file://${path}`, title: `${safeName}.gpx` }
      : { message: `file://${path}`, title: `${safeName}.gpx` },
  );
  return path;
}
