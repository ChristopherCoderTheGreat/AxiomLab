import { brentRoot } from '../engines/bruteforce/NumericalSolver';
import { detectBareNthRoot } from '../engines/parser/Lexer';
import { compileFastEvaluator, compileImaginaryComponentEvaluator, parseExpression } from '../engines/parser/Parser';
import { AngleMode, CriticalPoint2D, Plot2DEquation, PlotPoint2D, ShadedRegion2D, Viewport2D } from '../types/math';

export interface TraceHover2D {
  screenX: number;
  screenY: number;
  x: number;
  y: number;
  equationId: string;
  snappedPoint?: CriticalPoint2D;
  snappedPlotPoint?: PlotPoint2D;
  isImaginary?: boolean;
}

export function formatCoordValue(val: number): string {
  if (Math.abs(val) < 1e-10) return '0';
  if (Number.isInteger(val)) return String(val);
  return Number(val.toFixed(4)).toString();
}

export function computeViewportForPoints(
  points: Array<{ x: number; y: number }>,
  minHalfSpan = 3.5,
): Viewport2D {
  const valid = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (valid.length === 0) {
    return { xMin: -8, xMax: 8, yMin: -5, yMax: 5 };
  }
  const xs = valid.map((p) => p.x);
  const ys = valid.map((p) => p.y);
  const minX = Math.min(...xs, 0);
  const maxX = Math.max(...xs, 0);
  const minY = Math.min(...ys, 0);
  const maxY = Math.max(...ys, 0);

  const spanX = Math.max(maxX - minX, minHalfSpan * 2);
  const spanY = Math.max(maxY - minY, minHalfSpan * 1.4);
  const padX = Math.max(1.5, spanX * 0.25);
  const padY = Math.max(1.5, spanY * 0.25);

  return {
    xMin: minX - padX,
    xMax: maxX + padX,
    yMin: minY - padY,
    yMax: maxY + padY,
  };
}

function normalizeExplicitExpr(raw: string): string {
  const bare = detectBareNthRoot(raw);
  if (bare) return bare.expanded;
  return raw.replace(/^\s*y\s*=\s*/i, '');
}

function buildAdaptiveXSamples(xMin: number, xMax: number, steps: number): number[] {
  const span = xMax - xMin;
  const xs: number[] = [];
  for (let i = 0; i <= steps; i++) {
    xs.push(xMin + (i / steps) * span);
  }
  if (xMin <= 0 && xMax >= 0) {
    xs.push(0);
    for (let k = 1; k <= 14; k++) {
      const d = Math.pow(10, -k);
      if (d <= xMax) xs.push(d);
      if (-d >= xMin) xs.push(-d);
      if (2 * d <= xMax) xs.push(2 * d);
      if (-2 * d >= xMin) xs.push(-2 * d);
      if (5 * d <= xMax) xs.push(5 * d);
      if (-5 * d >= xMin) xs.push(-5 * d);
    }
    xs.sort((a, b) => a - b);
  }
  return xs;
}

export function niceGridStep(span: number, targetTicks = 8): number {
  const raw = span / targetTicks;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / pow;
  if (norm < 1.5) return 1 * pow;
  if (norm < 3.5) return 2 * pow;
  if (norm < 7.5) return 5 * pow;
  return 10 * pow;
}

export function formatTick(val: number): string {
  if (Math.abs(val) < 1e-11) return '0';
  if (Math.abs(val) >= 1e5 || Math.abs(val) < 1e-3) return val.toExponential(1);
  return Number(val.toPrecision(6)).toString();
}

export function computeCriticalPoints2D(
  equations: Plot2DEquation[],
  viewport: Viewport2D,
  angleMode: AngleMode,
): CriticalPoint2D[] {
  const points: CriticalPoint2D[] = [];
  const explicitFns: Array<{ eq: Plot2DEquation; fn: (x: number) => number }> = [];

  for (const eq of equations) {
    if (!eq.visible || eq.type !== 'explicit' || !eq.expr.trim()) continue;
    try {
      const cleaned = normalizeExplicitExpr(eq.expr);
      const ast = parseExpression(cleaned);
      const evalFn = compileFastEvaluator(ast, angleMode);
      const fn = (x: number) => {
        try {
          return evalFn({ x });
        } catch {
          return NaN;
        }
      };
      explicitFns.push({ eq, fn });
    } catch {
      continue;
    }
  }

  const samples = 220;
  const dx = (viewport.xMax - viewport.xMin) / samples;

  // Roots, y-intercept, and local extrema for each explicit curve
  for (const { eq, fn } of explicitFns) {
    if (viewport.xMin <= 0 && viewport.xMax >= 0) {
      const y0 = fn(0);
      if (Number.isFinite(y0) && y0 >= viewport.yMin && y0 <= viewport.yMax) {
        points.push({ equationId: eq.id, kind: 'y_intercept', x: 0, y: y0, label: 'y-int' });
      }
    }

    const deriv = (x: number) => {
      const h = dx * 0.01;
      return (fn(x + h) - fn(x - h)) / (2 * h);
    };

    let px = viewport.xMin;
    let py = fn(px);
    let pdy = deriv(px);

    for (let i = 1; i <= samples; i++) {
      const x = viewport.xMin + i * dx;
      const y = fn(x);
      const dy = deriv(x);

      if (Number.isFinite(py) && Number.isFinite(y) && py * y <= 0 && Math.abs(y - py) / dx < 1e5) {
        const rx = brentRoot(fn, px, x, 1e-10, 40);
        if (rx !== null && Math.abs(fn(rx)) < 1e-4) {
          points.push({ equationId: eq.id, kind: 'root', x: rx, y: 0, label: 'root' });
        }
      }

      if (Number.isFinite(pdy) && Number.isFinite(dy) && pdy * dy < 0 && Math.abs(dy - pdy) / dx < 1e5) {
        const ex = brentRoot(deriv, px, x, 1e-9, 40);
        if (ex !== null) {
          const ey = fn(ex);
          if (Number.isFinite(ey) && ey >= viewport.yMin && ey <= viewport.yMax) {
            points.push({
              equationId: eq.id,
              kind: pdy < 0 && dy > 0 ? 'min' : 'max',
              x: ex,
              y: ey,
              label: pdy < 0 && dy > 0 ? 'min' : 'max',
            });
          }
        }
      }

      px = x;
      py = y;
      pdy = dy;
    }
  }

  // Pairwise curve intersections
  for (let a = 0; a < explicitFns.length; a++) {
    for (let b = a + 1; b < explicitFns.length; b++) {
      const fA = explicitFns[a];
      const fB = explicitFns[b];
      const diff = (x: number) => fA.fn(x) - fB.fn(x);
      let px = viewport.xMin;
      let pd = diff(px);
      for (let i = 1; i <= samples; i++) {
        const x = viewport.xMin + i * dx;
        const d = diff(x);
        if (Number.isFinite(pd) && Number.isFinite(d) && pd * d <= 0 && Math.abs(d - pd) / dx < 1e5) {
          const ix = brentRoot(diff, px, x, 1e-10, 40);
          if (ix !== null && Math.abs(diff(ix)) < 1e-4) {
            const iy = fA.fn(ix);
            if (Number.isFinite(iy) && iy >= viewport.yMin && iy <= viewport.yMax) {
              points.push({
                equationId: fA.eq.id,
                kind: 'intersection',
                x: ix,
                y: iy,
                label: 'intersect',
              });
            }
          }
        }
        px = x;
        pd = d;
      }
    }
  }

  return points.slice(0, 60);
}

export interface Plot2DRenderOptions {
  showGraphLabels?: boolean;
  showCurveLabels?: boolean;
}

function formatCurveTag(eq: Plot2DEquation): string {
  const raw = eq.expr.trim();
  const short = raw.length > 26 ? `${raw.slice(0, 24)}…` : raw;
  if (eq.type === 'explicit') {
    return /^\s*y\s*=/i.test(short) ? short : `y = ${short}`;
  }
  if (eq.type === 'polar') {
    return /^\s*r\s*=/i.test(short) ? short : `r = ${short}`;
  }
  if (eq.type === 'parametric') {
    const yPart = (eq.exprY || 't').trim();
    const shortY = yPart.length > 14 ? `${yPart.slice(0, 12)}…` : yPart;
    const shortX = raw.length > 14 ? `${raw.slice(0, 12)}…` : raw;
    return `(${shortX}, ${shortY})`;
  }
  return short;
}

export function renderPlot2D(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  equations: Plot2DEquation[],
  viewport: Viewport2D,
  angleMode: AngleMode,
  criticalPoints: CriticalPoint2D[],
  hover: TraceHover2D | null,
  isDark: boolean,
  showImaginaryBranch = true,
  plottedPoints: PlotPoint2D[] = [],
  showPointCoordinates = false,
  showCriticalMarkers = true,
  shadedRegions: ShadedRegion2D[] = [],
  options: Plot2DRenderOptions = {},
): void {
  const showGraphLabels = options.showGraphLabels ?? true;
  const showCurveLabels = options.showCurveLabels ?? showGraphLabels;
  const { xMin, xMax, yMin, yMax } = viewport;
  const xSpan = xMax - xMin;
  const ySpan = yMax - yMin;

  const toScreenX = (x: number) => ((x - xMin) / xSpan) * width;
  const toScreenY = (y: number) => height - ((y - yMin) / ySpan) * height;

  // Background
  ctx.fillStyle = isDark ? '#0B0E17' : '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Minor & Major Grid
  const stepX = niceGridStep(xSpan, Math.max(4, Math.floor(width / 85)));
  const stepY = niceGridStep(ySpan, Math.max(4, Math.floor(height / 85)));

  ctx.lineWidth = 1;
  ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(15, 23, 42, 0.05)';
  ctx.beginPath();
  for (let gx = Math.floor(xMin / (stepX / 2)) * (stepX / 2); gx <= xMax; gx += stepX / 2) {
    const sx = toScreenX(gx);
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, height);
  }
  for (let gy = Math.floor(yMin / (stepY / 2)) * (stepY / 2); gy <= yMax; gy += stepY / 2) {
    const sy = toScreenY(gy);
    ctx.moveTo(0, sy);
    ctx.lineTo(width, sy);
  }
  ctx.stroke();

  ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.1)';
  ctx.beginPath();
  for (let gx = Math.floor(xMin / stepX) * stepX; gx <= xMax; gx += stepX) {
    const sx = toScreenX(gx);
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, height);
  }
  for (let gy = Math.floor(yMin / stepY) * stepY; gy <= yMax; gy += stepY) {
    const sy = toScreenY(gy);
    ctx.moveTo(0, sy);
    ctx.lineTo(width, sy);
  }
  ctx.stroke();

  // Axes
  const originX = toScreenX(0);
  const originY = toScreenY(0);
  const axisColor = isDark ? 'rgba(226, 232, 240, 0.56)' : 'rgba(15, 23, 42, 0.52)';
  const bgColor = isDark ? '#0B0E17' : '#FFFFFF';
  ctx.strokeStyle = axisColor;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  if (originX >= 0 && originX <= width) {
    ctx.moveTo(originX, 0);
    ctx.lineTo(originX, height);
  }
  if (originY >= 0 && originY <= height) {
    ctx.moveTo(0, originY);
    ctx.lineTo(width, originY);
  }
  ctx.stroke();

  // Subtle axis directional arrow tips when axes are inside viewport
  ctx.fillStyle = axisColor;
  if (originX >= 0 && originX <= width) {
    ctx.beginPath();
    ctx.moveTo(originX, 2);
    ctx.lineTo(originX - 4.5, 11);
    ctx.lineTo(originX + 4.5, 11);
    ctx.closePath();
    ctx.fill();
  }
  if (originY >= 0 && originY <= height) {
    ctx.beginPath();
    ctx.moveTo(width - 2, originY);
    ctx.lineTo(width - 11, originY - 4.5);
    ctx.lineTo(width - 11, originY + 4.5);
    ctx.closePath();
    ctx.fill();
  }

  // Tick Marks & Labels with background contrast halos + overlap prevention
  const drawTickWithHalo = (text: string, tx: number, ty: number, align: CanvasTextAlign = 'left') => {
    ctx.save();
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.5;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = bgColor;
    ctx.strokeText(text, tx, ty);
    ctx.fillStyle = isDark ? '#94A3B8' : '#475569';
    ctx.fillText(text, tx, ty);
    ctx.restore();
  };

  const labelYPos = Math.min(height - 13, Math.max(15, originY + 14));
  const yAxisOnRightHalf = originX > width - 64;
  const labelXPos = yAxisOnRightHalf
    ? Math.max(8, originX - 8)
    : Math.min(width - 46, Math.max(8, originX + 8));
  const yLabelAlign: CanvasTextAlign = yAxisOnRightHalf ? 'right' : 'left';

  // Tick hash marks along axes
  ctx.strokeStyle = axisColor;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  if (originY >= 0 && originY <= height) {
    for (let gx = Math.ceil(xMin / stepX) * stepX; gx <= xMax; gx += stepX) {
      if (Math.abs(gx) < stepX * 1e-6) continue;
      const sx = toScreenX(gx);
      ctx.moveTo(sx, originY - 3.5);
      ctx.lineTo(sx, originY + 3.5);
    }
  }
  if (originX >= 0 && originX <= width) {
    for (let gy = Math.ceil(yMin / stepY) * stepY; gy <= yMax; gy += stepY) {
      if (Math.abs(gy) < stepY * 1e-6) continue;
      const sy = toScreenY(gy);
      ctx.moveTo(originX - 3.5, sy);
      ctx.lineTo(originX + 3.5, sy);
    }
  }
  ctx.stroke();

  let lastTickX = -Infinity;
  for (let gx = Math.ceil(xMin / stepX) * stepX; gx <= xMax; gx += stepX) {
    if (Math.abs(gx) < stepX * 1e-6) continue;
    const sx = toScreenX(gx);
    if (sx < 16 || sx > width - 28) continue;
    if (sx - lastTickX < 36) continue;
    drawTickWithHalo(formatTick(gx), sx, labelYPos, 'center');
    lastTickX = sx;
  }

  let lastTickY = Infinity;
  for (let gy = Math.ceil(yMin / stepY) * stepY; gy <= yMax; gy += stepY) {
    if (Math.abs(gy) < stepY * 1e-6) continue;
    const sy = toScreenY(gy);
    if (sy < 22 || sy > height - 16) continue;
    if (lastTickY - sy < 20) continue;
    // Avoid overlapping x-axis tick row when origin is close
    if (Math.abs(sy - labelYPos) < 16 && originX >= 0 && originX <= width) continue;
    drawTickWithHalo(formatTick(gy), labelXPos, sy, yLabelAlign);
    lastTickY = sy;
  }

  // Enhanced Origin (0) & Axis Title Badges (x, y)
  if (showGraphLabels) {
    if (originX >= 14 && originX <= width - 24 && originY >= 14 && originY <= height - 16) {
      drawTickWithHalo('0', originX - 8, originY + 13, 'right');
    }

    const drawAxisTitle = (axisName: string, ax: number, ay: number) => {
      ctx.save();
      ctx.font = '700 12px "JetBrains Mono", monospace';
      const padX = 7;
      const tw = ctx.measureText(axisName).width;
      const bw = tw + padX * 2;
      const bh = 20;
      const bx = Math.max(6, Math.min(width - bw - 6, ax - bw / 2));
      const by = Math.max(6, Math.min(height - bh - 6, ay - bh / 2));
      ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.94)';
      ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.5)' : 'rgba(100, 116, 139, 0.45)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isDark ? '#F8FAFC' : '#0F172A';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(axisName, bx + bw / 2, by + bh / 2 + 0.5);
      ctx.restore();
    };

    const xTitleY = Math.min(height - 18, Math.max(18, originY - 16));
    drawAxisTitle('x', width - 18, xTitleY);

    const yTitleX = Math.min(width - 20, Math.max(20, originX + 18));
    drawAxisTitle('y', yTitleX, 18);
  }

  // Shaded Definite-Integral Regions (area between y = f(x) and y = 0)
  for (const region of shadedRegions) {
    if (!region.expr.trim()) continue;
    const a = Math.min(region.xMin, region.xMax);
    const b = Math.max(region.xMin, region.xMax);
    if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b - a) < 1e-12) continue;
    try {
      const cleaned = normalizeExplicitExpr(region.expr);
      const ast = parseExpression(cleaned);
      const fn = compileFastEvaluator(ast, angleMode);
      const steps = 260;
      const fillColor = region.color ?? (isDark ? 'rgba(56, 189, 248, 0.24)' : 'rgba(2, 132, 199, 0.18)');
      const borderColor = isDark ? 'rgba(56, 189, 248, 0.72)' : 'rgba(2, 132, 199, 0.65)';
      const yZero = toScreenY(0);

      ctx.save();
      ctx.fillStyle = fillColor;
      let segment: Array<{ sx: number; sy: number }> = [];

      const flushSegment = () => {
        if (segment.length < 2) {
          segment = [];
          return;
        }
        ctx.beginPath();
        ctx.moveTo(segment[0].sx, yZero);
        for (const p of segment) {
          ctx.lineTo(p.sx, p.sy);
        }
        ctx.lineTo(segment[segment.length - 1].sx, yZero);
        ctx.closePath();
        ctx.fill();
        segment = [];
      };

      for (let i = 0; i <= steps; i++) {
        const x = a + (i / steps) * (b - a);
        let y: number;
        try {
          y = fn({ x });
        } catch {
          y = NaN;
        }
        if (!Number.isFinite(y)) {
          flushSegment();
          continue;
        }
        segment.push({ sx: toScreenX(x), sy: toScreenY(y) });
      }
      flushSegment();

      // Vertical boundary dashed lines at x = a and x = b
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      for (const bx of [a, b]) {
        const bsx = toScreenX(bx);
        let by = NaN;
        try {
          by = fn({ x: bx });
        } catch {
          by = NaN;
        }
        if (Number.isFinite(by)) {
          ctx.beginPath();
          ctx.moveTo(bsx, yZero);
          ctx.lineTo(bsx, toScreenY(by));
          ctx.stroke();
        }
      }
      ctx.restore();
    } catch {
      // Skip invalid shading expressions
    }
  }

  // Plot Equations
  const implicitAnchors = new Map<string, { x: number; y: number }>();
  for (const eq of equations) {
    if (!eq.visible || !eq.expr.trim()) continue;
    ctx.strokeStyle = eq.color;
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    try {
      if (eq.type === 'explicit') {
        const cleaned = normalizeExplicitExpr(eq.expr);
        const ast = parseExpression(cleaned);
        const fn = compileFastEvaluator(ast, angleMode);
        const steps = Math.max(400, Math.min(1600, Math.floor(width * 1.5)));
        const xs = buildAdaptiveXSamples(xMin, xMax, steps);

        ctx.beginPath();
        let penDown = false;
        let prevSy = 0;

        for (let i = 0; i < xs.length; i++) {
          const x = xs[i];
          let y: number;
          try {
            y = fn({ x });
          } catch {
            y = NaN;
          }
          if (!Number.isFinite(y)) {
            penDown = false;
            continue;
          }
          const sx = toScreenX(x);
          const sy = toScreenY(y);
          // Break asymptote jumps
          if (penDown && Math.abs(sy - prevSy) > height * 0.85 && (sy < -height || prevSy < -height || sy > height * 2 || prevSy > height * 2)) {
            penDown = false;
          }
          if (!penDown) {
            ctx.moveTo(sx, sy);
            penDown = true;
          } else {
            ctx.lineTo(sx, sy);
          }
          prevSy = sy;
        }
        ctx.stroke();

        // Optional dashed Im(ⁿ√x) branch where real part is undefined (e.g. negative x for even roots)
        if (showImaginaryBranch && /(?:sqrt|cbrt|root|nthroot|√|∛|∜|\^)/.test(eq.expr)) {
          const imFn = compileImaginaryComponentEvaluator(ast, angleMode);
          ctx.save();
          ctx.globalAlpha = 0.62;
          ctx.setLineDash([5, 5]);
          ctx.lineWidth = 2;
          ctx.beginPath();
          let imPenDown = false;
          for (let i = 0; i < xs.length; i++) {
            const x = xs[i];
            let imY: number;
            try {
              imY = imFn({ x });
            } catch {
              imY = NaN;
            }
            if (!Number.isFinite(imY)) {
              imPenDown = false;
              continue;
            }
            const sx = toScreenX(x);
            const sy = toScreenY(imY);
            if (!imPenDown) {
              ctx.moveTo(sx, sy);
              imPenDown = true;
            } else {
              ctx.lineTo(sx, sy);
            }
          }
          ctx.stroke();
          ctx.restore();
        }
      } else if (eq.type === 'polar') {
        const cleaned = eq.expr.replace(/^\s*r\s*=\s*/i, '');
        const fn = compileFastEvaluator(parseExpression(cleaned), angleMode);
        const tMin = eq.tMin ?? 0;
        const tMax = eq.tMax ?? Math.PI * 2;
        const steps = 900;
        ctx.beginPath();
        let penDown = false;
        for (let i = 0; i <= steps; i++) {
          const theta = tMin + (i / steps) * (tMax - tMin);
          const r = fn({ theta, t: theta, x: theta });
          if (!Number.isFinite(r)) {
            penDown = false;
            continue;
          }
          const sx = toScreenX(r * Math.cos(theta));
          const sy = toScreenY(r * Math.sin(theta));
          if (!penDown) {
            ctx.moveTo(sx, sy);
            penDown = true;
          } else {
            ctx.lineTo(sx, sy);
          }
        }
        ctx.stroke();
      } else if (eq.type === 'parametric') {
        const fx = compileFastEvaluator(parseExpression(eq.expr), angleMode);
        const fy = compileFastEvaluator(parseExpression(eq.exprY || 't'), angleMode);
        const tMin = eq.tMin ?? -10;
        const tMax = eq.tMax ?? 10;
        const steps = 900;
        ctx.beginPath();
        let penDown = false;
        for (let i = 0; i <= steps; i++) {
          const t = tMin + (i / steps) * (tMax - tMin);
          const x = fx({ t });
          const y = fy({ t });
          if (!Number.isFinite(x) || !Number.isFinite(y)) {
            penDown = false;
            continue;
          }
          const sx = toScreenX(x);
          const sy = toScreenY(y);
          if (!penDown) {
            ctx.moveTo(sx, sy);
            penDown = true;
          } else {
            ctx.lineTo(sx, sy);
          }
        }
        ctx.stroke();
      } else if (eq.type === 'implicit') {
        const normalized = eq.expr.includes('=') ? eq.expr : `${eq.expr} = 0`;
        const fn = compileFastEvaluator(parseExpression(normalized), angleMode);
        const nx = 96;
        const ny = 96;
        const cellW = xSpan / nx;
        const cellH = ySpan / ny;

        const grid: number[][] = Array.from({ length: nx + 1 }, (_, i) => {
          const x = xMin + i * cellW;
          return Array.from({ length: ny + 1 }, (__, j) => {
            const y = yMin + j * cellH;
            const val = fn({ x, y });
            return Number.isFinite(val) ? val : NaN;
          });
        });

        ctx.beginPath();
        for (let i = 0; i < nx; i++) {
          for (let j = 0; j < ny; j++) {
            const x0 = xMin + i * cellW;
            const y0 = yMin + j * cellH;
            const v00 = grid[i][j];
            const v10 = grid[i + 1][j];
            const v11 = grid[i + 1][j + 1];
            const v01 = grid[i][j + 1];
            if (![v00, v10, v11, v01].every(Number.isFinite)) continue;

            const pts: Array<[number, number]> = [];
            const interp = (a: number, b: number) => (Math.abs(b - a) < 1e-12 ? 0.5 : -a / (b - a));
            if (v00 * v10 <= 0) pts.push([x0 + interp(v00, v10) * cellW, y0]);
            if (v10 * v11 <= 0) pts.push([x0 + cellW, y0 + interp(v10, v11) * cellH]);
            if (v01 * v11 <= 0) pts.push([x0 + interp(v01, v11) * cellW, y0 + cellH]);
            if (v00 * v01 <= 0) pts.push([x0, y0 + interp(v00, v01) * cellH]);

            if (pts.length >= 2) {
              const sx0 = toScreenX(pts[0][0]);
              const sy0 = toScreenY(pts[0][1]);
              if (
                !implicitAnchors.has(eq.id) &&
                sx0 >= 28 &&
                sx0 <= width - 48 &&
                sy0 >= 32 &&
                sy0 <= height - 38 &&
                j > ny * 0.55
              ) {
                implicitAnchors.set(eq.id, { x: pts[0][0], y: pts[0][1] });
              }
              ctx.moveTo(sx0, sy0);
              ctx.lineTo(toScreenX(pts[1][0]), toScreenY(pts[1][1]));
              if (pts.length === 4) {
                ctx.moveTo(toScreenX(pts[2][0]), toScreenY(pts[2][1]));
                ctx.lineTo(toScreenX(pts[3][0]), toScreenY(pts[3][1]));
              }
            }
          }
        }
        ctx.stroke();
      }
    } catch {
      // Ignore invalid expression syntax while user is typing
    }
  }

  const placedLabelBoxes: Array<{ x: number; y: number; w: number; h: number }> = [
    // Reserve top-right HUD button zone and bottom-left coordinate readout zone
    { x: Math.max(0, width - 175), y: 0, w: 175, h: 60 },
    { x: 0, y: Math.max(0, height - 48), w: 190, h: 48 },
  ];

  const drawLabelPill = (
    sx: number,
    sy: number,
    text: string,
    accentColor: string,
    showDotSwatch = false,
  ) => {
    ctx.save();
    ctx.font = '600 11px "JetBrains Mono", monospace';
    const textW = ctx.measureText(text).width;
    const dotPad = showDotSwatch ? 12 : 0;
    const boxW = textW + 14 + dotPad;
    const boxH = 22;

    const candidates = [
      { bx: sx + 10, by: sy - boxH - 8 },
      { bx: sx + 10, by: sy + 10 },
      { bx: sx - boxW - 10, by: sy - boxH - 8 },
      { bx: sx - boxW - 10, by: sy + 10 },
      { bx: sx - boxW / 2, by: sy - boxH - 14 },
      { bx: sx - boxW / 2, by: sy + 14 },
      { bx: sx + 18, by: sy - boxH / 2 },
      { bx: sx - boxW - 18, by: sy - boxH / 2 },
    ];

    let chosen = {
      bx: Math.max(6, Math.min(width - boxW - 6, candidates[0].bx)),
      by: Math.max(6, Math.min(height - boxH - 6, candidates[0].by)),
    };
    for (const c of candidates) {
      const clampedX = Math.max(6, Math.min(width - boxW - 6, c.bx));
      const clampedY = Math.max(6, Math.min(height - boxH - 6, c.by));
      const overlaps = placedLabelBoxes.some(
        (b) =>
          clampedX < b.x + b.w + 4 &&
          clampedX + boxW + 4 > b.x &&
          clampedY < b.y + b.h + 4 &&
          clampedY + boxH + 4 > b.y,
      );
      if (!overlaps) {
        chosen = { bx: clampedX, by: clampedY };
        break;
      }
    }

    placedLabelBoxes.push({ x: chosen.bx, y: chosen.by, w: boxW, h: boxH });

    // Subtle leader line connecting pill center-edge back to anchor (sx, sy)
    const closestX = Math.max(chosen.bx, Math.min(sx, chosen.bx + boxW));
    const closestY = Math.max(chosen.by, Math.min(sy, chosen.by + boxH));
    const leaderLen = Math.hypot(closestX - sx, closestY - sy);
    if (leaderLen > 4 && leaderLen < 140) {
      ctx.strokeStyle = accentColor;
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(closestX, closestY);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.94)' : 'rgba(255, 255, 255, 0.95)';
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(chosen.bx, chosen.by, boxW, boxH, 6);
    ctx.fill();
    ctx.stroke();

    if (showDotSwatch) {
      ctx.fillStyle = accentColor;
      ctx.beginPath();
      ctx.arc(chosen.bx + 9, chosen.by + boxH / 2, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = isDark ? '#F1F5F9' : '#0F172A';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, chosen.bx + 7 + dotPad, chosen.by + boxH / 2 + 0.5);
    ctx.restore();
  };

  // On-Canvas Curve Formula Labels (placed cleanly along visible curve samples)
  if (showCurveLabels) {
    const visibleEqs = equations.filter((eq) => eq.visible && eq.expr.trim());
    visibleEqs.forEach((eq, eqIdx) => {
      try {
        let anchorWorldX: number | null = null;
        let anchorWorldY: number | null = null;

        if (eq.type === 'explicit') {
          const cleaned = normalizeExplicitExpr(eq.expr);
          const fn = compileFastEvaluator(parseExpression(cleaned), angleMode);
          // Evaluate candidate horizontal positions and pick the cleanest spot away from critical dots & edges
          const candidateFracs = [0.16, 0.28, 0.42, 0.58, 0.72, 0.84, 0.35, 0.65];
          let bestScore = -Infinity;
          for (let attempt = 0; attempt < candidateFracs.length; attempt++) {
            const frac = candidateFracs[(eqIdx * 2 + attempt) % candidateFracs.length];
            const wx = xMin + frac * xSpan;
            const wy = fn({ x: wx });
            if (!Number.isFinite(wy)) continue;
            const sx = toScreenX(wx);
            const sy = toScreenY(wy);
            if (sy < 44 || sy > height - 44 || sx < 24 || sx > width - 48) continue;

            // Measure minimum distance to any critical point dot
            let minCpDist = 200;
            for (const cp of criticalPoints) {
              const d = Math.hypot(toScreenX(cp.x) - sx, toScreenY(cp.y) - sy);
              if (d < minCpDist) minCpDist = d;
            }
            const score = minCpDist - (attempt * 4);
            if (score > bestScore) {
              bestScore = score;
              anchorWorldX = wx;
              anchorWorldY = wy;
            }
          }
        } else if (eq.type === 'polar') {
          const cleaned = eq.expr.replace(/^\s*r\s*=\s*/i, '');
          const fn = compileFastEvaluator(parseExpression(cleaned), angleMode);
          const tMin = eq.tMin ?? 0;
          const tMax = eq.tMax ?? Math.PI * 2;
          for (let k = 1; k <= 7; k++) {
            const theta = tMin + (k / 8) * (tMax - tMin);
            const r = fn({ theta, t: theta, x: theta });
            if (Number.isFinite(r)) {
              const wx = r * Math.cos(theta);
              const wy = r * Math.sin(theta);
              const sx = toScreenX(wx);
              const sy = toScreenY(wy);
              if (sx >= 24 && sx <= width - 40 && sy >= 28 && sy <= height - 28) {
                anchorWorldX = wx;
                anchorWorldY = wy;
                break;
              }
            }
          }
        } else if (eq.type === 'parametric') {
          const fx = compileFastEvaluator(parseExpression(eq.expr), angleMode);
          const fy = compileFastEvaluator(parseExpression(eq.exprY || 't'), angleMode);
          const tMin = eq.tMin ?? -10;
          const tMax = eq.tMax ?? 10;
          for (let k = 1; k <= 7; k++) {
            const t = tMin + (k / 8) * (tMax - tMin);
            const wx = fx({ t });
            const wy = fy({ t });
            if (Number.isFinite(wx) && Number.isFinite(wy)) {
              const sx = toScreenX(wx);
              const sy = toScreenY(wy);
              if (sx >= 24 && sx <= width - 40 && sy >= 28 && sy <= height - 28) {
                anchorWorldX = wx;
                anchorWorldY = wy;
                break;
              }
            }
          }
        } else if (eq.type === 'implicit') {
          const impAnchor = implicitAnchors.get(eq.id);
          if (impAnchor) {
            anchorWorldX = impAnchor.x;
            anchorWorldY = impAnchor.y;
          }
        }

        if (anchorWorldX !== null && anchorWorldY !== null) {
          const sx = toScreenX(anchorWorldX);
          const sy = toScreenY(anchorWorldY);
          // Anchor dot on the curve
          ctx.save();
          ctx.fillStyle = eq.color;
          ctx.beginPath();
          ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          drawLabelPill(sx, sy, formatCurveTag(eq), eq.color, true);
        }
      } catch {
        // Ignore invalid expressions
      }
    });
  }

  // Draw critical points (roots, extrema, intersections)
  if (showCriticalMarkers) {
    for (const cp of criticalPoints) {
      const sx = toScreenX(cp.x);
      const sy = toScreenY(cp.y);
      if (sx < -8 || sx > width + 8 || sy < -8 || sy > height + 8) continue;
      const cpColor = cp.kind === 'intersection' ? '#F59E0B' : cp.kind === 'root' ? '#0284C7' : '#10B981';
      ctx.fillStyle = cpColor;
      ctx.beginPath();
      ctx.arc(sx, sy, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isDark ? '#0B0E17' : '#FFFFFF';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      if (showPointCoordinates) {
        const duplicateOfPlotted = plottedPoints.some(
          (pp) => Math.hypot(pp.x - cp.x, pp.y - cp.y) < 1e-3,
        );
        if (!duplicateOfPlotted) {
          drawLabelPill(sx, sy, `${cp.label} (${formatCoordValue(cp.x)}, ${formatCoordValue(cp.y)})`, cpColor);
        }
      }
    }
  }

  // Draw explicit plotted points (from Solver or user clicks/inputs)
  for (const pt of plottedPoints) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    const sx = toScreenX(pt.x);
    const sy = toScreenY(pt.y);
    if (sx < -16 || sx > width + 16 || sy < -16 || sy > height + 16) continue;
    const ptColor = pt.color ?? '#0EA5E9';

    ctx.fillStyle = ptColor;
    ctx.beginPath();
    ctx.arc(sx, sy, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = isDark ? '#0B0E17' : '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.stroke();

    if (showPointCoordinates) {
      const coordText = `(${formatCoordValue(pt.x)}, ${formatCoordValue(pt.y)})`;
      const fullLabel = pt.label ? `${pt.label} ${coordText}` : coordText;
      drawLabelPill(sx, sy, fullLabel, ptColor);
    } else if (pt.label) {
      ctx.save();
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillStyle = isDark ? '#E2E8F0' : '#0F172A';
      ctx.fillText(pt.label, Math.min(width - 42, sx + 8), Math.max(14, sy - 7));
      ctx.restore();
    }
  }

  // Trace Crosshair & Snap Readout
  if (hover) {
    const sx = toScreenX(hover.x);
    const sy = toScreenY(hover.y);
    ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.5)' : 'rgba(2, 132, 199, 0.45)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, height);
    ctx.moveTo(0, sy);
    ctx.lineTo(width, sy);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#0284C7';
    ctx.beginPath();
    ctx.arc(sx, sy, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

export function findNearestTracePoint(
  screenX: number,
  screenY: number,
  width: number,
  height: number,
  equations: Plot2DEquation[],
  viewport: Viewport2D,
  angleMode: AngleMode,
  criticalPoints: CriticalPoint2D[],
  showImaginaryBranch = true,
  plottedPoints: PlotPoint2D[] = [],
  showCriticalMarkers = true,
): TraceHover2D | null {
  const { xMin, xMax, yMin, yMax } = viewport;
  const xSpan = xMax - xMin;
  const ySpan = yMax - yMin;
  const worldX = xMin + (screenX / width) * xSpan;
  const worldY = yMax - (screenY / height) * ySpan;

  const toScreenX = (x: number) => ((x - xMin) / xSpan) * width;
  const toScreenY = (y: number) => height - ((y - yMin) / ySpan) * height;

  // Magnetic snap to plotted points first within 18px
  for (const pt of plottedPoints) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    const dist = Math.hypot(toScreenX(pt.x) - screenX, toScreenY(pt.y) - screenY);
    if (dist <= 18) {
      return {
        screenX: toScreenX(pt.x),
        screenY: toScreenY(pt.y),
        x: pt.x,
        y: pt.y,
        equationId: pt.id,
        snappedPlotPoint: pt,
      };
    }
  }

  // Magnetic snap to critical points within 16px
  if (showCriticalMarkers) {
    for (const cp of criticalPoints) {
      const dist = Math.hypot(toScreenX(cp.x) - screenX, toScreenY(cp.y) - screenY);
      if (dist <= 16) {
        return {
          screenX: toScreenX(cp.x),
          screenY: toScreenY(cp.y),
          x: cp.x,
          y: cp.y,
          equationId: cp.equationId,
          snappedPoint: cp,
        };
      }
    }
  }

  let best: TraceHover2D | null = null;
  let bestDist = 42;

  for (const eq of equations) {
    if (!eq.visible || eq.type !== 'explicit' || !eq.expr.trim()) continue;
    try {
      const cleaned = normalizeExplicitExpr(eq.expr);
      const ast = parseExpression(cleaned);
      const fn = compileFastEvaluator(ast, angleMode);
      const y = fn({ x: worldX });
      if (Number.isFinite(y)) {
        const sy = toScreenY(y);
        const dist = Math.abs(sy - screenY);
        if (dist < bestDist && Math.abs(y - worldY) < ySpan) {
          bestDist = dist;
          best = { screenX, screenY: sy, x: worldX, y, equationId: eq.id };
        }
      } else if (showImaginaryBranch && /(?:sqrt|cbrt|root|nthroot|√|∛|∜|\^)/.test(eq.expr)) {
        const imFn = compileImaginaryComponentEvaluator(ast, angleMode);
        const imY = imFn({ x: worldX });
        if (Number.isFinite(imY)) {
          const sy = toScreenY(imY);
          const dist = Math.abs(sy - screenY);
          if (dist < bestDist && Math.abs(imY - worldY) < ySpan) {
            bestDist = dist;
            best = { screenX, screenY: sy, x: worldX, y: imY, equationId: eq.id, isImaginary: true };
          }
        }
      }
    } catch {
      continue;
    }
  }

  return best;
}
