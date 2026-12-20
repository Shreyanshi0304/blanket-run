import { useMemo } from 'react';
import { ACTIVE, qtyText } from '../lib.js';

// A schematic map of the night: collection points, shelters and every run
// between them, drawn from lat/lng with no map tiles (works offline, no API key).
const W = 420;
const H = 300;
const PAD = 32;
const CHAR_W = 6.2;
const LABEL_H = 13;

function makeProjection(places) {
  const lat0 = places.reduce((a, p) => a + p.lat, 0) / places.length;
  const kx = Math.cos((lat0 * Math.PI) / 180);
  const xs = places.map((p) => p.lng * kx);
  const ys = places.map((p) => -p.lat);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX || 0.01;
  const spanY = Math.max(...ys) - minY || 0.01;
  const scale = Math.min((W - 2 * PAD) / spanX, (H - 2 * PAD) / spanY);
  const ox = (W - spanX * scale) / 2;
  const oy = (H - spanY * scale) / 2;
  return { project: (p) => [ox + (p.lng * kx - minX) * scale, oy + (-p.lat - minY) * scale], pxPerKm: scale / 111.32 };
}

const area = (a, b) =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

// Put each label beside its marker where it collides least with markers and other labels.
function placeLabels(nodes) {
  const markers = nodes.map((n) => ({ x0: n.x - n.r, y0: n.y - n.r, x1: n.x + n.r, y1: n.y + n.r }));
  const placed = [];
  return nodes.map((n) => {
    const w = n.text.length * CHAR_W;
    const gap = n.r + 4;
    const cands = [
      { anchor: 'start', x: n.x + gap, y: n.y + 4, box: { x0: n.x + gap, y0: n.y - 7, x1: n.x + gap + w, y1: n.y + 7 } },
      { anchor: 'end', x: n.x - gap, y: n.y + 4, box: { x0: n.x - gap - w, y0: n.y - 7, x1: n.x - gap, y1: n.y + 7 } },
      { anchor: 'middle', x: n.x, y: n.y - gap - 2, box: { x0: n.x - w / 2, y0: n.y - gap - LABEL_H, x1: n.x + w / 2, y1: n.y - gap } },
      { anchor: 'middle', x: n.x, y: n.y + gap + 10, box: { x0: n.x - w / 2, y0: n.y + gap, x1: n.x + w / 2, y1: n.y + gap + LABEL_H } },
    ];
    let best = cands[0];
    let bestCost = Infinity;
    for (const c of cands) {
      let cost = 0;
      for (const m of markers) cost += area(c.box, m) * 3;
      for (const p of placed) cost += area(c.box, p);
      if (c.box.x0 < 2 || c.box.x1 > W - 2 || c.box.y0 < 2 || c.box.y1 > H - 2) cost += 1e5;
      if (cost < bestCost) {
        bestCost = cost;
        best = c;
      }
      if (cost === 0) break;
    }
    placed.push(best.box);
    return { ...n, label: best };
  });
}

function segment(from, to, startGap, endGap, offset) {
  const [x1, y1] = from;
  const [x2, y2] = to;
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  const ox = -uy * offset;
  const oy = ux * offset;
  return {
    x1: x1 + ux * startGap + ox,
    y1: y1 + uy * startGap + oy,
    x2: x2 - ux * endGap + ox,
    y2: y2 - uy * endGap + oy,
  };
}

export default function RouteMap({ data, selectedBundles, trayShelterId, highlight, setHighlight, onRun, onPlace }) {
  const model = useMemo(() => {
    const places = [...data.points, ...data.shelters];
    if (!places.length) return null;
    const { project, pxPerKm } = makeProjection(places);
    const pos = {};
    data.points.forEach((p) => (pos[`p:${p.id}`] = project(p)));
    data.shelters.forEach((s) => (pos[`s:${s.id}`] = project(s)));
    const flagged = new Set(data.attention.map((a) => a.claimId));

    const nodes = placeLabels([
      ...data.shelters.map((s) => {
        const over = s.needs.some((n) => n.open < 0);
        const covered = !over && s.needs.length > 0 && s.needs.every((n) => n.open === 0);
        return { kind: 'shelter', id: s.id, name: s.name, text: s.area, x: pos[`s:${s.id}`][0], y: pos[`s:${s.id}`][1], r: 8, state: over ? 'over' : covered ? 'covered' : '' };
      }),
      ...data.points.map((p) => ({ kind: 'point', id: p.id, name: p.name, text: p.area, x: pos[`p:${p.id}`][0], y: pos[`p:${p.id}`][1], r: 8 })),
    ]);

    const groups = {};
    for (const c of data.claims) {
      if (!ACTIVE.includes(c.status) && c.status !== 'delivered') continue;
      for (const pid of c.pointIds) {
        const key = `${pid}>${c.shelterId}`;
        (groups[key] ||= []).push(c);
      }
    }
    const lines = [];
    for (const [key, runs] of Object.entries(groups)) {
      const [pid, sid] = key.split('>');
      if (!pos[`p:${pid}`] || !pos[`s:${sid}`]) continue;
      runs.forEach((c, i) => {
        const kind = flagged.has(c.id) ? 'flagged' : c.status;
        lines.push({
          key: `${c.id}-${pid}`,
          claim: c,
          kind,
          ...segment(pos[`p:${pid}`], pos[`s:${sid}`], 10, 13, (i - (runs.length - 1) / 2) * 5),
        });
      });
    }

    const barKm = [1, 2, 5, 10, 20].find((k) => k * pxPerKm >= 40) ?? 20;
    return { pos, nodes, lines, barKm, barPx: barKm * pxPerKm };
  }, [data]);

  if (!model) return null;
  const { pos, nodes, lines, barKm, barPx } = model;
  const previewPoints = [...new Set(selectedBundles.map((b) => b.pointId))];
  const previewTo = trayShelterId && pos[`s:${trayShelterId}`];
  const shelterName = (id) => data.shelters.find((s) => s.id === id)?.name;

  return (
    <figure className="map">
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Map of collection points, shelters and runs">
        <defs>
          <pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse">
            <path d="M30 0H0V30" fill="none" className="grid-line" />
          </pattern>
          {['claimed', 'picked_up', 'flagged', 'delivered', 'preview'].map((k) => (
            <marker key={k} id={`arw-${k}`} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M0 0L10 5L0 10z" className={`arw ${k}`} />
            </marker>
          ))}
        </defs>
        <rect width={W} height={H} fill="url(#grid)" />

        <g className={highlight ? 'lines dimmed' : 'lines'}>
          {lines.map((l) => (
            <g
              key={l.key}
              className={`ln-g${highlight === l.claim.id ? ' hl' : ''}`}
              onMouseEnter={() => setHighlight(l.claim.id)}
              onMouseLeave={() => setHighlight(null)}
              onClick={() => onRun(l.claim.id)}
            >
              <title>{`${l.claim.volunteer}: ${qtyText(data.itemTypes, l.claim.qtyByType)} to ${shelterName(l.claim.shelterId)}`}</title>
              <line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} className="hit" />
              <line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} className={`ln ${l.kind}`} markerEnd={`url(#arw-${l.kind})`} />
            </g>
          ))}
          {previewTo &&
            previewPoints.map((pid) => {
              const seg = pos[`p:${pid}`] && segment(pos[`p:${pid}`], previewTo, 10, 13, 0);
              return seg ? <line key={`pv-${pid}`} {...seg} className="ln preview" markerEnd="url(#arw-preview)" /> : null;
            })}
        </g>

        {nodes.map((n) => (
          <g
            key={`${n.kind}-${n.id}`}
            className={`place ${n.kind} ${n.state || ''}`}
            role="button"
            tabIndex={0}
            aria-label={`${n.name}. Show on the board`}
            onClick={() => onPlace(n.kind, n.id)}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPlace(n.kind, n.id))}
          >
            <title>{n.name}</title>
            {n.kind === 'shelter' ? (
              <path d={`M${n.x - 7} ${n.y - 1}L${n.x} ${n.y - 8}L${n.x + 7} ${n.y - 1}V${n.y + 7}H${n.x - 7}Z`} className="glyph" />
            ) : (
              <>
                <path d={`M${n.x - 6} ${n.y - 8}h8l4 4v12h-12z`} className="glyph" />
                <circle cx={n.x + 1} cy={n.y - 3.5} r="1.6" className="hole" />
              </>
            )}
            <text x={n.label.x} y={n.label.y} textAnchor={n.label.anchor} className="lbl">
              {n.text}
            </text>
          </g>
        ))}

        <g className="scale" transform={`translate(12 ${H - 14})`}>
          <line x1="0" y1="0" x2={barPx} y2="0" />
          <line x1="0" y1="-3" x2="0" y2="3" />
          <line x1={barPx} y1="-3" x2={barPx} y2="3" />
          <text x={barPx + 5} y="4">
            {barKm} km
          </text>
        </g>
      </svg>
      <figcaption className="map-key">
        <span>
          <svg viewBox="0 0 14 14" aria-hidden="true">
            <path d="M1 1h8l4 4v8H1z" className="k-point" />
          </svg>
          Collection point
        </span>
        <span>
          <svg viewBox="0 0 14 14" aria-hidden="true">
            <path d="M1 7L7 1L13 7V13H1Z" className="k-shelter" />
          </svg>
          Shelter
        </span>
        <span>
          <i className="k-line claimed" />
          Claimed
        </span>
        <span>
          <i className="k-line picked_up" />
          Picked up
        </span>
        <span>
          <i className="k-line flagged" />
          Needs diverting
        </span>
        <span>
          <i className="k-line delivered" />
          Delivered
        </span>
      </figcaption>
    </figure>
  );
}
