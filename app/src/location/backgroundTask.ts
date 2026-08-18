import notifee from '@notifee/react-native';
import { Platform } from 'react-native';
import { isPaused } from '@locshare/protocol';
import { getSettings } from '../storage/settings';
import { sync } from '../net/sync';

/**
 * Android foreground service task.
 *
 * notifee keeps the process alive as long as this promise is pending, and the
 * accompanying notification is permanently visible. That visibility is a
 * feature: there is intentionally no way to track in the background silently.
 *
 * The task drains the relay inbox with long polling so a partner update shows
 * up within seconds without waking the radio every few seconds.
 */
if (Platform.OS === 'android') {
  notifee.registerForegroundService(
    () =>
      new Promise<void>(() => {
        void (async () => {
          for (;;) {
            try {
              const settings = getSettings();
              if (settings.partnerDeviceId && settings.server.baseUrl) {
                if (sync.getConnection() !== 'online') await sync.connect();
                await sync.flushOutbox();
                // Long poll; returns early as soon as something arrives.
                await sync.receive(25);
              } else {
                await delay(30_000);
              }
              if (isPaused({ paused: getSettings().paused, pausedUntil: getSettings().pausedUntil })) {
                await delay(60_000);
              }
            } catch {
              await delay(30_000);
            }
          }
        })();
      }),
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
