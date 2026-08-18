import MapLibreGL from '@maplibre/maplibre-react-native';
import { buildMapStyle } from './style';

/**
 * Offline maps.
 *
 * Two levels, both stored on the device only:
 *
 *  1. A tiny global base pack (z0-5) so the map is never blank - a few MB.
 *  2. Per-country packs the user downloads explicitly. Regions can be added
 *     later by shipping smaller bounding boxes in the same list.
 *
 * Because the style already drops POIs, the packs stay far smaller than a
 * general purpose offline map.
 */

export interface MapRegion {
  id: string;
  name: string;
  bounds: [[number, number], [number, number]]; // [[west, south], [east, north]]
  minZoom: number;
  maxZoom: number;
  /** Rough download size for the UI. */
  approxMb: number;
}

export const GLOBAL_BASE: MapRegion = {
  id: 'global-base',
  name: 'Weltkarte (grob)',
  bounds: [
    [-180, -85],
    [180, 85],
  ],
  minZoom: 0,
  maxZoom: 5,
  approxMb: 12,
};

/** Country packs. Bounding boxes are intentionally generous. */
export const COUNTRY_PACKS: MapRegion[] = [
  { id: 'de', name: 'Deutschland', bounds: [[5.8, 47.2], [15.1, 55.1]], minZoom: 6, maxZoom: 14, approxMb: 480 },
  { id: 'at', name: 'Österreich', bounds: [[9.5, 46.3], [17.2, 49.1]], minZoom: 6, maxZoom: 14, approxMb: 150 },
  { id: 'ch', name: 'Schweiz', bounds: [[5.9, 45.8], [10.5, 47.9]], minZoom: 6, maxZoom: 14, approxMb: 120 },
  { id: 'nl', name: 'Niederlande', bounds: [[3.3, 50.7], [7.3, 53.6]], minZoom: 6, maxZoom: 14, approxMb: 130 },
  { id: 'fr', name: 'Frankreich', bounds: [[-5.2, 41.3], [9.6, 51.1]], minZoom: 6, maxZoom: 13, approxMb: 520 },
  { id: 'it', name: 'Italien', bounds: [[6.6, 35.4], [18.6, 47.1]], minZoom: 6, maxZoom: 13, approxMb: 430 },
  { id: 'es', name: 'Spanien', bounds: [[-9.4, 35.9], [3.4, 43.8]], minZoom: 6, maxZoom: 13, approxMb: 380 },
  { id: 'pl', name: 'Polen', bounds: [[14.1, 49.0], [24.2, 54.9]], minZoom: 6, maxZoom: 13, approxMb: 300 },
  { id: 'gb', name: 'Großbritannien', bounds: [[-8.7, 49.8], [1.8, 60.9]], minZoom: 6, maxZoom: 13, approxMb: 340 },
  { id: 'dk', name: 'Dänemark', bounds: [[8.0, 54.5], [15.2, 57.8]], minZoom: 6, maxZoom: 14, approxMb: 90 },
  { id: 'cz', name: 'Tschechien', bounds: [[12.0, 48.5], [18.9, 51.1]], minZoom: 6, maxZoom: 14, approxMb: 110 },
  { id: 'se', name: 'Schweden', bounds: [[11.0, 55.2], [24.2, 69.1]], minZoom: 6, maxZoom: 13, approxMb: 260 },
];

export interface PackStatus {
  id: string;
  name: string;
  downloaded: boolean;
  percentage: number;
  sizeBytes: number;
  state: 'idle' | 'downloading' | 'complete' | 'error';
}

export type PackProgressHandler = (status: PackStatus) => void;

function styleFor(dark: boolean): string {
  return JSON.stringify(buildMapStyle({ dark }));
}

export async function listDownloadedPacks(): Promise<PackStatus[]> {
  const packs = await MapLibreGL.offlineManager.getPacks();
  return packs.map((pack) => {
    const meta = safeMeta(pack.metadata);
    return {
      id: meta.id ?? pack.name,
      name: meta.name ?? pack.name,
      downloaded: pack.status?.percentage === 100,
      percentage: pack.status?.percentage ?? 0,
      sizeBytes: pack.status?.completedResourceSize ?? 0,
      state: pack.status?.percentage === 100 ? 'complete' : 'downloading',
    };
  });
}

export async function downloadPack(
  region: MapRegion,
  dark: boolean,
  onProgress: PackProgressHandler,
): Promise<void> {
  await MapLibreGL.offlineManager.createPack(
    {
      name: region.id,
      styleURL: styleFor(dark),
      bounds: region.bounds,
      minZoom: region.minZoom,
      maxZoom: region.maxZoom,
      metadata: { id: region.id, name: region.name },
    },
    (_pack, status) => {
      onProgress({
        id: region.id,
        name: region.name,
        downloaded: status.percentage === 100,
        percentage: status.percentage,
        sizeBytes: status.completedResourceSize,
        state: status.percentage === 100 ? 'complete' : 'downloading',
      });
    },
    () => {
      onProgress({
        id: region.id,
        name: region.name,
        downloaded: false,
        percentage: 0,
        sizeBytes: 0,
        state: 'error',
      });
    },
  );
}

export async function deletePack(id: string): Promise<void> {
  await MapLibreGL.offlineManager.deletePack(id);
}

export async function pausePack(id: string): Promise<void> {
  const pack = await MapLibreGL.offlineManager.getPack(id);
  await pack?.pause();
}

export async function resumePack(id: string): Promise<void> {
  const pack = await MapLibreGL.offlineManager.getPack(id);
  await pack?.resume();
}

function safeMeta(metadata: unknown): { id?: string; name?: string } {
  if (typeof metadata === 'string') {
    try {
      return JSON.parse(metadata) as { id?: string; name?: string };
    } catch {
      return {};
    }
  }
  return (metadata as { id?: string; name?: string }) ?? {};
}
