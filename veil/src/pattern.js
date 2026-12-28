// Veil — Pattern Matcher
// Position- & scale-independent stroke matching.
// Normalizes a stroke against its own bounding box, resamples to N equidistant
// points ($1-style), then scores candidates with a blend of:
//   1. Golden-section-search rotated $1 matching (handles small drawing angle drift)
//   2. Directional-vector cosine similarity (chord sequence, order-sensitive)
// The score is 1 - weighted error; compare against user tolerance.
// Pure math — no DOM, no touch, no storage. Unit-verifiable.

const N = 48;               // resample points per stroke
const SIZE = 220;           // normalize box edge
const ROTATE_RANGE = 0.35;  // ~20deg golden-section search window
const ANGLE_PRECISION = 0.05;

// ---------- preprocessing ----------
export function resample(points, n = N) {
  if (!points || points.length < 2) return null;
  const pts = points.map(p => ({ x: p.x, y: p.y, t: p.t || 0 }));
  let total = 0;
  const seg = [];
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    seg.push(d); total += d;
  }
  if (total < 1e-3) return null; // degenerate tap, not a stroke
  const interval = total / (n - 1);
  const out = [{ x: pts[0].x, y: pts[0].y }];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    let d = seg[i - 1];
    if (d === 0) continue;
    let q = pts[i - 1];
    while (d >= interval - acc) {
      const ratio = (interval - acc) / d;
      q = { x: q.x + ratio * (pts[i].x - q.x), y: q.y + ratio * (pts[i].y - q.y) };
      out.push({ x: q.x, y: q.y });
      acc = 0;
      d = Math.hypot(pts[i].x - q.x, pts[i].y - q.y);
      if (out.length === n - 1) break;
    }
    acc += d;
    if (out.length >= n) break;
  }
  while (out.length < n) out.push({ ...out[out.length - 1] });
  return out.slice(0, n);
}

export function boundingBox(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

// scale to SIZE box, translate centroid to origin — makes match position/scale independent
export function normalize(points) {
  const rs = resample(points);
  if (!rs) return null;
  const bb = boundingBox(rs);
  const size = Math.max(bb.w, bb.h) || 1;
  let cx = 0, cy = 0;
  const scaled = rs.map(p => {
    const x = (p.x - bb.minX) / size * SIZE;
    const y = (p.y - bb.minY) / size * SIZE;
    cx += x; cy += y;
    return { x, y };
  });
  cx /= scaled.length; cy /= scaled.length;
  return scaled.map(p => ({ x: p.x - cx, y: p.y - cy }));
}

export function centroid(points) {
  let x = 0, y = 0;
  for (const p of points) { x += p.x; y += p.y; }
  return { x: x / points.length, y: y / points.length };
}

export function rotateBy(points, rad) {
  const c = centroid(points);
  const cos = Math.cos(rad), sin = Math.sin(rad);
  return points.map(p => ({
    x: (p.x - c.x) * cos - (p.y - c.y) * sin + c.x,
    y: (p.x - c.x) * sin + (p.y - c.y) * cos + c.y
  }));
}

function pathLength(pts) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return l;
}

function indicativeAngle(pts) {
  const c = centroid(pts);
  return Math.atan2(c.y - pts[0].y, c.x - pts[0].x);
}

function distanceAtBestAngle(points, template, a, b, threshold) {
  let x1 = 0.618033988749895 * a + 0.381966011250105 * b;
  let f1 = pathDistance(rotateBy(points, x1), template);
  let x2 = 0.381966011250105 * a + 0.618033988749895 * b;
  let f2 = pathDistance(rotateBy(points, x2), template);
  while (Math.abs(b - a) > threshold) {
    if (f1 < f2) {
      b = x2; x2 = x1; f2 = f1;
      x1 = 0.618033988749895 * a + 0.381966011250105 * b;
      f1 = pathDistance(rotateBy(points, x1), template);
    } else {
      a = x1; x1 = x2; f1 = f2;
      x2 = 0.381966011250105 * a + 0.618033988749895 * b;
      f2 = pathDistance(rotateBy(points, x2), template);
    }
  }
  return Math.min(f1, f2);
}

function pathDistance(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y);
  return d / a.length;
}

// directional-vector signature: cosine similarity of successive chord vectors.
// captures stroke "flow" (direction sequence) — very robust to scale/position.
function directionScore(a, b) {
  const n = a.length;
  let dot = 0, segs = 0;
  for (let i = 1; i < n; i++) {
    const ax = a[i].x - a[i - 1].x, ay = a[i].y - a[i - 1].y;
    const bx = b[i].x - b[i - 1].x, by = b[i].y - b[i - 1].y;
    const ma = Math.hypot(ax, ay), mb = Math.hypot(bx, by);
    if (ma < 1e-6 || mb < 1e-6) continue;
    dot += (ax * bx + ay * by) / (ma * mb);   // per-segment cosine
    segs++;
  }
  return segs ? Math.max(0, dot / segs) : 0; // 0..1
}

// radial-profile Pearson correlation: distance-from-centroid as you travel the
// stroke, phase-aligned by indicative-angle rotation. Separates convex loops
// (circle vs square) that chord-direction matching alone confuses, and it is
// inherently position- & scale-free.
function radialScore(a, b) {
  const n = a.length;
  const ca = centroid(a), cb = centroid(b);
  const ra = new Array(n), rb = new Array(n);
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) {
    ra[i] = Math.hypot(a[i].x - ca.x, a[i].y - ca.y);
    rb[i] = Math.hypot(b[i].x - cb.x, b[i].y - cb.y);
    ma += ra[i]; mb += rb[i];
  }
  ma /= n; mb /= n;
  if (ma < 1e-6 || mb < 1e-6) return 0;
  let va = 0, vb = 0;
  for (let i = 0; i < n; i++) { const da = ra[i] - ma, db = rb[i] - mb; va += da * da; vb += db * db; }
  va /= n; vb /= n;
  const flatA = va < 1e-4 * ma * ma, flatB = vb < 1e-4 * mb * mb;
  if (flatA && flatB) return Math.min(ma, mb) / Math.max(ma, mb);            // both circular: radius ratio
  if (flatA && vb < 30 * va) return Math.min(ma, mb) / Math.max(ma, mb);    // near-flat pair
  if (flatB && va < 30 * vb) return Math.min(ma, mb) / Math.max(ma, mb);
  if (flatA || flatB) return 0.05;                                          // flat vs genuinely varying
  let cov = 0;
  for (let i = 0; i < n; i++) cov += (ra[i] - ma) * (rb[i] - mb);
  cov /= n;
  const corr = cov / Math.sqrt(va * vb);
  return Math.max(0, Math.min(1, corr));
}

// build a stored template from a captured stroke
export function buildTemplate(points) {
  const norm = normalize(points);
  if (!norm) return null;
  return { points: norm, capturedAt: Date.now() };
}

// match score in 0..1 (1 = perfect)
export function matchScore(rawPoints, template, tolerance = 0.36) {
  if (!rawPoints || !template || !template.points) return 0;
  const norm = normalize(rawPoints);
  if (!norm) return 0;
  const tmpl = template.points;

  // 1) $1-style with golden-section rotation search
  const rot = -indicativeAngle(norm);
  const rotated = rotateBy(norm, rot);
  const tmplRot = rotateBy(tmpl, -indicativeAngle(tmpl));
  const d = distanceAtBestAngle(rotated, tmplRot, -ROTATE_RANGE, ROTATE_RANGE, ANGLE_PRECISION);
  const sizeScore = Math.max(0, 1 - d / (0.5 * Math.sqrt(SIZE * SIZE + SIZE * SIZE)));

  // 2) directional flow similarity (raw + rotation-aligned)
  const dir = Math.max(directionScore(norm, tmpl), directionScore(rotated, tmplRot));

  // 3) radial-profile correlation (separates convex loops)
  const rad = Math.max(radialScore(rotated, tmplRot), radialScore(norm, tmpl));

  // weighted blend — geometry + flow + radial silhouette
  const score = Math.max(0, Math.min(1, 0.38 * sizeScore + 0.24 * dir + 0.38 * rad));

  // tolerance: user-configured pass threshold on the 0..1 score
  return score;
}

// boolean convenience used by the lock layer
export function matches(rawPoints, template, tolerance = 0.36) {
  return matchScore(rawPoints, template, tolerance) >= (1 - tolerance);
}

// quick self-test harness (runs in dev only)
export function selfTest() {
  const mk = (fn) => Array.from({ length: 40 }, (_, i) => fn(i));
  // L shape
  const L1 = mk(i => i < 20 ? { x: 100 + i * 4, y: 100 } : { x: 180, y: 100 + (i - 19) * 4 });
  const L2 = mk(i => i < 20 ? { x: 400 + i * 2, y: 500 + i * 0.1 } : { x: 440, y: 502 + (i - 19) * 2.2 }); // translated + scaled + slight drift
  // totally different: circle
  const C = mk(i => ({ x: 200 + 60 * Math.cos(i / 40 * 2 * Math.PI), y: 200 + 60 * Math.sin(i / 40 * 2 * Math.PI) }));
  const t = buildTemplate(L1);
  const sSame = matchScore(L2, t);
  const sDiff = matchScore(C, t);
  return { same: sSame, diff: sDiff, ok: sSame > 0.75 && sDiff < 0.45 };
}
