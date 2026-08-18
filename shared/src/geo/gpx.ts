import type { LocationFix } from '../protocol/payloads';

function esc(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

const iso = (ts: number) => new Date(ts).toISOString();

/** GPX 1.1 track export. Written locally, never uploaded anywhere. */
export function toGpx(fixes: LocationFix[], opts: { name: string; creator?: string } = { name: 'Track' }): string {
  const points = [...fixes].sort((a, b) => a.ts - b.ts);
  const body = points
    .map((f) => {
      const parts = [`      <trkpt lat="${f.lat.toFixed(7)}" lon="${f.lon.toFixed(7)}">`];
      if (f.alt != null && Number.isFinite(f.alt)) parts.push(`        <ele>${f.alt.toFixed(1)}</ele>`);
      parts.push(`        <time>${iso(f.ts)}</time>`);
      const ext: string[] = [];
      if (f.speed != null) ext.push(`          <speed>${f.speed.toFixed(2)}</speed>`);
      if (f.heading != null) ext.push(`          <course>${f.heading.toFixed(1)}</course>`);
      if (f.acc != null) ext.push(`          <accuracy>${f.acc.toFixed(1)}</accuracy>`);
      if (ext.length) parts.push('        <extensions>', ...ext, '        </extensions>');
      parts.push('      </trkpt>');
      return parts.join('\n');
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="${esc(opts.creator ?? 'LocationShare')}" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${esc(opts.name)}</name>
    <time>${iso(points[0]?.ts ?? Date.now())}</time>
  </metadata>
  <trk>
    <name>${esc(opts.name)}</name>
    <trkseg>
${body}
    </trkseg>
  </trk>
</gpx>
`;
}

/** geo: URI understood by CoMaps, Organic Maps, OsmAnd and most Android apps. */
export function geoUri(lat: number, lon: number, label?: string): string {
  const base = `geo:${lat.toFixed(6)},${lon.toFixed(6)}?z=16`;
  return label ? `${base}&q=${lat.toFixed(6)},${lon.toFixed(6)}(${encodeURIComponent(label)})` : base;
}

export function googleMapsUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lon.toFixed(6)}`;
}

export function appleMapsUrl(lat: number, lon: number, label?: string): string {
  const q = label ? `&q=${encodeURIComponent(label)}` : '';
  return `https://maps.apple.com/?ll=${lat.toFixed(6)},${lon.toFixed(6)}${q}`;
}

export function osmUrl(lat: number, lon: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lon.toFixed(6)}#map=16/${lat.toFixed(5)}/${lon.toFixed(5)}`;
}

export function formatCoordinates(lat: number, lon: number): string {
  return `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
}
