// Veil — Grid Pattern Lock
// Real, deterministic security: a 3x3 grid of dots. The pattern is the ordered
// sequence of dots the gesture connects. Matching is EXACT — same dots, same
// order. No fuzzy freeform shape matching that would happily accept any stroke.
//
// This replaces the old position/scale-independent stroke scorer, which scored
// unrelated shapes above its pass threshold and effectively accepted anything.

export const GRID = 3;            // 3x3 grid
export const MIN_DOTS = 4;        // minimum pattern length (security floor)

// ---------- geometry ----------
// Build the 9 dot centers for a canvas of size w×h (CSS px), inset from the edges.
// Each dot carries its hit radius `r` so hit-detection is size-aware.
export function gridPositions(w, h, inset = 0.16) {
  const pad = Math.min(w, h) * inset;
  const gw = Math.max(1, w - pad * 2);
  const gh = Math.max(1, h - pad * 2);
  const cols = GRID, rows = GRID;
  const r = Math.max(18, Math.min(w, h) * 0.055);
  const pos = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      pos.push({
        x: pad + (gw * (col + 0.5) / cols),
        y: pad + (gh * (row + 0.5) / rows),
        idx: row * cols + col,
        r,
      });
    }
  }
  return pos;
}

// distance from point (px,py) to the segment (ax,ay)-(bx,by)
export function segDist(ax, ay, bx, by, px, py) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

// Given a stroke (array of {x,y}) and grid dots, return the ordered, de-duplicated
// sequence of dot indices crossed — Android-style. A dot activates when the
// segment from the last activated anchor (start point or last dot hit) to the
// current pointer passes within the dot's radius.
export function dotSequence(stroke, grid) {
  const seq = [];
  if (!stroke || stroke.length < 2 || !grid) return seq;
  let ax = stroke[0].x, ay = stroke[0].y;
  for (let i = 1; i < stroke.length; i++) {
    const bx = stroke[i].x, by = stroke[i].y;
    for (const d of grid) {
      if (seq.includes(d.idx)) continue;
      if (segDist(ax, ay, bx, by, d.x, d.y) <= d.r) {
        seq.push(d.idx);
        ax = d.x; ay = d.y; // continue from the dot (Android behavior)
      }
    }
  }
  return seq;
}

// ---------- pattern model ----------
// A stored pattern is just the ordered dot sequence. Real security lives in the
// exact match, not in a loose tolerance.
export function validPattern(seq) {
  if (!Array.isArray(seq) || seq.length < MIN_DOTS) return false;
  return new Set(seq).size === seq.length; // no repeated dots
}

export function buildPattern(seq) {
  if (!validPattern(seq)) return null;
  return { dots: seq.slice(), createdAt: Date.now() };
}

// EXACT match: same length, same order, same dots. Anything else is a reject.
export function matchPattern(drawnSeq, pattern) {
  if (!pattern || !Array.isArray(pattern.dots)) return false;
  if (!Array.isArray(drawnSeq) || drawnSeq.length !== pattern.dots.length) return false;
  for (let i = 0; i < drawnSeq.length; i++) {
    if (drawnSeq[i] !== pattern.dots[i]) return false;
  }
  return true;
}

// compatibility aliases (kept so imports don't break; grid matching is exact)
export const matches = matchPattern;
export function matchScore(drawnSeq, pattern) {
  return matchPattern(drawnSeq, pattern) ? 1 : 0;
}

// quick self-test harness (dev only)
export function selfTest() {
  const grid = gridPositions(400, 800);
  const p = buildPattern([0, 1, 2, 5, 8]); // top row → middle → bottom-right
  const same = dotSequence([{ x: grid[0].x, y: grid[0].y }, { x: grid[1].x, y: grid[1].y }, { x: grid[2].x, y: grid[2].y }, { x: grid[5].x, y: grid[5].y }, { x: grid[8].x, y: grid[8].y }], grid);
  const diff = dotSequence([{ x: grid[0].x, y: grid[0].y }, { x: grid[3].x, y: grid[3].y }, { x: grid[6].x, y: grid[6].y }], grid);
  return {
    same, diff,
    sameMatch: matchPattern(same, p),
    diffMatch: matchPattern(diff, p),
    ok: matchPattern(same, p) && !matchPattern(diff, p),
  };
}
