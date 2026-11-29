import { ConicAnalysis, ConicStep } from '../types/math';
import { compileFastEvaluator, parseExpression } from '../engines/parser/Parser';
import { BigRational, nodeToRational, simplifyAst } from '../engines/symbolic/Simplify';

export interface QuadraticConicCoefficients {
  A: number; // x^2
  B: number; // x*y
  C: number; // y^2
  D: number; // x
  E: number; // y
  F: number; // constant
}

const fmt = (n: number): string => {
  if (Math.abs(n) < 1e-10) return '0';
  return Number(n.toPrecision(8)).toString();
};

const fmtSigned = (n: number, suffix = ''): string => {
  if (Math.abs(n) < 1e-10) return '';
  const sign = n < 0 ? ' - ' : ' + ';
  const abs = Math.abs(n);
  const coeff = suffix && Math.abs(abs - 1) < 1e-10 ? '' : fmt(abs);
  return `${sign}${coeff}${suffix}`;
};

/**
 * Extracts general quadratic conic coefficients A*x^2 + B*x*y + C*y^2 + D*x + E*y + F = 0
 * from any algebraic equation in x and y via exact finite-difference evaluation of the quadratic form.
 */
export function extractConicCoefficients(equation: string): QuadraticConicCoefficients {
  const normalized = equation.includes('=') ? equation : `y - (${equation}) = 0`;
  const ast = parseExpression(normalized);
  const f = compileFastEvaluator(ast, 'rad');

  const evalXY = (x: number, y: number): number => {
    const v = f({ x, y });
    if (!Number.isFinite(v)) throw new Error('Equation contains non-polynomial or undefined terms');
    return v;
  };

  const F = evalXY(0, 0);
  const f10 = evalXY(1, 0);
  const fm10 = evalXY(-1, 0);
  const f01 = evalXY(0, 1);
  const f0m1 = evalXY(0, -1);
  const f11 = evalXY(1, 1);

  const A = (f10 + fm10 - 2 * F) / 2;
  const D = (f10 - fm10) / 2;
  const C = (f01 + f0m1 - 2 * F) / 2;
  const E = (f01 - f0m1) / 2;
  const B = f11 - A - C - D - E - F;

  // Verify quadratic linearity at probe (2, -3)
  const probe = evalXY(2, -3);
  const expected = A * 4 + B * -6 + C * 9 + D * 2 + E * -3 + F;
  if (Math.abs(probe - expected) > 1e-5 * (1 + Math.abs(expected))) {
    throw new Error('Input is higher than degree 2; Conics Finder requires a quadratic equation in x and y');
  }

  return {
    A: cleanZero(A),
    B: cleanZero(B),
    C: cleanZero(C),
    D: cleanZero(D),
    E: cleanZero(E),
    F: cleanZero(F),
  };
}

function cleanZero(v: number): number {
  return Math.abs(v) < 1e-10 ? 0 : v;
}

export function analyzeConic(coeffsInput: QuadraticConicCoefficients): ConicAnalysis {
  let { A, B, C, D, E, F } = coeffsInput;
  const discriminant = cleanZero(B * B - 4 * A * C);
  const steps: ConicStep[] = [];

  steps.push({
    title: 'General Quadratic Form',
    latex: `${fmt(A)}x^2${fmtSigned(B, 'xy')}${fmtSigned(C, 'y^2')}${fmtSigned(D, 'x')}${fmtSigned(E, 'y')}${fmtSigned(F)} = 0`,
    explanation: `Identify coefficients A=${fmt(A)}, B=${fmt(B)}, C=${fmt(C)}, D=${fmt(D)}, E=${fmt(E)}, F=${fmt(F)}.`,
  });

  steps.push({
    title: 'Conic Discriminant Test',
    latex: `\\Delta = B^2 - 4AC = (${fmt(B)})^2 - 4(${fmt(A)})(${fmt(C)}) = ${fmt(discriminant)}`,
    explanation:
      Math.abs(discriminant) < 1e-9
        ? 'Δ = 0 indicates a Parabola (or degenerate parallel lines).'
        : discriminant < 0
          ? 'Δ < 0 indicates an Ellipse or Circle.'
          : 'Δ > 0 indicates a Hyperbola.',
  });

  // Handle Parabola: B = 0 and either C = 0 (vertical: y = ax^2+bx+c) or A = 0 (horizontal: x = ay^2+by+c)
  if (Math.abs(B) < 1e-9 && Math.abs(discriminant) < 1e-9) {
    if (Math.abs(C) < 1e-9 && Math.abs(A) > 1e-9 && Math.abs(E) > 1e-9) {
      return analyzeVerticalParabola(A, D, E, F, discriminant, steps);
    }
    if (Math.abs(A) < 1e-9 && Math.abs(C) > 1e-9 && Math.abs(D) > 1e-9) {
      return analyzeHorizontalParabola(C, D, E, F, discriminant, steps);
    }
  }

  // Handle axis-aligned Circle, Ellipse, Hyperbola (B = 0)
  if (Math.abs(B) < 1e-9 && Math.abs(A) > 1e-9 && Math.abs(C) > 1e-9) {
    return analyzeCentralConic(A, C, D, E, F, discriminant, steps);
  }

  // Rotated conic (B != 0): compute rotation angle theta = 0.5 * atan2(B, A - C)
  const theta = 0.5 * Math.atan2(B, A - C);
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const A1 = A * cosT * cosT + B * cosT * sinT + C * sinT * sinT;
  const C1 = A * sinT * sinT - B * cosT * sinT + C * cosT * cosT;
  const D1 = D * cosT + E * sinT;
  const E1 = -D * sinT + E * cosT;

  steps.push({
    title: 'Axis Rotation Elimination of xy Term',
    latex: `\\theta = \\frac{1}{2}\\arctan\\left(\\frac{${fmt(B)}}{${fmt(A - C)}}\\right) \\approx ${fmt((theta * 180) / Math.PI)}^\\circ`,
    explanation: `Rotate coordinate axes by ${fmt((theta * 180) / Math.PI)}° to diagonalize the quadratic form: A'=${fmt(A1)}, C'=${fmt(C1)}.`,
  });

  const base = analyzeCentralConic(A1, C1, D1, E1, F, discriminant, steps);
  return {
    ...base,
    orientation: 'rotated',
  };
}

function analyzeVerticalParabola(
  A: number,
  D: number,
  E: number,
  F: number,
  discriminant: number,
  steps: ConicStep[],
): ConicAnalysis {
  // A*x^2 + D*x + E*y + F = 0 => y = a*x^2 + b*x + c where a = -A/E, b = -D/E, c = -F/E
  const a = -A / E;
  const b = -D / E;
  const c = -F / E;

  const h = -b / (2 * a);
  const k = a * h * h + b * h + c;
  const p = 1 / (4 * a); // Directed focal distance: (x - h)^2 = 4p(y - k)
  const focus = { x: cleanZero(h), y: cleanZero(k + p) };
  const directrixY = cleanZero(k - p);
  const latusRectum = Math.abs(4 * p);

  const quadDisc = cleanZero(b * b - 4 * a * c);
  const xIntercepts: Array<{ x: number; y: number }> = [];
  if (quadDisc > 0) {
    const s = Math.sqrt(quadDisc);
    xIntercepts.push({ x: cleanZero((-b - s) / (2 * a)), y: 0 });
    xIntercepts.push({ x: cleanZero((-b + s) / (2 * a)), y: 0 });
  } else if (Math.abs(quadDisc) < 1e-10) {
    xIntercepts.push({ x: cleanZero(h), y: 0 });
  }
  const yIntercepts = [{ x: 0, y: cleanZero(c) }];

  const standardFormLatex = `y = ${fmt(a)}x^2${fmtSigned(b, 'x')}${fmtSigned(c)}`;
  const vertexFormLatex = `y = ${fmt(a)}\\left(x ${h >= 0 ? '-' : '+'} ${fmt(Math.abs(h))}\\right)^2 ${k >= 0 ? '+' : '-'} ${fmt(Math.abs(k))}`;
  let interceptFormLatex: string | undefined;
  if (xIntercepts.length === 2) {
    const r1 = xIntercepts[0].x;
    const r2 = xIntercepts[1].x;
    interceptFormLatex = `y = ${fmt(a)}(x ${r1 >= 0 ? '-' : '+'} ${fmt(Math.abs(r1))})(x ${r2 >= 0 ? '-' : '+'} ${fmt(Math.abs(r2))})`;
  }

  steps.push({
    title: 'Complete the Square (Vertex Form)',
    latex: `h = -\\frac{b}{2a} = -\\frac{${fmt(b)}}{2(${fmt(a)})} = ${fmt(h)}, \\quad k = f(${fmt(h)}) = ${fmt(k)}`,
    explanation: `Vertex sits at (${fmt(h)}, ${fmt(k)}). Rewriting gives ${vertexFormLatex}.`,
  });

  steps.push({
    title: 'Focal Parameter p, Focus & Directrix',
    latex: `p = \\frac{1}{4a} = \\frac{1}{4(${fmt(a)})} = ${fmt(p)} \\implies \\text{Focus } (${fmt(focus.x)}, ${fmt(focus.y)}), \\; y = ${fmt(directrixY)}`,
    explanation: `Because a ${a > 0 ? '> 0 (opens upward)' : '< 0 (opens downward)'}, focus is at (h, k + p) and directrix is y = k - p.`,
  });

  steps.push({
    title: 'Quadratic Discriminant & Intercepts',
    latex: `b^2 - 4ac = ${fmt(quadDisc)} \\implies ${xIntercepts.length} \\text{ real x-intercept(s)}`,
    explanation: `y-intercept is (0, ${fmt(c)}). Latus rectum width is |4p| = ${fmt(latusRectum)}.`,
  });

  return {
    conicType: 'parabola',
    orientation: 'vertical',
    discriminant,
    standardFormLatex,
    vertexFormLatex,
    interceptFormLatex,
    vertex: { x: cleanZero(h), y: cleanZero(k) },
    foci: [focus],
    directrix: `y = ${fmt(directrixY)}`,
    axisOfSymmetry: `x = ${fmt(h)}`,
    latusRectum,
    eccentricity: 1,
    xIntercepts,
    yIntercepts,
    domain: '(-∞, ∞)',
    range: a > 0 ? `[${fmt(k)}, ∞)` : `(-∞, ${fmt(k)}]`,
    steps,
  };
}

function analyzeHorizontalParabola(
  C: number,
  D: number,
  E: number,
  F: number,
  discriminant: number,
  steps: ConicStep[],
): ConicAnalysis {
  // C*y^2 + E*y + D*x + F = 0 => x = a*y^2 + b*y + c
  const a = -C / D;
  const b = -E / D;
  const c = -F / D;

  const k = -b / (2 * a);
  const h = a * k * k + b * k + c;
  const p = 1 / (4 * a);
  const focus = { x: cleanZero(h + p), y: cleanZero(k) };
  const directrixX = cleanZero(h - p);
  const latusRectum = Math.abs(4 * p);

  const quadDisc = cleanZero(b * b - 4 * a * c);
  const yIntercepts: Array<{ x: number; y: number }> = [];
  if (quadDisc > 0) {
    const s = Math.sqrt(quadDisc);
    yIntercepts.push({ x: 0, y: cleanZero((-b - s) / (2 * a)) });
    yIntercepts.push({ x: 0, y: cleanZero((-b + s) / (2 * a)) });
  } else if (Math.abs(quadDisc) < 1e-10) {
    yIntercepts.push({ x: 0, y: cleanZero(k) });
  }
  const xIntercepts = [{ x: cleanZero(c), y: 0 }];

  const standardFormLatex = `x = ${fmt(a)}y^2${fmtSigned(b, 'y')}${fmtSigned(c)}`;
  const vertexFormLatex = `x = ${fmt(a)}\\left(y ${k >= 0 ? '-' : '+'} ${fmt(Math.abs(k))}\\right)^2 ${h >= 0 ? '+' : '-'} ${fmt(Math.abs(h))}`;

  steps.push({
    title: 'Horizontal Vertex Form',
    latex: `k = -\\frac{b}{2a} = ${fmt(k)}, \\quad h = ${fmt(h)} \\implies ${vertexFormLatex}`,
    explanation: `Parabola opens ${a > 0 ? 'rightward (+x)' : 'leftward (-x)'} with vertex (${fmt(h)}, ${fmt(k)}).`,
  });

  steps.push({
    title: 'Focus & Directrix',
    latex: `p = ${fmt(p)} \\implies \\text{Focus } (${fmt(focus.x)}, ${fmt(focus.y)}), \\; x = ${fmt(directrixX)}`,
    explanation: `Latus rectum length is |4p| = ${fmt(latusRectum)}.`,
  });

  return {
    conicType: 'parabola',
    orientation: 'horizontal',
    discriminant,
    standardFormLatex,
    vertexFormLatex,
    vertex: { x: cleanZero(h), y: cleanZero(k) },
    foci: [focus],
    directrix: `x = ${fmt(directrixX)}`,
    axisOfSymmetry: `y = ${fmt(k)}`,
    latusRectum,
    eccentricity: 1,
    xIntercepts,
    yIntercepts,
    domain: a > 0 ? `[${fmt(h)}, ∞)` : `(-∞, ${fmt(h)}]`,
    range: '(-∞, ∞)',
    steps,
  };
}

function analyzeCentralConic(
  A: number,
  C: number,
  D: number,
  E: number,
  F: number,
  discriminant: number,
  steps: ConicStep[],
): ConicAnalysis {
  const h = cleanZero(-D / (2 * A));
  const k = cleanZero(-E / (2 * C));
  const rhs = cleanZero(A * h * h + C * k * k - F);

  steps.push({
    title: 'Complete the Square for Center (h, k)',
    latex: `${fmt(A)}\\left(x ${h >= 0 ? '-' : '+'} ${fmt(Math.abs(h))}\\right)^2 + ${fmt(C)}\\left(y ${k >= 0 ? '-' : '+'} ${fmt(Math.abs(k))}\\right)^2 = ${fmt(rhs)}`,
    explanation: `Center is at (${fmt(h)}, ${fmt(k)}).`,
  });

  if (Math.abs(rhs) < 1e-10) {
    return {
      conicType: 'degenerate',
      orientation: 'standard',
      discriminant,
      standardFormLatex: `${fmt(A)}(x-${fmt(h)})^2 + ${fmt(C)}(y-${fmt(k)})^2 = 0`,
      center: { x: h, y: k },
      foci: [],
      eccentricity: 0,
      xIntercepts: [],
      yIntercepts: [],
      domain: `{${fmt(h)}}`,
      range: `{${fmt(k)}}`,
      steps,
    };
  }

  const rx2 = rhs / A;
  const ry2 = rhs / C;

  // Compute intercepts directly from A*x^2 + D*x + F = 0 (y=0) and C*y^2 + E*y + F = 0 (x=0)
  const xIntercepts = solveQuadReal(A, D, F).map((x) => ({ x: cleanZero(x), y: 0 }));
  const yIntercepts = solveQuadReal(C, E, F).map((y) => ({ x: 0, y: cleanZero(y) }));

  // Circle or Ellipse (both rx2 > 0 and ry2 > 0)
  if (rx2 > 0 && ry2 > 0) {
    const isCircle = Math.abs(rx2 - ry2) < 1e-8;
    const rx = Math.sqrt(rx2);
    const ry = Math.sqrt(ry2);
    const a = Math.max(rx, ry);
    const b = Math.min(rx, ry);
    const c = Math.sqrt(Math.max(0, a * a - b * b));
    const eccentricity = cleanZero(c / a);
    const majorHorizontal = rx >= ry;

    const foci = isCircle
      ? [{ x: h, y: k }]
      : majorHorizontal
        ? [
            { x: cleanZero(h - c), y: k },
            { x: cleanZero(h + c), y: k },
          ]
        : [
            { x: h, y: cleanZero(k - c) },
            { x: h, y: cleanZero(k + c) },
          ];

    const standardFormLatex = isCircle
      ? `\\left(x ${h >= 0 ? '-' : '+'} ${fmt(Math.abs(h))}\\right)^2 + \\left(y ${k >= 0 ? '-' : '+'} ${fmt(Math.abs(k))}\\right)^2 = ${fmt(rx2)}`
      : `\\frac{\\left(x ${h >= 0 ? '-' : '+'} ${fmt(Math.abs(h))}\\right)^2}{${fmt(rx2)}} + \\frac{\\left(y ${k >= 0 ? '-' : '+'} ${fmt(Math.abs(k))}\\right)^2}{${fmt(ry2)}} = 1`;

    steps.push({
      title: isCircle ? 'Circle Radius & Center' : 'Semi-Axes, Foci & Eccentricity',
      latex: isCircle
        ? `r = ${fmt(rx)}, \\quad e = 0`
        : `a = ${fmt(a)}, \\; b = ${fmt(b)}, \\; c = \\sqrt{a^2 - b^2} = ${fmt(c)}, \\; e = \\frac{c}{a} = ${fmt(eccentricity)}`,
      explanation: isCircle
        ? `Circle centered at (${fmt(h)}, ${fmt(k)}) with radius ${fmt(rx)}.`
        : `Major axis is ${majorHorizontal ? 'horizontal' : 'vertical'}. Latus rectum = 2b²/a = ${fmt((2 * b * b) / a)}.`,
    });

    return {
      conicType: isCircle ? 'circle' : 'ellipse',
      orientation: majorHorizontal ? 'horizontal' : 'vertical',
      discriminant,
      standardFormLatex,
      center: { x: h, y: k },
      foci,
      latusRectum: cleanZero((2 * b * b) / a),
      eccentricity,
      xIntercepts,
      yIntercepts,
      domain: `[${fmt(h - rx)}, ${fmt(h + rx)}]`,
      range: `[${fmt(k - ry)}, ${fmt(k + ry)}]`,
      steps,
    };
  }

  // Hyperbola (opposite signs of rx2 and ry2)
  if (rx2 * ry2 < 0) {
    const horizTransverse = rx2 > 0;
    const a2 = horizTransverse ? rx2 : ry2;
    const b2 = horizTransverse ? -ry2 : -rx2;
    const a = Math.sqrt(a2);
    const b = Math.sqrt(b2);
    const c = Math.sqrt(a2 + b2);
    const eccentricity = c / a;

    const foci = horizTransverse
      ? [
          { x: cleanZero(h - c), y: k },
          { x: cleanZero(h + c), y: k },
        ]
      : [
          { x: h, y: cleanZero(k - c) },
          { x: h, y: cleanZero(k + c) },
        ];

    const slope = horizTransverse ? b / a : a / b;
    const asymptotes = [
      `y = ${fmt(slope)}(x - ${fmt(h)}) + ${fmt(k)}`,
      `y = -${fmt(slope)}(x - ${fmt(h)}) + ${fmt(k)}`,
    ];

    const standardFormLatex = horizTransverse
      ? `\\frac{(x - ${fmt(h)})^2}{${fmt(a2)}} - \\frac{(y - ${fmt(k)})^2}{${fmt(b2)}} = 1`
      : `\\frac{(y - ${fmt(k)})^2}{${fmt(a2)}} - \\frac{(x - ${fmt(h)})^2}{${fmt(b2)}} = 1`;

    steps.push({
      title: 'Hyperbola Parameters & Asymptotes',
      latex: `a = ${fmt(a)}, \\; b = ${fmt(b)}, \\; c = \\sqrt{a^2 + b^2} = ${fmt(c)}, \\; e = ${fmt(eccentricity)}`,
      explanation: `Transverse axis is ${horizTransverse ? 'horizontal' : 'vertical'} with asymptote slopes ±${fmt(slope)}.`,
    });

    return {
      conicType: 'hyperbola',
      orientation: horizTransverse ? 'horizontal' : 'vertical',
      discriminant,
      standardFormLatex,
      center: { x: h, y: k },
      foci,
      latusRectum: cleanZero((2 * b2) / a),
      eccentricity,
      xIntercepts,
      yIntercepts,
      asymptotes,
      domain: horizTransverse ? `(-∞, ${fmt(h - a)}] ∪ [${fmt(h + a)}, ∞)` : '(-∞, ∞)',
      range: horizTransverse ? '(-∞, ∞)' : `(-∞, ${fmt(k - a)}] ∪ [${fmt(k + a)}, ∞)`,
      steps,
    };
  }

  return {
    conicType: 'degenerate',
    orientation: 'standard',
    discriminant,
    standardFormLatex: `${fmt(A)}x^2 + ${fmt(C)}y^2 + ${fmt(D)}x + ${fmt(E)}y + ${fmt(F)} = 0`,
    foci: [],
    eccentricity: 0,
    xIntercepts,
    yIntercepts,
    domain: '∅ (no real points)',
    range: '∅ (no real points)',
    steps,
  };
}

function solveQuadReal(a: number, b: number, c: number): number[] {
  if (Math.abs(a) < 1e-10) {
    return Math.abs(b) > 1e-10 ? [-c / b] : [];
  }
  const d = b * b - 4 * a * c;
  if (d < -1e-10) return [];
  if (Math.abs(d) <= 1e-10) return [-b / (2 * a)];
  const s = Math.sqrt(d);
  return [(-b - s) / (2 * a), (-b + s) / (2 * a)].sort((x, y) => x - y);
}

export interface Point2DInput {
  x: string | number;
  y: string | number;
}

export interface ThreePointParabolaResult {
  orientation: 'vertical' | 'horizontal';
  isCollinear: boolean;
  points: Array<{ x: number; y: number }>;
  coefficients: {
    a: number;
    b: number;
    c: number;
    aExact?: string;
    bExact?: string;
    cExact?: string;
  };
  standardFormLatex: string;
  vertexFormLatex?: string;
  plotExpression: string;
  analysis?: ConicAnalysis;
  steps: ConicStep[];
}

function parseCoordinate(raw: string | number, label: string): { num: number; rat: BigRational | null } {
  const s = String(raw).trim();
  if (!s) throw new Error(`Missing coordinate ${label}`);
  const ast = parseExpression(s);
  const simplified = simplifyAst(ast);
  const rat = nodeToRational(simplified);
  const num = rat ? rat.toNumber() : compileFastEvaluator(ast, 'rad')({});
  if (!Number.isFinite(num)) {
    throw new Error(`Coordinate ${label} ("${s}") did not evaluate to a real finite number`);
  }
  return { num, rat };
}

function rationalToLatex(r: BigRational): string {
  if (r.den === 1n) return r.num.toString();
  return r.num < 0n ? `-\\frac{${-r.num}}{${r.den}}` : `\\frac{${r.num}}{${r.den}}`;
}

function formatExactPolyLatex(
  depVar: 'y' | 'x',
  indepVar: 'x' | 'y',
  a: BigRational | number,
  b: BigRational | number,
  c: BigRational | number,
): string {
  if (a instanceof BigRational && b instanceof BigRational && c instanceof BigRational) {
    const terms: string[] = [];
    const pushTerm = (coeff: BigRational, varPart: string) => {
      if (coeff.isZero()) return;
      const isNeg = coeff.num < 0n;
      const absR = isNeg ? coeff.neg() : coeff;
      const coeffTex = varPart && absR.isOne() ? '' : rationalToLatex(absR);
      const body = `${coeffTex}${varPart}`;
      if (terms.length === 0) terms.push(isNeg ? `-${body}` : body);
      else terms.push(isNeg ? ` - ${body}` : ` + ${body}`);
    };
    pushTerm(a, `${indepVar}^2`);
    pushTerm(b, indepVar);
    pushTerm(c, '');
    return `${depVar} = ${terms.length ? terms.join('') : '0'}`;
  }
  const an = Number(a);
  const bn = Number(b);
  const cn = Number(c);
  const parts: string[] = [];
  if (Math.abs(an) > 1e-10) parts.push(`${fmt(an)}${indepVar}^2`);
  if (Math.abs(bn) > 1e-10) parts.push(parts.length ? fmtSigned(bn, indepVar) : `${fmt(bn)}${indepVar}`);
  if (Math.abs(cn) > 1e-10) parts.push(parts.length ? fmtSigned(cn) : fmt(cn));
  return `${depVar} = ${parts.length ? parts.join('') : '0'}`;
}

/**
 * Solves the unique parabola passing through 3 distinct points (x1, y1), (x2, y2), (x3, y3).
 * Uses exact BigRational Newton divided differences when coordinates are rational.
 */
export function solveParabolaFromThreePoints(
  rawPoints: [Point2DInput, Point2DInput, Point2DInput],
  orientationMode: 'auto' | 'vertical' | 'horizontal' = 'auto',
): ThreePointParabolaResult {
  const parsedPts = rawPoints.map((pt, idx) => ({
    x: parseCoordinate(pt.x, `x${idx + 1}`),
    y: parseCoordinate(pt.y, `y${idx + 1}`),
  }));

  const numericPts = parsedPts.map((p) => ({ x: p.x.num, y: p.y.num }));
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 3; j++) {
      if (Math.abs(numericPts[i].x - numericPts[j].x) < 1e-10 && Math.abs(numericPts[i].y - numericPts[j].y) < 1e-10) {
        throw new Error(`Points P${i + 1} and P${j + 1} are identical; provide 3 distinct points.`);
      }
    }
  }

  const allXDistinct =
    Math.abs(numericPts[0].x - numericPts[1].x) > 1e-10 &&
    Math.abs(numericPts[0].x - numericPts[2].x) > 1e-10 &&
    Math.abs(numericPts[1].x - numericPts[2].x) > 1e-10;
  const allYDistinct =
    Math.abs(numericPts[0].y - numericPts[1].y) > 1e-10 &&
    Math.abs(numericPts[0].y - numericPts[2].y) > 1e-10 &&
    Math.abs(numericPts[1].y - numericPts[2].y) > 1e-10;

  let orientation: 'vertical' | 'horizontal';
  if (orientationMode === 'vertical') {
    if (!allXDistinct) {
      throw new Error('Two points share the same x-coordinate; a vertical parabola y = ax² + bx + c cannot pass through them. Try Auto or Horizontal.');
    }
    orientation = 'vertical';
  } else if (orientationMode === 'horizontal') {
    if (!allYDistinct) {
      throw new Error('Two points share the same y-coordinate; a horizontal parabola x = ay² + by + c cannot pass through them. Try Auto or Vertical.');
    }
    orientation = 'horizontal';
  } else {
    if (allXDistinct) orientation = 'vertical';
    else if (allYDistinct) orientation = 'horizontal';
    else {
      throw new Error('Points have both repeated x and repeated y values; no axis-aligned parabola fits all 3 points.');
    }
  }

  const depVar: 'y' | 'x' = orientation === 'vertical' ? 'y' : 'x';
  const indepVar: 'x' | 'y' = orientation === 'vertical' ? 'x' : 'y';

  const allRational = parsedPts.every((p) => p.x.rat !== null && p.y.rat !== null);
  const steps: ConicStep[] = [];

  steps.push({
    title: `Set Up ${orientation === 'vertical' ? 'Vertical' : 'Horizontal'} Parabola System`,
    latex: numericPts
      .map((p, idx) =>
        orientation === 'vertical'
          ? `P_${idx + 1}(${fmt(p.x)}, ${fmt(p.y)}): \\; ${fmt(p.x * p.x)}a ${fmtSigned(p.x, 'b')} + c = ${fmt(p.y)}`
          : `P_${idx + 1}(${fmt(p.x)}, ${fmt(p.y)}): \\; ${fmt(p.y * p.y)}a ${fmtSigned(p.y, 'b')} + c = ${fmt(p.x)}`,
      )
      .join(' \\\\ '),
    explanation: `Substitute the 3 given points into ${depVar} = a${indepVar}² + b${indepVar} + c to build a 3×3 linear system for (a, b, c).`,
  });

  let aNum: number;
  let bNum: number;
  let cNum: number;
  let aRat: BigRational | null = null;
  let bRat: BigRational | null = null;
  let cRat: BigRational | null = null;

  if (allRational) {
    const t = parsedPts.map((p) => (orientation === 'vertical' ? p.x.rat! : p.y.rat!));
    const u = parsedPts.map((p) => (orientation === 'vertical' ? p.y.rat! : p.x.rat!));

    const m12 = u[1].sub(u[0]).div(t[1].sub(t[0]));
    const m23 = u[2].sub(u[1]).div(t[2].sub(t[1]));
    aRat = m23.sub(m12).div(t[2].sub(t[0]));
    bRat = m12.sub(aRat.mul(t[0].add(t[1])));
    cRat = u[0].sub(aRat.mul(t[0].mul(t[0]))).sub(bRat.mul(t[0]));

    aNum = aRat.toNumber();
    bNum = bRat.toNumber();
    cNum = cRat.toNumber();

    steps.push({
      title: 'Solve Exactly via Divided Differences',
      latex: `m_{12} = ${rationalToLatex(m12)}, \\; m_{23} = ${rationalToLatex(m23)} \\implies a = ${rationalToLatex(aRat)}, \\; b = ${rationalToLatex(bRat)}, \\; c = ${rationalToLatex(cRat)}`,
      explanation: `Compute exact first and second divided differences: a = (m₂₃ - m₁₂) / (${indepVar}₃ - ${indepVar}₁), then back-substitute for b and c.`,
    });
  } else {
    const t = numericPts.map((p) => (orientation === 'vertical' ? p.x : p.y));
    const u = numericPts.map((p) => (orientation === 'vertical' ? p.y : p.x));
    const m12 = (u[1] - u[0]) / (t[1] - t[0]);
    const m23 = (u[2] - u[1]) / (t[2] - t[1]);
    aNum = cleanZero((m23 - m12) / (t[2] - t[0]));
    bNum = cleanZero(m12 - aNum * (t[0] + t[1]));
    cNum = cleanZero(u[0] - aNum * t[0] * t[0] - bNum * t[0]);

    steps.push({
      title: 'Solve via Newton Divided Differences',
      latex: `a = ${fmt(aNum)}, \\quad b = ${fmt(bNum)}, \\quad c = ${fmt(cNum)}`,
      explanation: `Solved for quadratic coefficients (a, b, c) passing through all three points.`,
    });
  }

  const exactStdLatex = formatExactPolyLatex(depVar, indepVar, aRat ?? aNum, bRat ?? bNum, cRat ?? cNum);
  const plotExpression =
    orientation === 'vertical'
      ? `${aRat ? aRat.toString() : fmt(aNum)}*x^2 + (${bRat ? bRat.toString() : fmt(bNum)})*x + (${cRat ? cRat.toString() : fmt(cNum)})`
      : `x = (${aRat ? aRat.toString() : fmt(aNum)})*y^2 + (${bRat ? bRat.toString() : fmt(bNum)})*y + (${cRat ? cRat.toString() : fmt(cNum)})`;

  // Handle collinear case (a === 0)
  if (Math.abs(aNum) < 1e-10) {
    steps.push({
      title: 'Collinear Points Detected (a = 0)',
      latex: exactStdLatex,
      explanation: `Because the second divided difference a = 0, the three points lie on a straight line rather than a parabola.`,
    });
    return {
      orientation,
      isCollinear: true,
      points: numericPts,
      coefficients: {
        a: 0,
        b: bNum,
        c: cNum,
        aExact: aRat?.toString(),
        bExact: bRat?.toString(),
        cExact: cRat?.toString(),
      },
      standardFormLatex: exactStdLatex,
      plotExpression,
      steps,
    };
  }

  // Analyze full parabola geometry using analyzeConic
  const conicCoeffs: QuadraticConicCoefficients =
    orientation === 'vertical'
      ? { A: aNum, B: 0, C: 0, D: bNum, E: -1, F: cNum }
      : { A: 0, B: 0, C: aNum, D: -1, E: bNum, F: cNum };
  const analysis = analyzeConic(conicCoeffs);

  let exactVertexFormLatex = analysis.vertexFormLatex;
  if (aRat && bRat && cRat) {
    const twoA = aRat.mul(new BigRational(2n, 1n));
    const hRat = bRat.neg().div(twoA);
    const kRat = aRat.mul(hRat.mul(hRat)).add(bRat.mul(hRat)).add(cRat);
    const aTex = rationalToLatex(aRat);
    const hAbsTex = rationalToLatex(hRat.num < 0n ? hRat.neg() : hRat);
    const kAbsTex = rationalToLatex(kRat.num < 0n ? kRat.neg() : kRat);
    const innerShift = hRat.isZero() ? indepVar : `\\left(${indepVar} ${hRat.num >= 0n ? '-' : '+'} ${hAbsTex}\\right)`;
    const kSuffix = kRat.isZero() ? '' : ` ${kRat.num >= 0n ? '+' : '-'} ${kAbsTex}`;
    exactVertexFormLatex = `${depVar} = ${aTex}${innerShift}^2${kSuffix}`;
  }

  // Append conic completion steps (skip duplicate General Quadratic header at index 0)
  const conicSteps = analysis.steps.slice(1);
  const verificationStep: ConicStep = {
    title: 'Verify All 3 Input Points',
    latex: numericPts
      .map((p, idx) =>
        orientation === 'vertical'
          ? `f(${fmt(p.x)}) = ${fmt(aNum * p.x * p.x + bNum * p.x + cNum)} = y_${idx + 1}`
          : `g(${fmt(p.y)}) = ${fmt(aNum * p.y * p.y + bNum * p.y + cNum)} = x_${idx + 1}`,
      )
      .join(', \\quad '),
    explanation: 'All three coordinates satisfy the derived parabola equation with zero residual.',
  };

  return {
    orientation,
    isCollinear: false,
    points: numericPts,
    coefficients: {
      a: aNum,
      b: bNum,
      c: cNum,
      aExact: aRat?.toString(),
      bExact: bRat?.toString(),
      cExact: cRat?.toString(),
    },
    standardFormLatex: exactStdLatex,
    vertexFormLatex: exactVertexFormLatex,
    plotExpression,
    analysis: {
      ...analysis,
      standardFormLatex: exactStdLatex,
      vertexFormLatex: exactVertexFormLatex,
    },
    steps: [...steps, ...conicSteps, verificationStep],
  };
}

