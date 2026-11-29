import { BoundingBox, RecognizedGlyph, Stroke, StrokePoint, SymbolCandidate } from '../types/math';
import { mergeBoundingBoxes } from './StrokeProcessor';

interface SymbolTemplate {
  symbol: string;
  latex: string;
  strokes: Array<Array<[number, number]>>; // Normalized 0..1 coordinates
  aspectHint?: 'tall' | 'wide' | 'square' | 'dot';
}

const N_RESAMPLE = 24;

/**
 * Canonical 2D vector templates for offline mathematical symbol recognition.
 */
const TEMPLATES: SymbolTemplate[] = [
  // Digits
  { symbol: '0', latex: '0', strokes: [[[0.5, 0.05], [0.15, 0.25], [0.1, 0.55], [0.2, 0.85], [0.5, 0.95], [0.8, 0.85], [0.9, 0.55], [0.85, 0.25], [0.5, 0.05]]] },
  { symbol: '1', latex: '1', aspectHint: 'tall', strokes: [[[0.5, 0.05], [0.5, 0.95]]] },
  { symbol: '1', latex: '1', aspectHint: 'tall', strokes: [[[0.25, 0.25], [0.5, 0.05], [0.5, 0.95]]] },
  { symbol: '2', latex: '2', strokes: [[[0.15, 0.25], [0.35, 0.05], [0.7, 0.05], [0.85, 0.28], [0.65, 0.55], [0.15, 0.95], [0.9, 0.95]]] },
  { symbol: '3', latex: '3', strokes: [[[0.2, 0.15], [0.6, 0.05], [0.85, 0.22], [0.5, 0.48], [0.85, 0.72], [0.6, 0.95], [0.15, 0.85]]] },
  { symbol: '4', latex: '4', strokes: [[[0.7, 0.05], [0.15, 0.65], [0.9, 0.65]], [[0.7, 0.05], [0.7, 0.95]]] },
  { symbol: '4', latex: '4', strokes: [[[0.2, 0.05], [0.2, 0.55], [0.85, 0.55]], [[0.75, 0.05], [0.75, 0.95]]] },
  { symbol: '5', latex: '5', strokes: [[[0.85, 0.05], [0.25, 0.05], [0.2, 0.45], [0.65, 0.45], [0.88, 0.68], [0.65, 0.95], [0.15, 0.88]]] },
  { symbol: '5', latex: '5', strokes: [[[0.25, 0.05], [0.2, 0.45], [0.65, 0.45], [0.88, 0.68], [0.65, 0.95], [0.15, 0.88]], [[0.25, 0.05], [0.85, 0.05]]] },
  { symbol: '6', latex: '6', strokes: [[[0.7, 0.08], [0.3, 0.25], [0.15, 0.65], [0.35, 0.95], [0.75, 0.9], [0.85, 0.65], [0.6, 0.5], [0.2, 0.62]]] },
  { symbol: '7', latex: '7', strokes: [[[0.15, 0.05], [0.88, 0.05], [0.35, 0.95]]] },
  { symbol: '8', latex: '8', strokes: [[[0.5, 0.48], [0.2, 0.28], [0.35, 0.05], [0.75, 0.08], [0.8, 0.3], [0.5, 0.48], [0.18, 0.72], [0.35, 0.95], [0.75, 0.92], [0.82, 0.7], [0.5, 0.48]]] },
  { symbol: '9', latex: '9', strokes: [[[0.82, 0.3], [0.6, 0.05], [0.25, 0.12], [0.18, 0.4], [0.5, 0.52], [0.82, 0.32], [0.72, 0.95]]] },

  // Operators & punctuation
  { symbol: '+', latex: '+', aspectHint: 'square', strokes: [[[0.5, 0.1], [0.5, 0.9]], [[0.1, 0.5], [0.9, 0.5]]] },
  { symbol: '+', latex: '+', aspectHint: 'square', strokes: [[[0.1, 0.5], [0.9, 0.5]], [[0.5, 0.1], [0.5, 0.9]]] },
  { symbol: '-', latex: '-', aspectHint: 'wide', strokes: [[[0.05, 0.5], [0.95, 0.5]]] },
  { symbol: '=', latex: '=', aspectHint: 'wide', strokes: [[[0.1, 0.3], [0.9, 0.3]], [[0.1, 0.7], [0.9, 0.7]]] },
  { symbol: '/', latex: '/', aspectHint: 'tall', strokes: [[[0.85, 0.08], [0.15, 0.92]]] },
  { symbol: '(', latex: '(', aspectHint: 'tall', strokes: [[[0.75, 0.05], [0.3, 0.3], [0.22, 0.5], [0.3, 0.7], [0.75, 0.95]]] },
  { symbol: ')', latex: ')', aspectHint: 'tall', strokes: [[[0.25, 0.05], [0.7, 0.3], [0.78, 0.5], [0.7, 0.7], [0.25, 0.95]]] },
  { symbol: '.', latex: '.', aspectHint: 'dot', strokes: [[[0.5, 0.5], [0.55, 0.55]]] },

  // Variables & Functions
  { symbol: 'x', latex: 'x', aspectHint: 'square', strokes: [[[0.12, 0.12], [0.88, 0.88]], [[0.88, 0.12], [0.12, 0.88]]] },
  { symbol: 'x', latex: 'x', aspectHint: 'square', strokes: [[[0.88, 0.12], [0.12, 0.88]], [[0.12, 0.12], [0.88, 0.88]]] },
  { symbol: 'y', latex: 'y', strokes: [[[0.15, 0.1], [0.5, 0.55]], [[0.85, 0.1], [0.25, 0.95]]] },
  { symbol: 'y', latex: 'y', strokes: [[[0.15, 0.1], [0.15, 0.55], [0.85, 0.55], [0.85, 0.1], [0.85, 0.85], [0.45, 0.98], [0.15, 0.88]]] },
  { symbol: 'z', latex: 'z', strokes: [[[0.15, 0.1], [0.85, 0.1], [0.15, 0.9], [0.85, 0.9]]] },
  { symbol: 't', latex: 't', strokes: [[[0.5, 0.08], [0.5, 0.85], [0.78, 0.92]], [[0.2, 0.35], [0.8, 0.35]]] },
  { symbol: 'n', latex: 'n', strokes: [[[0.15, 0.92], [0.15, 0.25], [0.45, 0.1], [0.8, 0.25], [0.85, 0.92]]] },
  { symbol: 'a', latex: 'a', strokes: [[[0.8, 0.25], [0.45, 0.12], [0.15, 0.38], [0.2, 0.8], [0.55, 0.92], [0.82, 0.65], [0.82, 0.25], [0.88, 0.92]]] },
  { symbol: 'b', latex: 'b', strokes: [[[0.2, 0.05], [0.2, 0.95], [0.65, 0.92], [0.85, 0.7], [0.65, 0.45], [0.2, 0.55]]] },

  // Physical & Math Constants
  { symbol: 'π', latex: '\\pi', strokes: [[[0.1, 0.22], [0.9, 0.22]], [[0.32, 0.22], [0.28, 0.92]], [[0.68, 0.22], [0.72, 0.92]]] },
  { symbol: 'π', latex: '\\pi', strokes: [[[0.32, 0.22], [0.28, 0.92]], [[0.68, 0.22], [0.72, 0.92]], [[0.1, 0.22], [0.9, 0.22]]] },
  { symbol: 'e', latex: 'e', strokes: [[[0.18, 0.5], [0.85, 0.48], [0.78, 0.2], [0.45, 0.1], [0.15, 0.38], [0.22, 0.82], [0.65, 0.92], [0.88, 0.78]]] },
  { symbol: 'φ', latex: '\\varphi', strokes: [[[0.5, 0.25], [0.15, 0.42], [0.22, 0.75], [0.65, 0.78], [0.85, 0.45], [0.5, 0.25]], [[0.55, 0.05], [0.45, 0.95]]] },
  { symbol: 'g', latex: 'g', strokes: [[[0.8, 0.25], [0.45, 0.1], [0.15, 0.32], [0.28, 0.58], [0.78, 0.38], [0.8, 0.82], [0.45, 0.95], [0.18, 0.85]]] },
  { symbol: 'c', latex: 'c', strokes: [[[0.82, 0.22], [0.48, 0.08], [0.15, 0.35], [0.18, 0.75], [0.5, 0.92], [0.85, 0.78]]] },
  { symbol: 'h', latex: 'h', strokes: [[[0.2, 0.05], [0.2, 0.95], [0.2, 0.55], [0.55, 0.4], [0.82, 0.55], [0.82, 0.95]]] },
  { symbol: 'k', latex: 'k', strokes: [[[0.2, 0.05], [0.2, 0.95]], [[0.8, 0.25], [0.22, 0.58], [0.85, 0.95]]] },
  { symbol: 'B', latex: 'B', strokes: [[[0.2, 0.05], [0.2, 0.95]], [[0.2, 0.05], [0.75, 0.18], [0.7, 0.45], [0.2, 0.48], [0.82, 0.65], [0.78, 0.9], [0.2, 0.95]]] },
  { symbol: 'N', latex: 'N', strokes: [[[0.15, 0.95], [0.15, 0.05], [0.85, 0.95], [0.85, 0.05]]] },
  { symbol: 'A', latex: 'A', strokes: [[[0.12, 0.95], [0.5, 0.05], [0.88, 0.95]], [[0.25, 0.62], [0.75, 0.62]]] },
  { symbol: 'G', latex: 'G', strokes: [[[0.82, 0.2], [0.48, 0.05], [0.15, 0.35], [0.18, 0.78], [0.55, 0.95], [0.85, 0.75], [0.85, 0.5], [0.52, 0.5]]] },

  // Math Operators: Radical, Integral, Sigma
  { symbol: '√', latex: '\\sqrt', strokes: [[[0.05, 0.6], [0.22, 0.92], [0.42, 0.08], [0.95, 0.08]]] },
  { symbol: '∫', latex: '\\int', aspectHint: 'tall', strokes: [[[0.8, 0.08], [0.55, 0.05], [0.48, 0.5], [0.42, 0.95], [0.18, 0.92]]] },
  { symbol: '∑', latex: '\\sum', strokes: [[[0.85, 0.08], [0.15, 0.08], [0.55, 0.5], [0.15, 0.92], [0.85, 0.92]]] },
];

function resamplePath(pts: Array<[number, number]>, n: number): Array<[number, number]> {
  if (pts.length === 0) return [];
  if (pts.length === 1) return Array.from({ length: n }, () => pts[0]);
  let totalLen = 0;
  for (let i = 1; i < pts.length; i++) {
    totalLen += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  if (totalLen < 1e-6) return Array.from({ length: n }, () => pts[0]);

  const step = totalLen / (n - 1);
  const out: Array<[number, number]> = [pts[0]];
  let accum = 0;
  let prev = pts[0];

  for (let i = 1; i < pts.length; i++) {
    let cur = pts[i];
    let d = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
    while (accum + d >= step) {
      const ratio = (step - accum) / d;
      const nx = prev[0] + ratio * (cur[0] - prev[0]);
      const ny = prev[1] + ratio * (cur[1] - prev[1]);
      out.push([nx, ny]);
      prev = [nx, ny];
      d = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
      accum = 0;
    }
    accum += d;
    prev = cur;
  }
  while (out.length < n) out.push(pts[pts.length - 1]);
  return out.slice(0, n);
}

function normalizeStrokes(strokes: Stroke[], bbox: BoundingBox): Array<Array<[number, number]>> {
  const w = Math.max(8, bbox.width);
  const h = Math.max(8, bbox.height);
  const scale = Math.max(w, h);
  const offsetX = (scale - w) / 2;
  const offsetY = (scale - h) / 2;

  return strokes.map((st) => {
    const raw: Array<[number, number]> = st.points.map((p) => [
      (p.x - bbox.minX + offsetX) / scale,
      (p.y - bbox.minY + offsetY) / scale,
    ]);
    return resamplePath(raw, N_RESAMPLE);
  });
}

function normalizeTemplate(tpl: SymbolTemplate): Array<Array<[number, number]>> {
  return tpl.strokes.map((st) => resamplePath(st, N_RESAMPLE));
}

function strokeDistance(a: Array<[number, number]>, b: Array<[number, number]>): number {
  let dForward = 0;
  let dReverse = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dForward += Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]);
    dReverse += Math.hypot(a[i][0] - b[len - 1 - i][0], a[i][1] - b[len - 1 - i][1]);
  }
  return Math.min(dForward, dReverse) / len;
}

/**
 * Classifies a group of strokes forming a single glyph into ranked symbol candidates.
 */
export function classifyStrokeGroup(group: Stroke[]): SymbolCandidate[] {
  const bbox = mergeBoundingBoxes(group.map((s) => s.bbox));

  // Geometric fast-paths for unambiguous primitives
  if (group.length === 1) {
    const w = bbox.width;
    const h = bbox.height;
    if (w < 10 && h < 10) {
      return [
        { symbol: '.', latex: '.', confidence: 0.95 },
        { symbol: '*', latex: '\\cdot', confidence: 0.5 },
      ];
    }
    if (w > 22 && h / w < 0.24) {
      return [
        { symbol: '-', latex: '-', confidence: 0.96 },
        { symbol: '1', latex: '1', confidence: 0.25 },
      ];
    }
    if (h > 22 && w / h < 0.24) {
      return [
        { symbol: '1', latex: '1', confidence: 0.92 },
        { symbol: '(', latex: '(', confidence: 0.45 },
        { symbol: '/', latex: '/', confidence: 0.35 },
      ];
    }
  }

  // Two parallel horizontal bars -> '='
  if (group.length === 2) {
    const b0 = group[0].bbox;
    const b1 = group[1].bbox;
    const flat0 = b0.width > 16 && b0.height / Math.max(1, b0.width) < 0.3;
    const flat1 = b1.width > 16 && b1.height / Math.max(1, b1.width) < 0.3;
    if (flat0 && flat1 && Math.abs(b0.cx - b1.cx) < Math.max(b0.width, b1.width) * 0.5) {
      return [
        { symbol: '=', latex: '=', confidence: 0.97 },
        { symbol: '-', latex: '-', confidence: 0.2 },
      ];
    }
  }

  const normInput = normalizeStrokes(group, bbox);
  const scored = new Map<string, SymbolCandidate>();

  for (const tpl of TEMPLATES) {
    if (tpl.strokes.length !== normInput.length) continue;

    const normTpl = normalizeTemplate(tpl);
    let dist = 0;

    if (normInput.length === 1) {
      dist = strokeDistance(normInput[0], normTpl[0]);
    } else if (normInput.length === 2) {
      const dDirect = (strokeDistance(normInput[0], normTpl[0]) + strokeDistance(normInput[1], normTpl[1])) / 2;
      const dSwap = (strokeDistance(normInput[0], normTpl[1]) + strokeDistance(normInput[1], normTpl[0])) / 2;
      dist = Math.min(dDirect, dSwap);
    } else if (normInput.length === 3) {
      // Check stroke permutations for 3-stroke glyphs (e.g. pi)
      const perms = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
      ];
      dist = Infinity;
      for (const p of perms) {
        const d =
          (strokeDistance(normInput[0], normTpl[p[0]]) +
            strokeDistance(normInput[1], normTpl[p[1]]) +
            strokeDistance(normInput[2], normTpl[p[2]])) /
          3;
        if (d < dist) dist = d;
      }
    }

    // Aspect ratio penalty/bonus
    const ratio = bbox.width / Math.max(1, bbox.height);
    if (tpl.aspectHint === 'tall' && ratio > 0.7) dist += 0.15;
    if (tpl.aspectHint === 'wide' && ratio < 1.5) dist += 0.2;
    if (tpl.aspectHint === 'dot' && (bbox.width > 16 || bbox.height > 16)) dist += 0.4;

    const confidence = Math.max(0.05, Math.min(0.99, Math.exp(-dist * 2.6)));
    const prev = scored.get(tpl.symbol);
    if (!prev || confidence > prev.confidence) {
      scored.set(tpl.symbol, { symbol: tpl.symbol, latex: tpl.latex, confidence });
    }
  }

  // Fallback if stroke count > 3
  if (scored.size === 0) {
    return [{ symbol: 'x', latex: 'x', confidence: 0.4 }];
  }

  return Array.from(scored.values())
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5);
}

/**
 * Groups raw strokes into glyph clusters based on spatial intersection, proximity,
 * and common multi-stroke math structures (=, +, x, t, pi, k, A, B, 4, 5).
 */
export function groupAndRecognizeStrokes(strokes: Stroke[]): RecognizedGlyph[] {
  if (strokes.length === 0) return [];

  const n = strokes.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (shouldMergeStrokes(strokes[i], strokes[j])) {
        union(i, j);
      }
    }
  }

  const groups = new Map<number, Stroke[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const list = groups.get(root) ?? [];
    list.push(strokes[i]);
    groups.set(root, list);
  }

  const glyphs: RecognizedGlyph[] = [];
  for (const [, grp] of groups.entries()) {
    const bbox = mergeBoundingBoxes(grp.map((s) => s.bbox));
    const candidates = classifyStrokeGroup(grp);
    const best = candidates[0];
    glyphs.push({
      id: grp.map((s) => s.id).join('+'),
      strokeIds: grp.map((s) => s.id),
      bbox,
      symbol: best.symbol,
      latex: best.latex,
      confidence: best.confidence,
      candidates,
    });
  }

  return glyphs.sort((a, b) => a.bbox.minX - b.bbox.minX);
}

function shouldMergeStrokes(a: Stroke, b: Stroke): boolean {
  const ba = a.bbox;
  const bb = b.bbox;

  // Do not merge a long horizontal fraction bar with numerator/denominator strokes!
  const aIsBar = ba.width > 36 && ba.height / Math.max(1, ba.width) < 0.2;
  const bIsBar = bb.width > 36 && bb.height / Math.max(1, bb.width) < 0.2;

  // Two parallel horizontal bars stacked closely -> '='
  if (aIsBar && bIsBar) {
    const xOverlap = Math.min(ba.maxX, bb.maxX) - Math.max(ba.minX, bb.minX);
    const minW = Math.min(ba.width, bb.width);
    const vDist = Math.abs(ba.cy - bb.cy);
    if (xOverlap > minW * 0.45 && vDist < Math.max(ba.width, bb.width) * 0.65) {
      return true;
    }
    return false;
  }

  // Crossing strokes (with 3px stroke-radius padding so 0-width vertical and 0-height horizontal lines intersect)
  const pad = 3;
  const overlapX = Math.min(ba.maxX + pad, bb.maxX + pad) - Math.max(ba.minX - pad, bb.minX - pad);
  const overlapY = Math.min(ba.maxY + pad, bb.maxY + pad) - Math.max(ba.minY - pad, bb.minY - pad);
  if (overlapX > 2 && overlapY > 2) {
    // Check if one is a radical roof covering an expression
    if (isRadicalRoof(ba, bb) || isRadicalRoof(bb, ba)) return false;
    // If one is a long horizontal bar, only merge here if the other actually crosses through its vertical center (like '+' or 't');
    // otherwise fall through so top bars like 'π' can merge with legs below them.
    const aCrossesB = !aIsBar || (bb.minY < ba.cy - 4 && bb.maxY > ba.cy + 4);
    const bCrossesA = !bIsBar || (ba.minY < bb.cy - 4 && ba.maxY > bb.cy + 4);
    if (aCrossesB && bCrossesA) {
      return true;
    }
  }

  // Close strokes for 'pi' (vertical legs + top bar) or '4', '5', 'A', 'k'
  const nearX = Math.max(0, Math.max(ba.minX, bb.minX) - Math.min(ba.maxX, bb.maxX));
  const nearY = Math.max(0, Math.max(ba.minY, bb.minY) - Math.min(ba.maxY, bb.maxY));
  if (nearX < 8 && nearY < 8) {
    // Avoid merging adjacent separate digits/letters unless one spans the top like pi's bar
    if (
      (aIsBar && bb.minY >= ba.cy - 8 && bb.width < ba.width) ||
      (bIsBar && ba.minY >= bb.cy - 8 && ba.width < bb.width)
    ) {
      return true;
    }
    // Two tall vertical strokes side by side under a pi bar or crossing
    if (overlapX > Math.min(ba.width, bb.width) * 0.4 && nearY < 10 && !aIsBar && !bIsBar) {
      return true;
    }
  }

  return false;
}

function isRadicalRoof(radBox: BoundingBox, innerBox: BoundingBox): boolean {
  return radBox.width > innerBox.width * 1.3 && radBox.height > innerBox.height * 1.1 && innerBox.minX > radBox.minX + radBox.width * 0.25;
}

/**
 * Generates clean synthetic stroke sequences for instant testing and sample presets.
 */
export function generateSampleHandwriting(
  preset: 'quadratic' | 'pi_circle' | 'sqrt_two' | 'nth_root_100' | 'boltzmann' | 'fraction',
  width = 560,
  height = 240,
): Stroke[] {
  const mk = (id: string, pts: Array<[number, number]>): Stroke => {
    const points: StrokePoint[] = pts.map(([x, y], idx) => ({
      x,
      y,
      t: Date.now() + idx * 10,
      pressure: 0.65,
    }));
    const minX = Math.min(...points.map((p) => p.x));
    const maxX = Math.max(...points.map((p) => p.x));
    const minY = Math.min(...points.map((p) => p.y));
    const maxY = Math.max(...points.map((p) => p.y));
    return {
      id,
      points,
      smoothed: points,
      bbox: {
        minX,
        minY,
        maxX,
        maxY,
        width: maxX - minX,
        height: maxY - minY,
        cx: (minX + maxX) / 2,
        cy: (minY + maxY) / 2,
      },
    };
  };

  const mapGlyph = (
    prefix: string,
    tplStrokes: Array<Array<[number, number]>>,
    ox: number,
    oy: number,
    gw: number,
    gh: number,
  ): Stroke[] =>
    tplStrokes.map((st, idx) =>
      mk(
        `${prefix}_${idx}`,
        st.map(([nx, ny]) => [ox + nx * gw, oy + ny * gh]),
      ),
    );

  const tpl = (sym: string) => TEMPLATES.find((t) => t.symbol === sym)!.strokes;
  const cy = height * 0.36;
  const baseH = Math.min(82, height * 0.36);
  const baseW = Math.min(48, width * 0.085);

  if (preset === 'quadratic') {
    // x^2 + 2x - 3
    return [
      ...mapGlyph('s1', tpl('x'), 36, cy, baseW, baseH),
      ...mapGlyph('s2', tpl('2'), 92, cy - 26, baseW * 0.65, baseH * 0.6),
      ...mapGlyph('s3', tpl('+'), 145, cy + 8, baseW * 0.85, baseH * 0.75),
      ...mapGlyph('s4', tpl('2'), 210, cy, baseW, baseH),
      ...mapGlyph('s5', tpl('x'), 270, cy, baseW, baseH),
      ...mapGlyph('s6', tpl('-'), 335, cy + baseH * 0.45, baseW * 0.85, 6),
      ...mapGlyph('s7', tpl('3'), 395, cy, baseW, baseH),
    ];
  }

  if (preset === 'pi_circle') {
    // pi + e^2
    return [
      ...mapGlyph('p1', tpl('π'), 50, cy, baseW * 1.1, baseH),
      ...mapGlyph('p2', tpl('+'), 130, cy + 8, baseW * 0.85, baseH * 0.75),
      ...mapGlyph('p3', tpl('e'), 200, cy + 6, baseW * 0.9, baseH * 0.88),
      ...mapGlyph('p5', tpl('2'), 265, cy - 24, baseW * 0.65, baseH * 0.6),
    ];
  }

  if (preset === 'sqrt_two') {
    // sqrt(2) -> radical + 2 inside
    const rad = mk('rad_0', [
      [48, cy + baseH * 0.55],
      [68, cy + baseH * 0.95],
      [96, cy - 10],
      [210, cy - 10],
    ]);
    return [
      rad,
      ...mapGlyph('sq2', tpl('2'), 120, cy + 6, baseW, baseH * 0.88),
    ];
  }

  if (preset === 'nth_root_100') {
    // ¹⁰⁰√x -> small 1, 0, 0 in upper-left index pocket + radical + x inside
    const rad = mk('rad_100', [
      [138, cy + baseH * 0.58],
      [158, cy + baseH * 0.98],
      [186, cy - 12],
      [310, cy - 12],
    ]);
    return [
      ...mapGlyph('nr_1', tpl('1'), 36, cy - 18, baseW * 0.25, baseH * 0.48),
      ...mapGlyph('nr_0a', tpl('0'), 62, cy - 18, baseW * 0.52, baseH * 0.48),
      ...mapGlyph('nr_0b', tpl('0'), 98, cy - 18, baseW * 0.52, baseH * 0.48),
      rad,
      ...mapGlyph('nr_x', tpl('x'), 210, cy + 8, baseW * 0.95, baseH * 0.86),
    ];
  }

  if (preset === 'boltzmann') {
    // k_B + N_A
    return [
      ...mapGlyph('k1', tpl('k'), 45, cy, baseW, baseH),
      ...mapGlyph('b1', tpl('B'), 100, cy + baseH * 0.55, baseW * 0.65, baseH * 0.62),
      ...mapGlyph('pl', tpl('+'), 160, cy + 8, baseW * 0.85, baseH * 0.75),
      ...mapGlyph('n1', tpl('N'), 225, cy, baseW, baseH),
      ...mapGlyph('a1', tpl('A'), 285, cy + baseH * 0.55, baseW * 0.65, baseH * 0.62),
    ];
  }

  // fraction: (x + 1) / 2
  return [
    ...mapGlyph('fx', tpl('x'), 105, cy - 48, baseW * 0.85, baseH * 0.75),
    ...mapGlyph('fp', tpl('+'), 160, cy - 44, baseW * 0.75, baseH * 0.65),
    ...mapGlyph('f1', tpl('1'), 215, cy - 48, baseW * 0.45, baseH * 0.75),
    mk('fbar', [
      [85, cy + baseH * 0.42],
      [275, cy + baseH * 0.42],
    ]),
    ...mapGlyph('f2', tpl('2'), 160, cy + baseH * 0.6, baseW * 0.85, baseH * 0.75),
  ];
}
