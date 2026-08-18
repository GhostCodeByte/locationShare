import { PermissionsAndroid, Platform } from 'react-native';
import Geolocation from 'react-native-geolocation-service';

export type PermissionLevel = 'denied' | 'foreground' | 'background';

/**
 * Android 10+ requires the background permission to be requested *separately*
 * and only after the foreground one has been granted. iOS uses the
 * "always" authorization for the same purpose.
 */
export async function requestForegroundPermission(): Promise<boolean> {
  if (Platform.OS === 'ios') {
    const status = await Geolocation.requestAuthorization('whenInUse');
    return status === 'granted';
  }
  const granted = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
  ]);
  return granted['android.permission.ACCESS_FINE_LOCATION'] === PermissionsAndroid.RESULTS.GRANTED;
}

export async function requestBackgroundPermission(): Promise<boolean> {
  if (Platform.OS === 'ios') {
    const status = await Geolocation.requestAuthorization('always');
    return status === 'granted';
  }
  if (Number(Platform.Version) < 29) return true;
  const granted = await PermissionsAndroid.request(
    'android.permission.ACCESS_BACKGROUND_LOCATION' as never,
    {
      title: 'Standort im Hintergrund',
      message:
        'Damit dein Standort auch bei geschlossener App geteilt werden kann, wird die Berechtigung "Immer zulassen" benötigt.',
      buttonPositive: 'Weiter',
    },
  );
  return granted === PermissionsAndroid.RESULTS.GRANTED;
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return true;
  const granted = await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS' as never);
  return granted === PermissionsAndroid.RESULTS.GRANTED;
}

export async function currentPermissionLevel(): Promise<PermissionLevel> {
  if (Platform.OS === 'ios') {
    // react-native-geolocation-service has no query API on iOS; a successful
    // request returns the effective level without prompting twice.
    const status = await Geolocation.requestAuthorization('always');
    if (status === 'granted') return 'background';
    const whenInUse = await Geolocation.requestAuthorization('whenInUse');
    return whenInUse === 'granted' ? 'foreground' : 'denied';
  }
  const fine = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
  if (!fine) return 'denied';
  if (Number(Platform.Version) < 29) return 'background';
  const background = await PermissionsAndroid.check('android.permission.ACCESS_BACKGROUND_LOCATION' as never);
  return background ? 'background' : 'foreground';
}
