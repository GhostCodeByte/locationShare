import DeviceInfo from 'react-native-device-info';

export interface BatteryStatus {
  level: number | null;
  charging: boolean;
}

let cached: BatteryStatus = { level: null, charging: false };
let lastRead = 0;

/** Cheap, cached battery read - called on every location fix. */
export async function readBattery(maxAgeMs = 60_000): Promise<BatteryStatus> {
  if (Date.now() - lastRead < maxAgeMs) return cached;
  try {
    const [level, state] = await Promise.all([DeviceInfo.getBatteryLevel(), DeviceInfo.getPowerState()]);
    cached = {
      level: level >= 0 ? Math.round(level * 100) : null,
      charging: state.batteryState === 'charging' || state.batteryState === 'full',
    };
    lastRead = Date.now();
  } catch {
    // Battery info is optional; never let it break tracking.
  }
  return cached;
}
