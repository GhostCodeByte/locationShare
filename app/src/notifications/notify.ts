import notifee, { AndroidImportance, AndroidVisibility, AuthorizationStatus } from '@notifee/react-native';
import { Platform } from 'react-native';
import type { GeofenceEvent } from '@locshare/protocol';
import { getSettings } from '../storage/settings';

/**
 * All notifications are local. Nothing is routed through FCM/APNs, so neither
 * Google nor Apple ever learns that a location was received, let alone which.
 */

export const CHANNELS = {
  service: 'sharing-service',
  events: 'geofence-events',
  warnings: 'connection-warnings',
} as const;

export const FOREGROUND_NOTIFICATION_ID = 'sharing-foreground';

export async function initNotifications(): Promise<void> {
  if (Platform.OS === 'android') {
    await notifee.createChannel({
      id: CHANNELS.service,
      name: 'Standortfreigabe aktiv',
      importance: AndroidImportance.LOW,
      // The user must always be able to see that sharing is running.
      visibility: AndroidVisibility.PUBLIC,
    });
    await notifee.createChannel({
      id: CHANNELS.events,
      name: 'Kreis-Ereignisse',
      importance: AndroidImportance.DEFAULT,
    });
    await notifee.createChannel({
      id: CHANNELS.warnings,
      name: 'Verbindungswarnungen',
      importance: AndroidImportance.DEFAULT,
    });
  }
  await notifee.requestPermission();
}

export async function hasNotificationPermission(): Promise<boolean> {
  const s = await notifee.getNotificationSettings();
  return s.authorizationStatus === AuthorizationStatus.AUTHORIZED || s.authorizationStatus === AuthorizationStatus.PROVISIONAL;
}

/**
 * The mandatory, always-visible Android foreground service notification. It is
 * deliberately impossible to hide - there is no covert tracking mode.
 */
export async function showForegroundNotification(text: string): Promise<void> {
  if (Platform.OS !== 'android') return;
  await notifee.displayNotification({
    id: FOREGROUND_NOTIFICATION_ID,
    title: 'Standort wird geteilt',
    body: text,
    android: {
      channelId: CHANNELS.service,
      asForegroundService: true,
      ongoing: true,
      onlyAlertOnce: true,
      smallIcon: 'ic_stat_location',
      visibility: AndroidVisibility.PUBLIC,
      pressAction: { id: 'default', launchActivity: 'default' },
    },
  });
}

export async function hideForegroundNotification(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await notifee.stopForegroundService();
  await notifee.cancelNotification(FOREGROUND_NOTIFICATION_ID);
}

/** Privacy mode hides the place name on the lock screen. */
function eventBody(event: GeofenceEvent): string {
  const who = event.subject === 'me' ? 'Du' : 'Partner';
  const verb = event.type === 'enter' ? 'ist angekommen bei' : 'hat verlassen';
  if (getSettings().privacyNotifications) {
    return `${who}: Kreis-Ereignis`;
  }
  return `${who} ${event.subject === 'me' ? (event.type === 'enter' ? 'bist angekommen bei' : 'hast verlassen') : verb} ${event.name}`;
}

export async function notifyGeofenceEvent(event: GeofenceEvent): Promise<void> {
  const privacy = getSettings().privacyNotifications;
  await notifee.displayNotification({
    title: privacy ? 'Kreis-Ereignis' : event.type === 'enter' ? `Angekommen: ${event.name}` : `Verlassen: ${event.name}`,
    body: eventBody(event),
    android: {
      channelId: CHANNELS.events,
      smallIcon: 'ic_stat_location',
      visibility: privacy ? AndroidVisibility.PRIVATE : AndroidVisibility.PUBLIC,
      pressAction: { id: 'default', launchActivity: 'default' },
    },
    ios: privacy ? { interruptionLevel: 'passive' } : undefined,
  });
}

async function warn(id: string, title: string, body: string): Promise<void> {
  await notifee.displayNotification({
    id,
    title,
    body,
    android: {
      channelId: CHANNELS.warnings,
      smallIcon: 'ic_stat_location',
      pressAction: { id: 'default', launchActivity: 'default' },
    },
  });
}

export const notifyPartnerOffline = (minutes: number) =>
  warn('partner-offline', 'Partner offline', `Seit ${minutes} Minuten kein Standort empfangen.`);

export const notifyServerUnreachable = () =>
  warn('server-unreachable', 'Server nicht erreichbar', 'Standorte werden lokal zwischengespeichert.');

export const notifySharingPaused = (until: number | null) =>
  warn(
    'sharing-paused',
    'Standortfreigabe pausiert',
    until ? `Bis ${new Date(until).toLocaleTimeString()}.` : 'Bis auf Weiteres.',
  );

export const notifyPartnerPaused = () =>
  warn('partner-paused', 'Partner hat pausiert', 'Der Partner teilt seinen Standort gerade bewusst nicht.');

export const clearWarning = (id: string) => notifee.cancelNotification(id);
