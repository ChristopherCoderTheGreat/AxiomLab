export type WorkspaceTab = 'calculate' | 'handwrite' | 'graph' | 'solvers';

export type DisplayFormatMode = 'desktop' | 'mobile';

export type AngleMode = 'rad' | 'deg' | 'grad';

export type NotationMode = 'auto' | 'scientific' | 'engineering' | 'standard';

export type MathNode =
  | { type: 'number'; value: string } // Raw decimal/integer string to preserve 1000-digit literals
  | { type: 'constant'; name: ConstantId }
  | { type: 'imaginary' } // Complex imaginary unit i (i^2 = -1)
  | { type: 'symbol'; name: string }
  | { type: 'unary'; op: '-' | '+' | '!'; arg: MathNode }
  | { type: 'binary'; op: '+' | '-' | '*' | '/' | '^' | '=' | 'mod'; left: MathNode; right: MathNode }
  | { type: 'call'; name: string; args: MathNode[] };

export type ConstantId =
  | 'pi'
  | 'e'
  | 'phi'
  | 'g'
  | 'c'
  | 'h'
  | 'hbar'
  | 'k_B'
  | 'N_A'
  | 'G'
  | 'eps_0'
  | 'mu_0'
  | 'q_e'
  | 'm_e'
  | 'R_gas'
  | 'tau';

export interface PhysicalConstant {
  id: ConstantId;
  symbol: string;
  latex: string;
  name: string;
  unit: string;
  category: 'mathematical' | 'universal' | 'electromagnetic' | 'thermodynamic' | 'mechanics';
  exactDefinition: string;
  /** Exact decimal string or formula description for 1,000-digit evaluation */
  valuePreview: string;
}

export interface SymbolicResult {
  simplifiedAst: MathNode | null;
  simplifiedText: string;
  simplifiedLatex: string;
  expandedText?: string;
  expandedLatex?: string;
  factoredText?: string;
  factoredLatex?: string;
  derivativeText?: string;
  derivativeLatex?: string;
  integralText?: string;
  integralLatex?: string;
  taylorText?: string;
  taylorLatex?: string;
  steps: string[];
  exactNumericValue?: string; // Evaluated from simplified AST for cross-check
}

export interface ComplexCircleRoot {
  k: number;
  real: string;
  imag: string;
  angleDeg: string;
  angleGrad?: string;
  angleRad?: string;
  formatted: string;
}

export interface ComplexBigDecInfo {
  isPureImaginary: boolean;
  realFormatted: string;
  imagFormatted: string;
  realGrouped: string;
  imagGrouped: string;
  rectangularFormatted: string;
  rectangularGrouped: string;
  polarMagnitude: string;
  polarAngleRad: string;
  polarAngleDeg: string;
  polarAngleGrad?: string;
  verificationPowered?: string;
  rootKind: 'principal_complex' | 'real_and_complex' | 'complex_arithmetic';
  realRoot?: string;
  sampleCircleRoots?: ComplexCircleRoot[];
  totalRootCount?: number;
  angularStepDeg?: string;
}

export interface BigDecResult {
  formatted: string;
  fullDigits: string;
  grouped: string;
  significand: string;
  exponent: number;
  isExactInteger: boolean;
  precisionDigits: number;
  elapsedMs: number;
  scientificFormatted?: string;
  scientificGrouped?: string;
  scientificE?: string;
  scientificLatex?: string;
  engineeringFormatted?: string;
  engineeringLatex?: string;
  standardFormatted?: string;
  standardGrouped?: string;
  complex?: ComplexBigDecInfo;
}

export interface CrossVerificationReport {
  status: 'verified' | 'numeric_only' | 'symbolic_only' | 'equation_solved' | 'mismatch_warning';
  agreementDigits: number;
  maxErrorBound: string;
  summary: string;
}

export interface BruteForceRoot {
  x: string;
  xNumeric: number;
  residual: string;
  multiplicityHint: number;
  kind: 'root' | 'extrema_min' | 'extrema_max' | 'inflection' | 'intersection';
  y?: number;
}

export interface ComplexRoot {
  re: number;
  im: number;
  residual: number;
}

export interface BruteForceResult {
  roots: BruteForceRoot[];
  complexRoots: ComplexRoot[];
  extrema: BruteForceRoot[];
  inflections: BruteForceRoot[];
  scannedIntervals: number;
  elapsedMs: number;
  cancelled: boolean;
}

export interface DualEngineResponse {
  id: string;
  input: string;
  inputLatex: string;
  isEquation: boolean;
  angleMode: AngleMode;
  precisionDigits: number;
  bigDec: BigDecResult | null;
  symbolic: SymbolicResult | null;
  verification: CrossVerificationReport;
  bruteForce: BruteForceResult | null;
  bareRootNotice?: string;
  error?: string;
}

export interface HistoryEntry {
  id: string;
  timestamp: number;
  input: string;
  inputLatex: string;
  resultPreview: string;
  symbolicLatex?: string;
  precisionDigits: number;
  source: 'keypad' | 'handwriting' | 'solver';
}

/* ---------------- Handwriting Types ---------------- */

export interface StrokePoint {
  x: number;
  y: number;
  t: number;
  pressure: number;
}

export interface Stroke {
  id: string;
  points: StrokePoint[];
  smoothed: StrokePoint[];
  bbox: BoundingBox;
}

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
}

export interface SymbolCandidate {
  symbol: string;
  latex: string;
  confidence: number;
}

export interface RecognizedGlyph {
  id: string;
  strokeIds: string[];
  bbox: BoundingBox;
  symbol: string;
  latex: string;
  confidence: number;
  candidates: SymbolCandidate[];
}

export interface SpatialRecognitionResult {
  glyphs: RecognizedGlyph[];
  latex: string;
  expression: string;
  ast: MathNode | null;
}

/* ---------------- Graphing Types ---------------- */

export type Plot2DType = 'explicit' | 'implicit' | 'polar' | 'parametric';

export interface Plot2DEquation {
  id: string;
  type: Plot2DType;
  expr: string;
  exprY?: string; // For parametric (x(t), y(t))
  color: string;
  visible: boolean;
  tMin?: number;
  tMax?: number;
}

export interface CriticalPoint2D {
  equationId: string;
  kind: 'root' | 'y_intercept' | 'min' | 'max' | 'intersection';
  x: number;
  y: number;
  label: string;
}

export interface Viewport2D {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

export interface PlotPoint2D {
  id: string;
  x: number;
  y: number;
  label?: string;
  color?: string;
  source?: 'manual' | 'solver' | 'critical';
}

export interface ShadedRegion2D {
  id: string;
  expr: string;
  xMin: number;
  xMax: number;
  color?: string;
  label?: string;
}

export interface SolverGraphPayload {
  id: string;
  title: string;
  equations: Array<{
    expr: string;
    type: Plot2DType;
    exprY?: string;
    color?: string;
  }>;
  points: PlotPoint2D[];
  shadedRegions?: ShadedRegion2D[];
  viewport?: Viewport2D;
  replaceExisting?: boolean;
}

export type SolverIncomingRequest =
  | {
      kind: 'calculus';
      mode?: CalculusOperation;
      expression: string;
      variable?: string;
      approach?: string;
    }
  | {
      kind: 'three_points';
      points: Array<{ x: string; y: string }>;
    }
  | {
      kind: 'conic_equation';
      equation: string;
    }
  | {
      kind: 'regression';
      points: Array<{ x: number; y: number }>;
    };

export type Plot3DType = 'surface' | 'parametric' | 'curve' | 'spherical' | 'cylindrical';

export type Shading3DMode = 'viridis' | 'coolwarm' | 'wireframe' | 'contour';

export interface Plot3DSurface {
  id: string;
  type: Plot3DType;
  exprZ: string;
  exprX?: string;
  exprY?: string;
  visible: boolean;
  shading: Shading3DMode;
  wireframeOverlay: boolean;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  resolution: number;
}

/* ---------------- Solvers Types ---------------- */

export interface ConicStep {
  title: string;
  latex: string;
  explanation: string;
}

export interface ConicAnalysis {
  conicType: 'parabola' | 'circle' | 'ellipse' | 'hyperbola' | 'degenerate';
  orientation: 'vertical' | 'horizontal' | 'rotated' | 'standard';
  discriminant: number;
  standardFormLatex: string;
  vertexFormLatex?: string;
  interceptFormLatex?: string;
  vertex?: { x: number; y: number };
  center?: { x: number; y: number };
  foci: Array<{ x: number; y: number }>;
  directrix?: string;
  axisOfSymmetry?: string;
  latusRectum?: number;
  eccentricity: number;
  xIntercepts: Array<{ x: number; y: number }>;
  yIntercepts: Array<{ x: number; y: number }>;
  asymptotes?: string[];
  domain: string;
  range: string;
  steps: ConicStep[];
}

export type CalculusOperation =
  | 'derivative'
  | 'integral'
  | 'definite_integral'
  | 'limit'
  | 'taylor'
  | 'curve_analysis'
  | 'implicit_diff'
  | 'arc_length'
  | 'riemann_sum'
  | 'series';

export interface CalculusStep {
  title: string;
  rule: string;
  latex: string;
  explanation: string;
  subSteps?: CalculusStep[];
}

export interface CalculusKeyValue {
  label: string;
  value: string;
  latex?: string;
}

export interface CalculusSolveResult {
  operation: CalculusOperation;
  methodBadge: string;
  problemLatex: string;
  resultText: string;
  resultLatex: string;
  numericValue?: string;
  exactNumericValue?: string;
  steps: CalculusStep[];
  highlights: CalculusKeyValue[];
  graphPayload: SolverGraphPayload | null;
}

/* ---------------- Variable Tracking & Batch Solving ---------------- */

export interface TrackedVariable {
  name: string;
  expression: string;
  latex: string;
  numericValue: string | null;
  dependencies: string[];
  error?: string;
  updatedAt: number;
}

export type BatchLineKind = 'assignment' | 'calculus' | 'equation' | 'expression' | 'comment' | 'error';

export interface BatchLineResult {
  lineNumber: number;
  raw: string;
  kind: BatchLineKind;
  label: string;
  resultText: string;
  resultLatex: string;
  formalLatex: string;
  readsVars: string[];
  writesVar?: string;
  elapsedMs: number;
  error?: string;
}

export interface BatchSolveReport {
  lines: BatchLineResult[];
  finalVariables: Record<string, TrackedVariable>;
  combinedLatex: string;
  totalElapsedMs: number;
}

/* ---------------- Worker RPC Types ---------------- */

export type WorkerRequest =
  | {
      id: string;
      type: 'EVALUATE_DUAL';
      payload: {
        input: string;
        precisionDigits: number;
        angleMode: AngleMode;
        solveBounds?: { min: number; max: number };
        variables?: Record<string, string>;
      };
    }
  | {
      id: string;
      type: 'BRUTE_FORCE_SOLVE';
      payload: {
        input: string;
        precisionDigits: number;
        angleMode: AngleMode;
        min: number;
        max: number;
        samples?: number;
      };
    }
  | {
      id: string;
      type: 'CANCEL';
      payload: { targetId: string };
    };

export type WorkerResponse =
  | { id: string; type: 'PROGRESS'; progress: number; stage: string }
  | { id: string; type: 'RESULT_DUAL'; result: DualEngineResponse }
  | { id: string; type: 'RESULT_BRUTE_FORCE'; result: BruteForceResult }
  | { id: string; type: 'ERROR'; error: string };
