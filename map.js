'use strict';
// The open map shared by the server (collision, zones) and sent to every client (3D scene, minimap).
// Coordinates: x = east/west, y = north (0) to south (H), z = height. One unit is roughly 1 cm-ish of a ~80-unit-tall hero.

const W = 3200, H = 2400;

const rect = (x0, y0, x1, y1, h, kind, id) => ({ t: 'rect', x0, y0, x1, y1, h, kind, id });
const circ = (x, y, r, h, kind) => ({ t: 'circ', x, y, r, h, kind });

function buildMap() {
  const o = [];
  // outer balustrade
  o.push(rect(0, 0, W, 30, 40, 'wall'), rect(0, H - 30, W, H, 40, 'wall'), rect(0, 0, 30, H, 40, 'wall'), rect(W - 30, 0, W, H, 40, 'wall'));
  // palace wall with a gate that opens once the four areas are cleared
  o.push(rect(30, 560, 1440, 600, 170, 'palace'), rect(1760, 560, W - 30, 600, 170, 'palace'));
  o.push(rect(1440, 565, 1760, 595, 150, 'gate', 'gate'));
  // central hall splitting the two northern areas
  o.push(rect(1300, 900, 1900, 1150, 150, 'building'));
  // low balustrades framing the plaza (gaps are the exits)
  o.push(rect(1150, 1560, 1380, 1580, 30, 'rail'), rect(1820, 1560, 2050, 1580, 30, 'rail'));
  o.push(rect(1150, 2180, 1450, 2200, 30, 'rail'), rect(1750, 2180, 2050, 2200, 30, 'rail'));
  // plaza fountain
  o.push(circ(1600, 1880, 75, 30, 'fountain'));
  // avenue of cypress trees heading north from the plaza
  for (let y = 1250; y <= 1500; y += 125) o.push(circ(1470, y, 16, 120, 'tree'), circ(1730, y, 16, 120, 'tree'));
  // River Gate (west): broken colonnade
  for (const [dx, dy] of [[-210, -170], [210, -170], [-210, 170], [210, 170], [0, -240]]) o.push(circ(600 + dx, 1650 + dy, 22, 140, 'column'));
  // Royal Garden (east): trees and hedges
  for (const [dx, dy] of [[-230, -120], [180, -210], [240, 140], [-120, 230], [60, 30]]) o.push(circ(2600 + dx, 1650 + dy, 18, 120, 'tree'));
  o.push(rect(2380, 1880, 2560, 1910, 26, 'hedge'), rect(2700, 1400, 2860, 1430, 26, 'hedge'));
  // Palace Causeway (north-west): a domed belvedere
  for (const [dx, dy] of [[-60, -60], [60, -60], [-60, 60], [60, 60]]) o.push(circ(850 + dx, 950 + dy, 16, 130, 'column'));
  // Fountain Court (north-east): basin and statues
  o.push(circ(2350, 950, 60, 30, 'fountain'));
  for (const [dx, dy] of [[-220, 0], [220, 0], [0, 220]]) o.push(circ(2350 + dx, 950 + dy, 20, 110, 'statue'));
  // Boss hall columns
  for (const x of [1250, 1950]) for (const y of [180, 420]) o.push(circ(x, y, 24, 160, 'column'));

  const zones = [
    { id: 0, name: 'Theed River Gate', x: 600, y: 1650, r: 330, waves: [{ scrapper: 3 }, { scrapper: 2, gunner: 2 }] },
    { id: 1, name: 'Royal Garden Walk', x: 2600, y: 1650, r: 330, waves: [{ gunner: 3 }, { scrapper: 3, gunner: 2 }] },
    { id: 2, name: 'Palace Causeway', x: 850, y: 950, r: 320, waves: [{ scrapper: 3, gunner: 2 }, { brute: 1, scrapper: 2 }] },
    { id: 3, name: 'Fountain Court', x: 2350, y: 950, r: 320, waves: [{ brute: 1, gunner: 3 }, { scrapper: 3, gunner: 2, brute: 1 }] },
    { id: 4, name: 'Sovereign Terrace', x: 1600, y: 300, r: 330, waves: [{ boss: 1 }], boss: true },
  ];
  return { w: W, h: H, obstacles: o, zones, spawn: { x: 1600, y: 2080 } };
}

// push a circle (x, y, r) out of every solid obstacle; returns true if it touched something
function pushOut(ent, r, obstacles, z = 0) {
  let hit = false;
  for (const ob of obstacles) {
    if (ob.off || z > ob.h) continue;
    if (ob.t === 'circ') {
      const dx = ent.x - ob.x, dy = ent.y - ob.y, d = Math.hypot(dx, dy), min = ob.r + r;
      if (d < min) {
        const k = d > 0.001 ? (min - d) / d : 0;
        ent.x += d > 0.001 ? dx * k : min; ent.y += dy * k; hit = true;
      }
    } else {
      const cx = Math.max(ob.x0, Math.min(ent.x, ob.x1)), cy = Math.max(ob.y0, Math.min(ent.y, ob.y1));
      const dx = ent.x - cx, dy = ent.y - cy, d = Math.hypot(dx, dy);
      if (d < r) {
        hit = true;
        if (d > 0.001) { ent.x += (dx / d) * (r - d); ent.y += (dy / d) * (r - d); }
        else {
          // centre is inside the rectangle: leave by the nearest side
          const opts = [[ent.x - ob.x0, -1, 0], [ob.x1 - ent.x, 1, 0], [ent.y - ob.y0, 0, -1], [ob.y1 - ent.y, 0, 1]].sort((a, b) => a[0] - b[0]);
          ent.x += opts[0][1] * (opts[0][0] + r); ent.y += opts[0][2] * (opts[0][0] + r);
        }
      }
    }
  }
  return hit;
}

function pointBlocked(x, y, z, obstacles) {
  for (const ob of obstacles) {
    if (ob.off || z > ob.h) continue;
    if (ob.t === 'circ') { if (Math.hypot(x - ob.x, y - ob.y) < ob.r) return true; }
    else if (x > ob.x0 && x < ob.x1 && y > ob.y0 && y < ob.y1) return true;
  }
  return false;
}

// line of sight at a given height, sampled every 20 units
function clearLine(x0, y0, x1, y1, z, obstacles) {
  const d = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(d / 20));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    if (pointBlocked(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z, obstacles)) return false;
  }
  return true;
}

module.exports = { buildMap, pushOut, pointBlocked, clearLine };
