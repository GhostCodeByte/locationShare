/**
 * A deliberately reduced OpenStreetMap style (OpenMapTiles schema).
 *
 * Only the layers that matter for "where are we and how do we get there" are
 * drawn: water, rough vegetation, buildings, roads, tracks, foot- and cycle
 * paths, coarse boundaries and place names. Restaurants, shops, opening hours
 * and the rest of the POI zoo are intentionally absent - they cost tiles,
 * battery and screen clarity and add nothing here.
 *
 * No Google/Apple/Mapbox service is contacted. The default tile source is a
 * free OSM vector host and can be replaced with your own in Settings.
 */

export const DEFAULT_TILE_SOURCE = 'https://tiles.openfreemap.org/planet';

export interface StyleOptions {
  dark: boolean;
  /** TileJSON URL of an OpenMapTiles-compatible vector source. */
  tileSource?: string;
  /** Local mbtiles/offline pack override, e.g. mbtiles:///data/de.mbtiles */
  localSource?: string | null;
}

interface Palette {
  background: string;
  water: string;
  green: string;
  building: string;
  road: string;
  roadCasing: string;
  path: string;
  boundary: string;
  label: string;
  labelHalo: string;
}

const LIGHT: Palette = {
  background: '#f3f1ec',
  water: '#a7cbe3',
  green: '#d7e4c8',
  building: '#e0dcd3',
  road: '#ffffff',
  roadCasing: '#d6d2c8',
  path: '#c2a37a',
  boundary: '#9a94a8',
  label: '#3b4048',
  labelHalo: '#ffffffcc',
};

const DARK: Palette = {
  background: '#14171d',
  water: '#16303f',
  green: '#1a2620',
  building: '#1e232c',
  road: '#39414e',
  roadCasing: '#232935',
  path: '#4a4034',
  boundary: '#4a4557',
  label: '#c8ced8',
  labelHalo: '#0e1117cc',
};

export function buildMapStyle(options: StyleOptions): object {
  const p = options.dark ? DARK : LIGHT;
  const source = options.localSource
    ? { type: 'vector', url: options.localSource }
    : { type: 'vector', url: options.tileSource ?? DEFAULT_TILE_SOURCE };

  const roadWidth = (base: number) => ({
    base: 1.4,
    stops: [
      [6, base * 0.4],
      [12, base],
      [18, base * 6],
    ],
  });

  return {
    version: 8,
    name: 'LocationShare Minimal',
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { openmaptiles: source },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': p.background } },

      // --- water -------------------------------------------------------
      {
        id: 'water',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        paint: { 'fill-color': p.water },
      },
      {
        id: 'waterway',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'waterway',
        paint: { 'line-color': p.water, 'line-width': roadWidth(0.8) },
      },

      // --- coarse vegetation / parks ------------------------------------
      {
        id: 'green',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['in', 'class', 'wood', 'grass', 'park', 'farmland'],
        paint: { 'fill-color': p.green, 'fill-opacity': 0.8 },
      },
      {
        id: 'park',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'park',
        paint: { 'fill-color': p.green, 'fill-opacity': 0.5 },
      },

      // --- buildings ------------------------------------------------------
      {
        id: 'building',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 13,
        paint: { 'fill-color': p.building },
      },

      // --- paths, cycleways, tracks ----------------------------------------
      {
        id: 'path',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['in', 'class', 'path', 'track'],
        minzoom: 13,
        paint: { 'line-color': p.path, 'line-width': roadWidth(0.6), 'line-dasharray': [2, 2] },
      },

      // --- roads -------------------------------------------------------------
      {
        id: 'road-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'],
        paint: { 'line-color': p.roadCasing, 'line-width': roadWidth(2.6) },
      },
      {
        id: 'road-minor',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['in', 'class', 'minor', 'service'],
        minzoom: 12,
        paint: { 'line-color': p.road, 'line-width': roadWidth(1.2) },
      },
      {
        id: 'road-major',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary', 'tertiary'],
        paint: { 'line-color': p.road, 'line-width': roadWidth(2.0) },
      },

      // --- boundaries ---------------------------------------------------------
      {
        id: 'boundary',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        filter: ['<=', 'admin_level', 4],
        paint: { 'line-color': p.boundary, 'line-width': 1, 'line-dasharray': [3, 2] },
      },

      // --- labels ---------------------------------------------------------------
      {
        id: 'place-label',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        filter: ['in', 'class', 'city', 'town', 'village', 'suburb'],
        layout: {
          'text-field': '{name}',
          'text-font': ['Noto Sans Regular'],
          'text-size': { stops: [[6, 11], [12, 15]] },
          'text-max-width': 8,
        },
        paint: { 'text-color': p.label, 'text-halo-color': p.labelHalo, 'text-halo-width': 1.2 },
      },
      {
        id: 'road-label',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation_name',
        minzoom: 14,
        layout: {
          'text-field': '{name}',
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
          'symbol-placement': 'line',
        },
        paint: { 'text-color': p.label, 'text-halo-color': p.labelHalo, 'text-halo-width': 1 },
      },
    ],
  };
}
