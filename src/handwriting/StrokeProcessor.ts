import { BoundingBox, Stroke, StrokePoint } from '../types/math';

export function computeBoundingBox(points: StrokePoint[]): BoundingBox {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0, cx: 0, cy: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width,
    height,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

export function mergeBoundingBoxes(boxes: BoundingBox[]): BoundingBox {
  if (boxes.length === 0) return computeBoundingBox([]);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

/**
 * Ramer-Douglas-Peucker polyline simplification to eliminate touch/stylus noise.
 */
export function rdpSimplify(points: StrokePoint[], epsilon = 1.6): StrokePoint[] {
  if (points.length <= 2) return points;

  let maxDist = 0;
  let index = 0;
  const start = points[0];
  const end = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistance(points[i], start, end);
    if (d > maxDist) {
      index = i;
      maxDist = d;
    }
  }

  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, index + 1), epsilon);
    const right = rdpSimplify(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [start, end];
}

function perpendicularDistance(p: StrokePoint, a: StrokePoint, b: StrokePoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

/**
 * Centripetal Catmull-Rom spline interpolation for smooth pressure-sensitive ink curves.
 */
export function catmullRomSmooth(points: StrokePoint[], subdivisions = 4): StrokePoint[] {
  if (points.length <= 2) return points;
  const out: StrokePoint[] = [];

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    out.push(p1);
    for (let s = 1; s < subdivisions; s++) {
      const t = s / subdivisions;
      const t2 = t * t;
      const t3 = t2 * t;

      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
      const pressure = p1.pressure + (p2.pressure - p1.pressure) * t;
      const time = p1.t + (p2.t - p1.t) * t;
      out.push({ x, y, pressure, t: time });
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

export function createStroke(id: string, rawPoints: StrokePoint[]): Stroke {
  const simplified = rdpSimplify(rawPoints, 1.4);
  const smoothed = catmullRomSmooth(simplified, 3);
  const bbox = computeBoundingBox(rawPoints);
  return { id, points: rawPoints, smoothed, bbox };
}

export function strokePathLength(points: StrokePoint[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return len;
}

/**
 * Detects a natural scratch-out / scribble-to-erase gesture:
 * High path length relative to bounding box diagonal + >= 4 sharp direction reversals + overlaps existing strokes.
 */
export function detectScratchOutErase(candidate: Stroke, existing: Stroke[]): string[] {
  if (existing.length === 0 || candidate.points.length < 12) return [];
  const diag = Math.hypot(candidate.bbox.width, candidate.bbox.height);
  if (diag < 25) return [];

  const pathLen = strokePathLength(candidate.points);
  // A scribble covers > 3.4x its bounding-box diagonal and reverses direction repeatedly
  if (pathLen < diag * 3.4) return [];

  const simplified = rdpSimplify(candidate.points, 5);
  let reversals = 0;
  for (let i = 1; i < simplified.length - 1; i++) {
    const v1x = simplified[i].x - simplified[i - 1].x;
    const v1y = simplified[i].y - simplified[i - 1].y;
    const v2x = simplified[i + 1].x - simplified[i].x;
    const v2y = simplified[i + 1].y - simplified[i].y;
    const dot = v1x * v2x + v1y * v2y;
    const mag = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
    if (mag > 0 && dot / mag < -0.35) {
      reversals++;
    }
  }

  if (reversals < 4) return [];

  // Find all existing strokes whose bounding box overlaps the scribble box
  const pad = 12;
  const erasedIds: string[] = [];
  for (const st of existing) {
    const overlapX = st.bbox.maxX >= candidate.bbox.minX - pad && st.bbox.minX <= candidate.bbox.maxX + pad;
    const overlapY = st.bbox.maxY >= candidate.bbox.minY - pad && st.bbox.minY <= candidate.bbox.maxY + pad;
    if (overlapX && overlapY) {
      erasedIds.push(st.id);
    }
  }
  return erasedIds;
}
