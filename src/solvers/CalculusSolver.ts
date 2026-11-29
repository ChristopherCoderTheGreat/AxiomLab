import { brentRoot } from '../engines/bruteforce/NumericalSolver';
import { evaluateAstBigDec } from '../engines/bigdec/BigDecEvaluator';
import { astToLatex, astToText, compileFastEvaluator, parseExpression } from '../engines/parser/Parser';
import {
  computeLimit,
  dependsOn,
  differentiateAst,
  integrateAst,
  rawDiff,
  substituteSymbol,
  taylorSeriesAst,
  tryIntegrationByParts,
  tryPartialFractions,
  tryUSubstitution,
} from '../engines/symbolic/Calculus';
import {
  BigRational,
  expandAst,
  extractUnivariatePoly,
  factorAst,
  nodeToRational,
  nodesEqual,
  polyToAst,
  simplifyAst,
} from '../engines/symbolic/Simplify';
import { computeViewportForPoints } from '../graphing/Plotter2D';
import {
  AngleMode,
  CalculusKeyValue,
  CalculusOperation,
  CalculusSolveResult,
  CalculusStep,
  MathNode,
  PlotPoint2D,
  SolverGraphPayload,
  Viewport2D,
} from '../types/math';

function fmtNum(val: number, digits = 8): string {
  if (!Number.isFinite(val)) return val > 0 ? '∞' : val < 0 ? '-∞' : 'undefined';
  if (Math.abs(val) < 1e-11) return '0';
  if (Number.isInteger(val)) return String(val);
  const rounded = Number(val.toPrecision(digits));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function fmtCoord(val: number): string {
  return fmtNum(val, 5);
}

function toPlotText(ast: MathNode, variable: string): string {
  const normalized =
    variable === 'x' ? ast : substituteSymbol(ast, variable, { type: 'symbol', name: 'x' });
  return astToText(normalized);
}

function makeEvalFn(ast: MathNode, variable: string, angleMode: AngleMode): (x: number) => number {
  const compiled = compileFastEvaluator(ast, angleMode);
  return (x: number) => {
    try {
      return compiled({ [variable]: x });
    } catch {
      return NaN;
    }
  };
}

function buildFunctionViewport(
  fn: (x: number) => number,
  xMin: number,
  xMax: number,
  extraPoints: Array<{ x: number; y: number }> = [],
): Viewport2D {
  const ys: number[] = [];
  const samples = 120;
  for (let i = 0; i <= samples; i++) {
    const x = xMin + (i / samples) * (xMax - xMin);
    const y = fn(x);
    if (Number.isFinite(y) && Math.abs(y) < 1e4) {
      ys.push(y);
    }
  }
  for (const p of extraPoints) {
    if (Number.isFinite(p.y) && Math.abs(p.y) < 1e4) ys.push(p.y);
  }
  if (ys.length === 0) {
    return { xMin, xMax, yMin: -5, yMax: 5 };
  }
  ys.sort((a, b) => a - b);
  // Trim extreme spikes around asymptotes using 5th–95th percentile when spread is huge
  const loIdx = Math.floor(ys.length * 0.03);
  const hiIdx = Math.min(ys.length - 1, Math.ceil(ys.length * 0.97));
  const rawMin = ys[loIdx];
  const rawMax = ys[hiIdx];
  const spanY = Math.max(2, rawMax - rawMin);
  const padY = Math.max(0.8, spanY * 0.22);
  const padX = Math.max(0.6, (xMax - xMin) * 0.14);
  return {
    xMin: xMin - padX,
    xMax: xMax + padX,
    yMin: Math.min(0, rawMin) - padY,
    yMax: Math.max(0, rawMax) + padY,
  };
}

function evalScalarInput(raw: string, angleMode: AngleMode): { numeric: number; ast: MathNode; latex: string; label: string } {
  const clean = raw.trim();
  if (!clean) throw new Error('Expected a numeric expression.');
  const ast = simplifyAst(parseExpression(clean));
  const num = compileFastEvaluator(ast, angleMode)({});
  if (!Number.isFinite(num)) {
    throw new Error(`Expression "${raw}" does not evaluate to a finite real number.`);
  }
  return { numeric: num, ast, latex: astToLatex(ast), label: fmtCoord(num) };
}

function evalBoundInput(
  raw: string,
  angleMode: AngleMode,
): { isInf: boolean; numeric: number; ast: MathNode | null; latex: string; label: string } {
  const clean = raw.trim().toLowerCase();
  if (clean === 'inf' || clean === '+inf' || clean === 'infinity' || clean === '+infinity' || raw.trim() === '∞') {
    return { isInf: true, numeric: Infinity, ast: null, latex: '\\infty', label: '∞' };
  }
  if (clean === '-inf' || clean === '-infinity' || raw.trim() === '-∞') {
    return { isInf: true, numeric: -Infinity, ast: null, latex: '-\\infty', label: '-∞' };
  }
  const ev = evalScalarInput(raw, angleMode);
  return { isInf: false, numeric: ev.numeric, ast: ev.ast, latex: ev.latex, label: ev.label };
}

/* ============================================================================
 * 1. STEP-BY-STEP DIFFERENTIATION TRACER
 * ============================================================================ */

function fnRuleLabel(name: string): string {
  switch (name) {
    case 'sin':
      return 'Sine Derivative Rule';
    case 'cos':
      return 'Cosine Derivative Rule';
    case 'tan':
      return 'Tangent Derivative Rule';
    case 'cot':
      return 'Cotangent Derivative Rule';
    case 'sec':
      return 'Secant Derivative Rule';
    case 'csc':
      return 'Cosecant Derivative Rule';
    case 'asin':
    case 'acos':
    case 'atan':
      return 'Inverse Trigonometric Rule';
    case 'sinh':
    case 'cosh':
    case 'tanh':
    case 'asinh':
    case 'acosh':
    case 'atanh':
      return 'Hyperbolic Derivative Rule';
    case 'exp':
      return 'Exponential Rule';
    case 'ln':
    case 'log':
    case 'log10':
    case 'log2':
      return 'Logarithmic Derivative Rule';
    case 'sqrt':
    case 'cbrt':
    case 'root':
      return 'Radical / Fractional Power Rule';
    default:
      return 'Elementary Function Rule';
  }
}

function traceDerivativeSteps(node: MathNode, v: string, depth = 0): CalculusStep[] {
  const sNode = simplifyAst(node);
  if (depth > 3) return [];

  if (!dependsOn(sNode, v)) {
    return [
      {
        title: `Derivative of constant ${astToText(sNode)}`,
        rule: 'Constant Rule',
        latex: `\\frac{d}{d${v}}\\left[${astToLatex(sNode)}\\right] = 0`,
        explanation: 'The derivative of any constant with respect to ' + v + ' is 0.',
      },
    ];
  }

  if (sNode.type === 'symbol' && sNode.name === v) {
    return [
      {
        title: `Derivative of ${v}`,
        rule: 'Identity / Power Rule',
        latex: `\\frac{d}{d${v}}\\left[${v}\\right] = 1`,
        explanation: `The rate of change of ${v} with respect to itself is 1.`,
      },
    ];
  }

  if (sNode.type === 'unary' && sNode.op === '-') {
    const innerDeriv = differentiateAst(sNode.arg, v);
    return [
      {
        title: 'Negation constant multiple',
        rule: 'Constant Multiple Rule',
        latex: `\\frac{d}{d${v}}\\left[-\\left(${astToLatex(sNode.arg)}\\right)\\right] = -\\frac{d}{d${v}}\\left[${astToLatex(sNode.arg)}\\right] = ${astToLatex(simplifyAst({ type: 'unary', op: '-', arg: innerDeriv }))}`,
        explanation: 'Factor out -1 before differentiating the inner expression.',
        subSteps: traceDerivativeSteps(sNode.arg, v, depth + 1),
      },
    ];
  }

  if (sNode.type === 'binary') {
    const f = sNode.left;
    const g = sNode.right;

    if (sNode.op === '+' || sNode.op === '-') {
      const df = differentiateAst(f, v);
      const dg = differentiateAst(g, v);
      const combined = differentiateAst(sNode, v);
      return [
        {
          title: sNode.op === '+' ? 'Differentiate sum term-by-term' : 'Differentiate difference term-by-term',
          rule: 'Sum / Difference Rule',
          latex: `\\frac{d}{d${v}}\\left[${astToLatex(f)} ${sNode.op} ${astToLatex(g)}\\right] = \\left(${astToLatex(df)}\\right) ${sNode.op} \\left(${astToLatex(dg)}\\right) = ${astToLatex(combined)}`,
          explanation: 'Differentiate each additive term independently and combine the results.',
          subSteps: [
            ...traceDerivativeSteps(f, v, depth + 1),
            ...traceDerivativeSteps(g, v, depth + 1),
          ],
        },
      ];
    }

    if (sNode.op === '*') {
      if (!dependsOn(f, v)) {
        const dg = differentiateAst(g, v);
        const res = differentiateAst(sNode, v);
        return [
          {
            title: `Factor out constant ${astToText(f)}`,
            rule: 'Constant Multiple Rule',
            latex: `\\frac{d}{d${v}}\\left[${astToLatex(f)} \\cdot ${astToLatex(g)}\\right] = ${astToLatex(f)} \\cdot \\frac{d}{d${v}}\\left[${astToLatex(g)}\\right] = ${astToLatex(res)}`,
            explanation: `Pull the constant factor ${astToText(f)} outside the derivative operator.`,
            subSteps:
              dependsOn(g, v) && !(g.type === 'symbol' && g.name === v)
                ? [
                    {
                      title: `Differentiate ${astToText(g)}`,
                      rule: 'Inner Factor',
                      latex: `\\frac{d}{d${v}}\\left[${astToLatex(g)}\\right] = ${astToLatex(dg)}`,
                      explanation: 'Evaluate the derivative of the variable factor.',
                      subSteps: traceDerivativeSteps(g, v, depth + 1),
                    },
                  ]
                : undefined,
          },
        ];
      }
      if (!dependsOn(g, v)) {
        const df = differentiateAst(f, v);
        const res = differentiateAst(sNode, v);
        return [
          {
            title: `Factor out constant ${astToText(g)}`,
            rule: 'Constant Multiple Rule',
            latex: `\\frac{d}{d${v}}\\left[${astToLatex(sNode)}\\right] = ${astToLatex(g)} \\cdot \\left(${astToLatex(df)}\\right) = ${astToLatex(res)}`,
            explanation: `Pull the constant factor ${astToText(g)} outside the derivative operator.`,
            subSteps: traceDerivativeSteps(f, v, depth + 1),
          },
        ];
      }

      const df = differentiateAst(f, v);
      const dg = differentiateAst(g, v);
      const finalDeriv = differentiateAst(sNode, v);
      return [
        {
          title: `Apply Product Rule to (${astToText(f)}) · (${astToText(g)})`,
          rule: 'Product Rule',
          latex: `\\frac{d}{d${v}}[u\\cdot w] = u'w + uw' = \\left(${astToLatex(df)}\\right)\\left(${astToLatex(g)}\\right) + \\left(${astToLatex(f)}\\right)\\left(${astToLatex(dg)}\\right) = ${astToLatex(finalDeriv)}`,
          explanation: `Set u = ${astToText(f)} and w = ${astToText(g)}, compute u' and w', then expand u'w + uw'.`,
          subSteps: [
            {
              title: `Find u' = d/d${v}[${astToText(f)}]`,
              rule: 'First Factor Derivative',
              latex: `u' = ${astToLatex(df)}`,
              explanation: 'Differentiate the first factor u.',
              subSteps: traceDerivativeSteps(f, v, depth + 1),
            },
            {
              title: `Find w' = d/d${v}[${astToText(g)}]`,
              rule: 'Second Factor Derivative',
              latex: `w' = ${astToLatex(dg)}`,
              explanation: 'Differentiate the second factor w.',
              subSteps: traceDerivativeSteps(g, v, depth + 1),
            },
          ],
        },
      ];
    }

    if (sNode.op === '/') {
      if (!dependsOn(g, v)) {
        const df = differentiateAst(f, v);
        const res = differentiateAst(sNode, v);
        return [
          {
            title: `Factor out constant denominator 1/${astToText(g)}`,
            rule: 'Constant Multiple Rule',
            latex: `\\frac{d}{d${v}}\\left[\\frac{${astToLatex(f)}}{${astToLatex(g)}}\\right] = \\frac{1}{${astToLatex(g)}}\\left(${astToLatex(df)}\\right) = ${astToLatex(res)}`,
            explanation: 'Since the denominator is constant, differentiate only the numerator.',
            subSteps: traceDerivativeSteps(f, v, depth + 1),
          },
        ];
      }

      const df = differentiateAst(f, v);
      const dg = differentiateAst(g, v);
      const finalDeriv = differentiateAst(sNode, v);
      return [
        {
          title: `Apply Quotient Rule to (${astToText(f)}) / (${astToText(g)})`,
          rule: 'Quotient Rule',
          latex: `\\frac{d}{d${v}}\\left[\\frac{u}{w}\\right] = \\frac{u'w - uw'}{w^2} = \\frac{\\left(${astToLatex(df)}\\right)\\left(${astToLatex(g)}\\right) - \\left(${astToLatex(f)}\\right)\\left(${astToLatex(dg)}\\right)}{\\left(${astToLatex(g)}\\right)^2} = ${astToLatex(finalDeriv)}`,
          explanation: `Use numerator u = ${astToText(f)} and denominator w = ${astToText(g)}.`,
          subSteps: [
            {
              title: `Numerator derivative u'`,
              rule: 'Numerator',
              latex: `u' = ${astToLatex(df)}`,
              explanation: 'Differentiate the numerator u.',
              subSteps: traceDerivativeSteps(f, v, depth + 1),
            },
            {
              title: `Denominator derivative w'`,
              rule: 'Denominator',
              latex: `w' = ${astToLatex(dg)}`,
              explanation: 'Differentiate the denominator w.',
              subSteps: traceDerivativeSteps(g, v, depth + 1),
            },
          ],
        },
      ];
    }

    if (sNode.op === '^') {
      const gConst = !dependsOn(g, v);
      const fConst = !dependsOn(f, v);
      const finalDeriv = differentiateAst(sNode, v);

      if (gConst) {
        const expMinus1 = simplifyAst({ type: 'binary', op: '-', left: g, right: { type: 'number', value: '1' } });
        const df = differentiateAst(f, v);
        const isChain = !(f.type === 'symbol' && f.name === v);
        return [
          {
            title: isChain ? `Power + Chain Rule on (${astToText(f)})^(${astToText(g)})` : `Power Rule on ${v}^(${astToText(g)})`,
            rule: isChain ? 'Power & Chain Rule' : 'Power Rule',
            latex: isChain
              ? `\\frac{d}{d${v}}\\left[\\left(${astToLatex(f)}\\right)^{${astToLatex(g)}}\\right] = ${astToLatex(g)}\\left(${astToLatex(f)}\\right)^{${astToLatex(expMinus1)}} \\cdot \\left(${astToLatex(df)}\\right) = ${astToLatex(finalDeriv)}`
              : `\\frac{d}{d${v}}\\left[${v}^{${astToLatex(g)}}\\right] = ${astToLatex(g)}${v}^{${astToLatex(expMinus1)}} = ${astToLatex(finalDeriv)}`,
            explanation: isChain
              ? `Bring down exponent ${astToText(g)}, decrement exponent to ${astToText(expMinus1)}, and multiply by inner derivative.`
              : `Bring down exponent ${astToText(g)} and reduce the power by 1.`,
            subSteps: isChain ? traceDerivativeSteps(f, v, depth + 1) : undefined,
          },
        ];
      }

      if (fConst) {
        const dg = differentiateAst(g, v);
        return [
          {
            title: `Exponential Base Rule on ${astToText(f)}^(${astToText(g)})`,
            rule: 'Exponential & Chain Rule',
            latex: `\\frac{d}{d${v}}\\left[${astToLatex(f)}^{${astToLatex(g)}}\\right] = ${astToLatex(sNode)}\\ln\\left(${astToLatex(f)}\\right) \\cdot \\left(${astToLatex(dg)}\\right) = ${astToLatex(finalDeriv)}`,
            explanation: 'For a^u(x), multiply by ln(a) and the inner derivative u\'(x).',
            subSteps: !(g.type === 'symbol' && g.name === v) ? traceDerivativeSteps(g, v, depth + 1) : undefined,
          },
        ];
      }

      const df = differentiateAst(f, v);
      const dg = differentiateAst(g, v);
      return [
        {
          title: `Logarithmic Differentiation on (${astToText(f)})^(${astToText(g)})`,
          rule: 'Generalized Power Rule',
          latex: `\\frac{d}{d${v}}\\left[f^g\\right] = f^g\\left(g'\\ln f + g\\frac{f'}{f}\\right) = ${astToLatex(finalDeriv)}`,
          explanation: `Since both base and exponent depend on ${v}, rewrite f^g = exp(g·ln(f)) with f' = ${astToText(df)} and g' = ${astToText(dg)}.`,
        },
      ];
    }
  }

  if (sNode.type === 'call') {
    const u = sNode.args[0];
    if (u) {
      const isChain = !(u.type === 'symbol' && u.name === v);
      const du = differentiateAst(u, v);
      const res = differentiateAst(sNode, v);
      const symU: MathNode = { type: 'symbol', name: 'u' };
      const outerCall: MathNode = { ...sNode, args: sNode.args.length > 1 ? [symU, ...sNode.args.slice(1)] : [symU] };
      const outerDeriv = simplifyAst(rawDiff(outerCall, 'u'));

      return [
        {
          title: isChain
            ? `${fnRuleLabel(sNode.name)} + Chain Rule on ${astToText(sNode)}`
            : `${fnRuleLabel(sNode.name)} on ${astToText(sNode)}`,
          rule: isChain ? `${fnRuleLabel(sNode.name)} · Chain Rule` : fnRuleLabel(sNode.name),
          latex: isChain
            ? `\\text{Let } u = ${astToLatex(u)}: \\quad \\frac{d}{du}\\left[${astToLatex(outerCall)}\\right]\\cdot \\frac{du}{d${v}} = \\left(${astToLatex(outerDeriv)}\\right)\\cdot\\left(${astToLatex(du)}\\right) = ${astToLatex(res)}`
            : `\\frac{d}{d${v}}\\left[${astToLatex(sNode)}\\right] = ${astToLatex(res)}`,
          explanation: isChain
            ? `Differentiate outer function ${sNode.name}(u) and multiply by inner derivative du/d${v} = ${astToText(du)}.`
            : `Apply the standard derivative identity for ${sNode.name}(${v}).`,
          subSteps: isChain ? traceDerivativeSteps(u, v, depth + 1) : undefined,
        },
      ];
    }
  }

  return [];
}

export function solveDerivativeStepByStep(
  exprInput: string,
  variable = 'x',
  order = 1,
  evalAtInput?: string,
  angleMode: AngleMode = 'rad',
): CalculusSolveResult {
  const safeOrder = Math.max(1, Math.min(6, Math.floor(order)));
  const rawAst = parseExpression(exprInput);
  const sAst = simplifyAst(rawAst);
  const fText = astToText(sAst);

  const steps: CalculusStep[] = [];
  if (!nodesEqual(rawAst, sAst)) {
    steps.push({
      title: 'Simplify input expression',
      rule: 'Algebraic Simplification',
      latex: `f(${variable}) = ${astToLatex(rawAst)} = ${astToLatex(sAst)}`,
      explanation: 'Combine constants and simplify powers/radicals before differentiating.',
    });
  }

  let current = sAst;
  let firstDeriv = sAst;

  for (let k = 1; k <= safeOrder; k++) {
    const next = differentiateAst(current, variable);
    if (k === 1) firstDeriv = next;
    const trace = traceDerivativeSteps(current, variable, 0);
    const primeNotation = k === 1 ? `f'(${variable})` : k === 2 ? `f''(${variable})` : `f^{(${k})}(${variable})`;
    steps.push({
      title: safeOrder === 1 ? 'Apply differentiation rules' : `Order ${k} derivative (${primeNotation})`,
      rule: k === 1 ? 'Symbolic Differentiation' : `Order ${k} Differentiation`,
      latex: `\\frac{d}{d${variable}}\\left[${astToLatex(current)}\\right] = ${astToLatex(next)}`,
      explanation:
        k === 1
          ? 'Apply linearity, product/quotient, power, and chain rules step by step.'
          : `Differentiate the order-${k - 1} derivative with respect to ${variable}.`,
      subSteps: trace,
    });
    current = next;
  }

  const finalAst = current;
  const finalText = astToText(finalAst);
  const finalLatex = astToLatex(finalAst);

  const fPlotText = toPlotText(sAst, variable);
  const finalPlotText = toPlotText(finalAst, variable);

  const highlights: CalculusKeyValue[] = [
    { label: 'Original Function', value: `f(${variable}) = ${fText}`, latex: astToLatex(sAst) },
    {
      label: safeOrder === 1 ? `First Derivative f'(${variable})` : `Order-${safeOrder} Derivative`,
      value: finalText,
      latex: finalLatex,
    },
  ];
  if (safeOrder > 1) {
    highlights.push({
      label: `First Derivative f'(${variable})`,
      value: astToText(firstDeriv),
      latex: astToLatex(firstDeriv),
    });
  }

  // Optional evaluation at v = v0 + Tangent line
  const extraEquations: SolverGraphPayload['equations'] = [];
  const points: PlotPoint2D[] = [];
  let numericValue: string | undefined;

  if (evalAtInput && evalAtInput.trim()) {
    const ptInfo = evalScalarInput(evalAtInput, angleMode);
    const x0 = ptInfo.numeric;
    const fx0 = makeEvalFn(sAst, variable, angleMode)(x0);
    const dfx0 = makeEvalFn(firstDeriv, variable, angleMode)(x0);
    const outOrderVal = makeEvalFn(finalAst, variable, angleMode)(x0);

    if (Number.isFinite(outOrderVal)) {
      numericValue = fmtNum(outOrderVal, 10);
      highlights.push({
        label: `Value at ${variable} = ${evalAtInput.trim()}`,
        value: numericValue,
      });
    }

    if (Number.isFinite(fx0) && Number.isFinite(dfx0)) {
      const intercept = fx0 - dfx0 * x0;
      const slopeStr = fmtNum(dfx0, 8);
      const y0Str = fmtNum(fx0, 8);
      const tangentExpr = `${dfx0} * (x - (${x0})) + (${fx0})`;
      const tangentDisplay = `y = ${slopeStr}${variable} ${intercept >= 0 ? '+' : '-'} ${fmtNum(Math.abs(intercept), 6)}`;

      highlights.push({
        label: `Slope at ${variable} = ${fmtCoord(x0)}`,
        value: slopeStr,
      });
      highlights.push({
        label: 'Tangent Line',
        value: tangentDisplay,
      });

      steps.push({
        title: `Evaluate slope & tangent line at ${variable} = ${evalAtInput.trim()}`,
        rule: 'Point-Slope Tangent Formula',
        latex: `f(${ptInfo.latex}) = ${y0Str}, \\quad f'(${ptInfo.latex}) = ${slopeStr} \\implies y - ${y0Str} = ${slopeStr}(${variable} - ${ptInfo.latex})`,
        explanation: `Substitute ${variable} = ${fmtCoord(x0)} into f(${variable}) and f'(${variable}) to build the tangent line.`,
      });

      extraEquations.push({
        expr: tangentExpr,
        type: 'explicit',
        color: '#10B981',
      });
      points.push({
        id: 'tangent_pt',
        x: x0,
        y: fx0,
        label: 'Tangent Pt',
        color: '#10B981',
        source: 'solver',
      });
    }
  }

  const fEval = makeEvalFn(sAst, variable, angleMode);
  const centerX = points[0]?.x ?? 0;
  const xMin = centerX - 5;
  const xMax = centerX + 5;
  const graphEqs: SolverGraphPayload['equations'] = [
    { expr: fPlotText, type: 'explicit', color: '#0284C7' },
    { expr: finalPlotText, type: 'explicit', color: '#D97706' },
    ...extraEquations,
  ];

  const orderTag = safeOrder === 1 ? '' : `^{(${safeOrder})}`;
  const problemLatex =
    safeOrder === 1
      ? `\\frac{d}{d${variable}}\\left[${astToLatex(rawAst)}\\right]`
      : `\\frac{d^{${safeOrder}}}{d${variable}^{${safeOrder}}}\\left[${astToLatex(rawAst)}\\right]`;

  return {
    operation: 'derivative',
    methodBadge: steps.flatMap((s) => s.subSteps ?? [s])[0]?.rule ?? `Symbolic Order ${safeOrder}`,
    problemLatex,
    resultText: `${safeOrder === 1 ? `f'(${variable})` : `f${orderTag}(${variable})`} = ${finalText}`,
    resultLatex: finalLatex,
    numericValue,
    steps,
    highlights,
    graphPayload: {
      id: `calc_diff_${fText}_${variable}_${safeOrder}_${evalAtInput ?? ''}`,
      title: `Derivative: f(${variable}) & f'(${variable})`,
      equations: graphEqs,
      points,
      viewport: buildFunctionViewport(fEval, xMin, xMax, points),
      replaceExisting: true,
    },
  };
}

/* ============================================================================
 * 2. STEP-BY-STEP INDEFINITE & DEFINITE INTEGRAL SOLVER
 * ============================================================================ */

function traceIntegrationSteps(node: MathNode, v: string, depth = 0): { steps: CalculusStep[]; methodBadge: string } {
  const s = simplifyAst(node);
  if (depth > 3) return { steps: [], methodBadge: 'Elementary Rules' };

  if (!dependsOn(s, v)) {
    const res = integrateAst(s, v)!;
    return {
      methodBadge: 'Constant Rule',
      steps: [
        {
          title: 'Integrate constant',
          rule: 'Constant Integral Rule',
          latex: `\\int ${astToLatex(s)}\\,d${v} = ${astToLatex(res)}`,
          explanation: `Multiply the constant ${astToText(s)} by ${v}.`,
        },
      ],
    };
  }

  // Polynomial direct breakdown
  const poly = extractUnivariatePoly(s, v);
  if (poly) {
    const anti = integrateAst(s, v)!;
    const termSteps: CalculusStep[] = [];
    for (let d = poly.length - 1; d >= 0; d--) {
      if (poly[d].isZero()) continue;
      const newPow = d + 1;
      const newC = poly[d].div(new BigRational(BigInt(newPow), 1n));
      const origTerm = polyToAst(
        Array.from({ length: d + 1 }, (_, i) => (i === d ? poly[d] : BigRational.ZERO)),
        v,
      );
      const intTerm = polyToAst(
        Array.from({ length: newPow + 1 }, (_, i) => (i === newPow ? newC : BigRational.ZERO)),
        v,
      );
      termSteps.push({
        title: d === 0 ? 'Constant term' : `Power rule on degree-${d} term`,
        rule: d === 0 ? 'Constant Rule' : 'Power Rule',
        latex: `\\int ${astToLatex(origTerm)}\\,d${v} = ${astToLatex(intTerm)}`,
        explanation:
          d === 0
            ? `The integral of ${astToText(origTerm)} is ${astToText(intTerm)}.`
            : `Increase exponent from ${d} to ${newPow} and divide coefficient by ${newPow}.`,
      });
    }
    return {
      methodBadge: 'Polynomial Power Rule',
      steps: [
        {
          title: 'Apply Power Rule term-by-term',
          rule: 'Linearity & Power Rule',
          latex: `\\int \\left(${astToLatex(s)}\\right)\\,d${v} = ${astToLatex(anti)}`,
          explanation: 'Use ∫ xⁿ dx = xⁿ⁺¹ / (n + 1) on each polynomial term.',
          subSteps: termSteps.length > 1 ? termSteps : undefined,
        },
      ],
    };
  }

  if (s.type === 'binary' && (s.op === '+' || s.op === '-')) {
    const anti = integrateAst(s, v);
    const lTrace = traceIntegrationSteps(s.left, v, depth + 1);
    const rTrace = traceIntegrationSteps(s.right, v, depth + 1);
    return {
      methodBadge: 'Linearity (Sum Rule)',
      steps: [
        {
          title: 'Split integral across addition/subtraction',
          rule: 'Sum / Difference Linearity',
          latex: `\\int \\left(${astToLatex(s.left)} ${s.op} ${astToLatex(s.right)}\\right)\\,d${v} = \\int ${astToLatex(s.left)}\\,d${v} ${s.op} \\int ${astToLatex(s.right)}\\,d${v}${anti ? ` = ${astToLatex(anti)}` : ''}`,
          explanation: 'Integrate each additive term separately and combine the antiderivatives.',
          subSteps: [...lTrace.steps, ...rTrace.steps],
        },
      ],
    };
  }

  if (s.type === 'binary' && s.op === '*') {
    if (!dependsOn(s.left, v)) {
      const inner = traceIntegrationSteps(s.right, v, depth + 1);
      const anti = integrateAst(s, v);
      return {
        methodBadge: inner.methodBadge,
        steps: [
          {
            title: `Factor out constant ${astToText(s.left)}`,
            rule: 'Constant Multiple Rule',
            latex: `\\int ${astToLatex(s.left)}\\cdot ${astToLatex(s.right)}\\,d${v} = ${astToLatex(s.left)} \\int ${astToLatex(s.right)}\\,d${v}${anti ? ` = ${astToLatex(anti)}` : ''}`,
            explanation: 'Pull constant multipliers outside the integral before integrating.',
            subSteps: inner.steps,
          },
        ],
      };
    }
    if (!dependsOn(s.right, v)) {
      const inner = traceIntegrationSteps(s.left, v, depth + 1);
      const anti = integrateAst(s, v);
      return {
        methodBadge: inner.methodBadge,
        steps: [
          {
            title: `Factor out constant ${astToText(s.right)}`,
            rule: 'Constant Multiple Rule',
            latex: `\\int ${astToLatex(s)}\\,d${v} = ${astToLatex(s.right)} \\int ${astToLatex(s.left)}\\,d${v}${anti ? ` = ${astToLatex(anti)}` : ''}`,
            explanation: 'Pull constant multipliers outside the integral before integrating.',
            subSteps: inner.steps,
          },
        ],
      };
    }

    const uSub = tryUSubstitution(s, v);
    if (uSub) {
      return buildUSubSteps(s, uSub, v);
    }

    const byParts = tryIntegrationByParts(s, v);
    if (byParts) {
      return buildByPartsSteps(s, byParts, v);
    }
  }

  if (s.type === 'binary' && s.op === '/') {
    const pf = tryPartialFractions(s, v);
    if (pf) {
      const subSteps: CalculusStep[] = [];
      if (pf.quotientAst) {
        subSteps.push({
          title: 'Polynomial long division (improper rational function)',
          rule: 'Polynomial Long Division',
          latex: `\\text{Quotient: } ${astToLatex(pf.quotientAst)}`,
          explanation: 'Divide numerator by denominator first so the remainder has lower degree than the denominator.',
        });
      }
      const decompExpr = pf.terms
        .map((t) => `\\frac{${astToLatex(t.coeff.toNode())}}{${v} - \\left(${astToLatex(t.root.toNode())}\\right)}`)
        .join(' + ');
      subSteps.push({
        title: 'Decompose into simple rational fractions',
        rule: 'Partial Fractions (Residue Method)',
        latex: `${astToLatex(s)} = ${pf.quotientAst ? `${astToLatex(pf.quotientAst)} + ` : ''}${decompExpr}`,
        explanation: 'Factor the quadratic denominator into linear factors and solve for each partial fraction coefficient.',
      });
      subSteps.push({
        title: 'Integrate each linear denominator to logarithm',
        rule: 'Logarithmic Integration',
        latex: `\\int ${astToLatex(s)}\\,d${v} = ${astToLatex(pf.result)}`,
        explanation: 'Use ∫ A/(x - r) dx = A·ln|x - r| on each partial fraction.',
      });
      return {
        methodBadge: 'Partial Fractions',
        steps: [
          {
            title: 'Integrate rational function via Partial Fractions',
            rule: 'Partial Fraction Decomposition',
            latex: `\\int ${astToLatex(s)}\\,d${v} = ${astToLatex(pf.result)}`,
            explanation: 'Split the rational integrand into linear fractions that integrate directly to natural logarithms.',
            subSteps,
          },
        ],
      };
    }

    const uSub = tryUSubstitution(s, v);
    if (uSub) {
      return buildUSubSteps(s, uSub, v);
    }
  }

  const anti = integrateAst(s, v);
  if (anti) {
    return {
      methodBadge: inferElementaryRule(s),
      steps: [
        {
          title: `Apply ${inferElementaryRule(s)}`,
          rule: inferElementaryRule(s),
          latex: `\\int ${astToLatex(s)}\\,d${v} = ${astToLatex(anti)}`,
          explanation: `Use the standard antiderivative table and linear inner scaling for ${astToText(s)}.`,
        },
      ],
    };
  }

  // Fallback: expansion check
  const expanded = expandAst(s);
  if (!nodesEqual(expanded, s)) {
    const expAnti = integrateAst(expanded, v);
    if (expAnti) {
      const inner = traceIntegrationSteps(expanded, v, depth + 1);
      return {
        methodBadge: 'Expand & Integrate',
        steps: [
          {
            title: 'Expand integrand algebraically',
            rule: 'Algebraic Expansion',
            latex: `${astToLatex(s)} = ${astToLatex(expanded)}`,
            explanation: 'Expand products and powers into standard terms before integrating.',
            subSteps: inner.steps,
          },
        ],
      };
    }
  }

  return { methodBadge: 'Non-Elementary', steps: [] };
}

function buildUSubSteps(
  orig: MathNode,
  uSub: NonNullable<ReturnType<typeof tryUSubstitution>>,
  v: string,
): { steps: CalculusStep[]; methodBadge: string } {
  const uVar: MathNode = { type: 'symbol', name: 'u' };
  const prettyInU = substituteSymbol(uSub.integrandInU, '__u_sub__', uVar);
  const prettyAntiU = substituteSymbol(uSub.antiInU, '__u_sub__', uVar);
  const subSteps: CalculusStep[] = [
    {
      title: `Choose substitution u = ${astToText(uSub.uNode)}`,
      rule: 'Select Inner Expression',
      latex: `u = ${astToLatex(uSub.uNode)} \\implies \\frac{du}{d${v}} = ${astToLatex(uSub.duNode)} \\implies d${v} = \\frac{du}{${astToLatex(uSub.duNode)}}`,
      explanation: `Differentiate u with respect to ${v} so the derivative cancels the remaining ${v}-factor.`,
    },
    {
      title: 'Rewrite integral solely in terms of u',
      rule: 'Change of Variables',
      latex: `\\int ${astToLatex(orig)}\\,d${v} = \\int ${astToLatex(prettyInU)}\\,du`,
      explanation: `Substitute u and d${v} into the integrand and cancel common ${v} factors.`,
    },
    {
      title: 'Integrate with respect to u and substitute back',
      rule: 'Back-Substitution',
      latex: `\\int ${astToLatex(prettyInU)}\\,du = ${astToLatex(prettyAntiU)} = ${astToLatex(uSub.result)}`,
      explanation: `Evaluate the elementary integral in u, then replace u with ${astToText(uSub.uNode)}.`,
    },
  ];
  return {
    methodBadge: 'u-Substitution',
    steps: [
      {
        title: `Solve via u-Substitution (u = ${astToText(uSub.uNode)})`,
        rule: 'u-Substitution',
        latex: `\\int ${astToLatex(orig)}\\,d${v} = ${astToLatex(uSub.result)}`,
        explanation: 'Recognize a composite structure f(u)·u\' and reduce it to a direct u-integral.',
        subSteps,
      },
    ],
  };
}

function buildByPartsSteps(
  orig: MathNode,
  match: NonNullable<ReturnType<typeof tryIntegrationByParts>>,
  v: string,
): { steps: CalculusStep[]; methodBadge: string } {
  const subSteps: CalculusStep[] = match.stages.map((st, idx) => ({
    title:
      match.stages.length > 1
        ? `Stage ${idx + 1}: Choose u and dv (LIATE)`
        : 'Choose u and dv via LIATE heuristic',
    rule: 'LIATE Selection',
    latex: `u = ${astToLatex(st.u)}, \\quad dv = ${astToLatex(st.dv)}\\,d${v} \\implies du = ${astToLatex(st.du)}\\,d${v}, \\quad v = ${astToLatex(st.v)}`,
    explanation: 'Differentiate u (Logarithmic/Algebraic) and integrate dv (Exponential/Trig) to form uv - ∫ v du.',
  }));

  subSteps.push({
    title: 'Combine uv - ∫ v du terms',
    rule: 'Integration by Parts Formula',
    latex: `\\int u\\,dv = uv - \\int v\\,du \\implies ${astToLatex(match.result)}`,
    explanation:
      match.stages.length > 1
        ? `Apply tabular alternating signs across ${match.stages.length} stages and simplify.`
        : 'Subtract the simplified integral of v·du from u·v.',
  });

  return {
    methodBadge: match.stages.length > 1 ? 'Tabular Integration by Parts' : 'Integration by Parts (LIATE)',
    steps: [
      {
        title: `Apply Integration by Parts (u = ${astToText(match.uNode)})`,
        rule: 'Integration by Parts',
        latex: `\\int ${astToLatex(orig)}\\,d${v} = ${astToLatex(match.result)}`,
        explanation: 'Decompose the product into u·dv using the LIATE priority rule (Log, Inverse Trig, Algebraic, Trig, Exp).',
        subSteps,
      },
    ],
  };
}

function inferElementaryRule(node: MathNode): string {
  if (node.type === 'binary' && node.op === '/') {
    if (astToText(node).includes('atan') || astToText(node).includes('^2')) return 'Inverse Tangent / Rational Rule';
    if (astToText(node).includes('sqrt')) return 'Inverse Sine Radical Rule';
    return 'Logarithmic Denominator Rule';
  }
  if (node.type === 'call') {
    if (node.name === 'ln') return 'Logarithmic Integration by Parts';
    if (node.name === 'atan' || node.name === 'asin' || node.name === 'acos') return 'Inverse Trig Integration';
    if (['sin', 'cos', 'tan', 'cot', 'sec', 'csc'].includes(node.name)) return 'Trigonometric Integral Rule';
    if (['sinh', 'cosh', 'tanh'].includes(node.name)) return 'Hyperbolic Integral Rule';
    if (node.name === 'exp') return 'Exponential Integral Rule';
    if (['sqrt', 'cbrt', 'root'].includes(node.name)) return 'Radical Power Rule';
  }
  return 'Elementary Antiderivative Rule';
}

function simpsonSegment(fn: (x: number) => number, a: number, b: number, n = 40): number {
  const evenN = n % 2 === 0 ? n : n + 1;
  const h = (b - a) / evenN;
  let sum = fn(a) + fn(b);
  for (let i = 1; i < evenN; i++) {
    const val = fn(a + i * h);
    if (!Number.isFinite(val)) return NaN;
    sum += (i % 2 === 0 ? 2 : 4) * val;
  }
  return (sum * h) / 3;
}

function adaptiveSimpsonIntegrate(fn: (x: number) => number, a: number, b: number, tol = 1e-11): number {
  if (a === b) return 0;
  const sign = a > b ? -1 : 1;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);

  const whole = (x0: number, x2: number) => {
    const x1 = (x0 + x2) / 2;
    const h = x2 - x0;
    const f0 = fn(x0);
    const f1 = fn(x1);
    const f2 = fn(x2);
    return { s: (h / 6) * (f0 + 4 * f1 + f2), f0, f1, f2, x1 };
  };

  const recurse = (
    x0: number,
    x2: number,
    eps: number,
    sWhole: number,
    f0: number,
    f1: number,
    f2: number,
    depth: number,
  ): number => {
    const mid = (x0 + x2) / 2;
    const h = x2 - x0;
    const fl = fn((x0 + mid) / 2);
    const fr = fn((mid + x2) / 2);
    const sLeft = (h / 12) * (f0 + 4 * fl + f1);
    const sRight = (h / 12) * (f1 + 4 * fr + f2);
    const s2 = sLeft + sRight;
    if (depth <= 0 || (!Number.isFinite(s2) && depth < 14) || Math.abs(s2 - sWhole) <= 15 * eps) {
      return s2 + (s2 - sWhole) / 15;
    }
    return (
      recurse(x0, mid, eps / 2, sLeft, f0, fl, f1, depth - 1) +
      recurse(mid, x2, eps / 2, sRight, f1, fr, f2, depth - 1)
    );
  };

  // Split into 8 baseline panels first so oscillatory/peaked functions don't miss features
  let total = 0;
  const panels = 8;
  const panelW = (hi - lo) / panels;
  for (let i = 0; i < panels; i++) {
    const pA = lo + i * panelW;
    const pB = lo + (i + 1) * panelW;
    const init = whole(pA, pB);
    if (!Number.isFinite(init.s)) {
      const fallback = simpsonSegment(fn, pA + 1e-9, pB - 1e-9, 120);
      total += fallback;
    } else {
      total += recurse(pA, pB, tol / panels, init.s, init.f0, init.f1, init.f2, 16);
    }
  }
  return sign * total;
}

export function solveIntegralStepByStep(
  exprInput: string,
  variable = 'x',
  limits?: { lower: string; upper: string },
  angleMode: AngleMode = 'rad',
): CalculusSolveResult {
  const rawAst = parseExpression(exprInput);
  const sAst = simplifyAst(rawAst);
  const fText = astToText(sAst);
  const fPlotText = toPlotText(sAst, variable);
  const fLatex = astToLatex(sAst);
  const fEval = makeEvalFn(sAst, variable, angleMode);

  const anti = integrateAst(sAst, variable);
  const traced = traceIntegrationSteps(sAst, variable);

  if (!limits) {
    // INDEFINITE INTEGRAL
    const steps: CalculusStep[] = [...traced.steps];
    if (!anti) {
      steps.push({
        title: 'Elementary antiderivative check',
        rule: 'Liouville / Risch Non-Elementary Result',
        latex: `\\int ${fLatex}\\,d${variable} \\text{ has no elementary closed form}`,
        explanation:
          'This integrand cannot be written finitely using elementary polynomials, radicals, logs, exponentials, or trig functions. Switch to Definite Integral to evaluate any bounded area numerically.',
      });
    } else {
      steps.push({
        title: 'Append arbitrary integration constant + C',
        rule: 'Family of Antiderivatives',
        latex: `\\int ${fLatex}\\,d${variable} = ${astToLatex(anti)} + C`,
        explanation: 'Because the derivative of any constant C is 0, add + C to represent all antiderivatives.',
      });
    }

    const antiText = anti ? astToText(anti) : null;
    const antiPlotText = anti ? toPlotText(anti, variable) : null;
    const antiLatex = anti ? `${astToLatex(anti)} + C` : '\\text{Non-elementary antiderivative}';
    const highlights: CalculusKeyValue[] = [
      { label: 'Integrand', value: fText, latex: fLatex },
      { label: 'Method', value: traced.methodBadge },
      { label: 'Antiderivative', value: antiText ? `${antiText} + C` : 'Non-elementary', latex: antiLatex },
    ];

    const eqs: SolverGraphPayload['equations'] = [{ expr: fPlotText, type: 'explicit', color: '#0284C7' }];
    if (antiPlotText) {
      eqs.push({ expr: antiPlotText, type: 'explicit', color: '#10B981' });
    }

    return {
      operation: 'integral',
      methodBadge: traced.methodBadge,
      problemLatex: `\\int \\left(${astToLatex(rawAst)}\\right)\\,d${variable}`,
      resultText: antiText ? `${antiText} + C` : 'Non-elementary antiderivative',
      resultLatex: antiLatex,
      steps,
      highlights,
      graphPayload: {
        id: `calc_int_${fText}_${variable}`,
        title: `Indefinite Integral: f(${variable}) & F(${variable})`,
        equations: eqs,
        points: [],
        viewport: buildFunctionViewport(fEval, -5, 5),
        replaceExisting: true,
      },
    };
  }

  // DEFINITE OR IMPROPER INTEGRAL
  const low = evalBoundInput(limits.lower, angleMode);
  const up = evalBoundInput(limits.upper, angleMode);
  const a = low.numeric;
  const b = up.numeric;

  if (low.isInf || up.isInf) {
    const steps: CalculusStep[] = [];
    if (a === b) {
      return {
        operation: 'definite_integral',
        methodBadge: 'Improper Integral (Zero-Width)',
        problemLatex: `\\int_{${low.latex}}^{${up.latex}} \\left(${astToLatex(rawAst)}\\right)\\,d${variable}`,
        resultText: '0',
        resultLatex: '0',
        numericValue: '0',
        steps: [
          {
            title: 'Identical infinite bounds',
            rule: 'Improper Bound Identity',
            latex: `\\int_{${low.latex}}^{${up.latex}} ${fLatex}\\,d${variable} = 0`,
            explanation: 'Both lower and upper bounds are identical.',
          },
        ],
        highlights: [
          { label: 'Improper Integral', value: '0' },
          { label: 'Interval', value: `[${low.label}, ${up.label}]` },
          { label: 'Status', value: 'Convergent' },
        ],
        graphPayload: {
          id: `calc_imp_${fText}_${low.label}_${up.label}`,
          title: `Improper Integral [${low.label}, ${up.label}]`,
          equations: [{ expr: fPlotText, type: 'explicit', color: '#0284C7' }],
          points: [],
          viewport: buildFunctionViewport(fEval, -6, 6),
          replaceExisting: true,
        },
      };
    }

    const sign = a > b ? -1 : 1;
    const loInf = sign > 0 ? low : up;
    const hiInf = sign > 0 ? up : low;
    const loNum = loInf.numeric;
    const hiNum = hiInf.numeric;

    const evalImproperTransformed = (): { val: number; tailSmall: boolean; convergent: boolean } => {
      if (!loInf.isInf && hiInf.isInf) {
        const g = (u: number) => {
          const denom = 1 - u;
          if (denom <= 1e-12) return 0;
          const x = loNum + u / denom;
          return fEval(x) / (denom * denom);
        };
        const tail1 = Math.abs(fEval(loNum + 1e3) * 1e3);
        const tail2 = Math.abs(fEval(loNum + 1e4) * 1e4);
        const i1 = adaptiveSimpsonIntegrate(g, 0, 1 - 1e-4, 1e-9);
        const i2 = adaptiveSimpsonIntegrate(g, 0, 1 - 1e-6, 1e-9);
        const conv =
          Number.isFinite(i1) &&
          Number.isFinite(i2) &&
          Math.abs(i2 - i1) < 1e-2 &&
          (tail2 <= tail1 * 1.05 || Math.abs(fEval(loNum + 1e4)) < 1e-4);
        return { val: sign * i2, tailSmall: tail2 < 1e-2, convergent: conv };
      }
      if (loInf.isInf && !hiInf.isInf) {
        const g = (u: number) => {
          const denom = 1 - u;
          if (denom <= 1e-12) return 0;
          const x = hiNum - u / denom;
          return fEval(x) / (denom * denom);
        };
        const tail1 = Math.abs(fEval(hiNum - 1e3) * 1e3);
        const tail2 = Math.abs(fEval(hiNum - 1e4) * 1e4);
        const i1 = adaptiveSimpsonIntegrate(g, 0, 1 - 1e-4, 1e-9);
        const i2 = adaptiveSimpsonIntegrate(g, 0, 1 - 1e-6, 1e-9);
        const conv =
          Number.isFinite(i1) &&
          Number.isFinite(i2) &&
          Math.abs(i2 - i1) < 1e-2 &&
          (tail2 <= tail1 * 1.05 || Math.abs(fEval(hiNum - 1e4)) < 1e-4);
        return { val: sign * i2, tailSmall: tail2 < 1e-2, convergent: conv };
      }
      // (-inf, +inf) via t -> t / (1 - t^2) on (-1, 1)
      const g = (t: number) => {
        const d = 1 - t * t;
        if (d <= 1e-12) return 0;
        const x = t / d;
        const jac = (1 + t * t) / (d * d);
        return fEval(x) * jac;
      };
      const i1 = adaptiveSimpsonIntegrate(g, -0.995, 0.995, 1e-9);
      const i2 = adaptiveSimpsonIntegrate(g, -0.9999, 0.9999, 1e-9);
      const conv = Number.isFinite(i1) && Number.isFinite(i2) && Math.abs(i2 - i1) < 1e-2;
      return { val: sign * i2, tailSmall: Math.abs(i2 - i1) < 1e-4, convergent: conv };
    };

    let resultText = 'Divergent';
    let resultLatex = '\\text{Divergent}';
    let numericValue: string | undefined;
    let methodBadge = 'Improper Integral';

    if (anti) {
      steps.push({
        title: `Find antiderivative F(${variable})`,
        rule: traced.methodBadge,
        latex: `F(${variable}) = ${astToLatex(anti)}`,
        explanation: `Compute an antiderivative F(${variable}) first, then take limits at the infinite bound(s).`,
        subSteps: traced.steps,
      });

      const antiEval = makeEvalFn(anti, variable, angleMode);
      const upperSym = up.isInf ? computeLimit(anti, variable, b) : null;
      const lowerSym = low.isInf ? computeLimit(anti, variable, a) : null;
      const upperVal = up.isInf ? Number(upperSym?.value) : antiEval(b);
      const lowerVal = low.isInf ? Number(lowerSym?.value) : antiEval(a);

      const upperIsInf = up.isInf && (upperSym?.value === '∞' || upperSym?.value === '-∞');
      const lowerIsInf = low.isInf && (lowerSym?.value === '∞' || lowerSym?.value === '-∞');

      if (upperIsInf || lowerIsInf) {
        methodBadge = 'Improper Integral (Divergent)';
        steps.push({
          title: 'Take limit of antiderivative at infinite bound',
          rule: 'Improper Limit Test',
          latex: `\\lim_{${variable} \\to ${up.isInf ? up.latex : low.latex}} F(${variable}) = ${upperIsInf ? upperSym?.latex : lowerSym?.latex} \\implies \\text{Diverges}`,
          explanation: 'The antiderivative grows without bound as the variable approaches infinity, so the improper integral diverges.',
        });
      } else if (Number.isFinite(upperVal) && Number.isFinite(lowerVal)) {
        const diffVal = upperVal - lowerVal;
        numericValue = fmtNum(diffVal, 10);
        methodBadge = `Improper FTC (${traced.methodBadge})`;
        let exactLtx = numericValue;
        let exactTxt = numericValue;
        if (up.isInf && Math.abs(upperVal) < 1e-10 && low.ast) {
          const symLow = simplifyAst(substituteSymbol(anti, variable, low.ast));
          const negSym = simplifyAst({ type: 'unary', op: '-', arg: symLow });
          exactTxt = astToText(negSym);
          exactLtx = astToLatex(negSym);
        } else if (low.isInf && Math.abs(lowerVal) < 1e-10 && up.ast) {
          const symUp = simplifyAst(substituteSymbol(anti, variable, up.ast));
          exactTxt = astToText(symUp);
          exactLtx = astToLatex(symUp);
        }
        resultText = exactTxt !== numericValue ? `${exactTxt} ≈ ${numericValue}` : numericValue;
        resultLatex = exactLtx !== numericValue ? `${exactLtx} \\approx ${numericValue}` : numericValue;
        steps.push({
          title: 'Evaluate improper limit of F(b) − F(a)',
          rule: 'Improper Fundamental Theorem',
          latex: `\\lim_{M \\to ${up.isInf ? up.latex : low.latex}} \\left[F(${variable})\\right]_{${low.latex}}^{${up.latex}} = ${fmtNum(upperVal, 9)} - \\left(${fmtNum(lowerVal, 9)}\\right) = ${resultLatex}`,
          explanation: 'Both endpoint limits exist and are finite, so the improper integral converges.',
        });
      }
    }

    if (steps.length <= 1 || resultText === 'Divergent') {
      const numCheck = evalImproperTransformed();
      if (numCheck.convergent && Number.isFinite(numCheck.val)) {
        const clean = fmtNum(numCheck.val, 10);
        numericValue = clean;
        resultText = clean;
        resultLatex = clean;
        methodBadge = 'Improper Quadrature (Rational Transformation)';
        steps.push({
          title: 'Map infinite domain to finite interval & apply Adaptive Simpson',
          rule: 'Rational Change of Variables + Adaptive Simpson',
          latex: `\\int_{${low.latex}}^{${up.latex}} ${fLatex}\\,d${variable} \\approx ${clean}`,
          explanation: 'Substitute u/(1 - u) (or t/(1 - t²)) to compactify the infinite domain and integrate numerically.',
        });
      } else if (resultText === 'Divergent' && steps.length < 2) {
        methodBadge = 'Improper Integral (Divergent)';
        steps.push({
          title: 'Tail decay and convergence check',
          rule: 'Improper Tail Divergence Test',
          latex: `\\int_{${low.latex}}^{${up.latex}} ${fLatex}\\,d${variable} \\text{ diverges}`,
          explanation: 'The integrand does not decay rapidly enough at infinity for the area to remain finite.',
        });
      }
    }

    const visMin = Number.isFinite(loNum) ? loNum : Number.isFinite(hiNum) ? hiNum - 8 : -6;
    const visMax = Number.isFinite(hiNum) ? hiNum : loNum + 8;
    const boundPts: PlotPoint2D[] = [];
    if (Number.isFinite(loNum) && Number.isFinite(fEval(loNum))) {
      boundPts.push({ id: 'imp_a', x: loNum, y: fEval(loNum), label: `Start ${fmtCoord(loNum)}`, color: '#0284C7', source: 'solver' });
    }
    if (Number.isFinite(hiNum) && Number.isFinite(fEval(hiNum))) {
      boundPts.push({ id: 'imp_b', x: hiNum, y: fEval(hiNum), label: `End ${fmtCoord(hiNum)}`, color: '#D97706', source: 'solver' });
    }

    return {
      operation: 'definite_integral',
      methodBadge,
      problemLatex: `\\int_{${low.latex}}^{${up.latex}} \\left(${astToLatex(rawAst)}\\right)\\,d${variable}`,
      resultText,
      resultLatex,
      numericValue,
      steps,
      highlights: [
        { label: 'Improper Integral', value: numericValue ?? resultText, latex: resultLatex },
        { label: 'Interval', value: `[${low.label}, ${up.label}]` },
        { label: 'Status', value: numericValue ? 'Convergent' : 'Divergent' },
      ],
      graphPayload: {
        id: `calc_imp_${fText}_${variable}_${low.label}_${up.label}`,
        title: `Improper Integral [${low.label}, ${up.label}]`,
        equations: [{ expr: fPlotText, type: 'explicit', color: '#0284C7' }],
        shadedRegions: numericValue
          ? [
              {
                id: 'imp_shaded_area',
                expr: fPlotText,
                xMin: visMin,
                xMax: visMax,
                label: `Area ≈ ${numericValue}`,
              },
            ]
          : undefined,
        points: boundPts,
        viewport: buildFunctionViewport(fEval, visMin - 1, visMax + 1, boundPts),
        replaceExisting: true,
      },
    };
  }

  const numQuad = adaptiveSimpsonIntegrate(fEval, a, b, 1e-11);
  const steps: CalculusStep[] = [];

  let exactText: string | undefined;
  let exactLatex: string | undefined;
  let exactBigDec: string | undefined;

  if (anti && low.ast && up.ast) {
    steps.push({
      title: `Find antiderivative F(${variable})`,
      rule: traced.methodBadge,
      latex: `F(${variable}) = ${astToLatex(anti)}`,
      explanation: `Compute an antiderivative F(${variable}) using ${traced.methodBadge}.`,
      subSteps: traced.steps,
    });

    const fAtB = makeEvalFn(anti, variable, angleMode)(b);
    const fAtA = makeEvalFn(anti, variable, angleMode)(a);
    const symbolicSubB = simplifyAst(substituteSymbol(anti, variable, up.ast));
    const symbolicSubA = simplifyAst(substituteSymbol(anti, variable, low.ast));
    const symbolicDiff = simplifyAst({ type: 'binary', op: '-', left: symbolicSubB, right: symbolicSubA });

    const ftcValid = Number.isFinite(fAtB) && Number.isFinite(fAtA);
    if (ftcValid) {
      try {
        const bd = evaluateAstBigDec(symbolicDiff, {}, 30, angleMode);
        exactBigDec = bd.format(18).formatted;
      } catch {
        // Fallback to standard numeric
      }
      exactText = astToText(symbolicDiff);
      exactLatex = astToLatex(symbolicDiff);

      steps.push({
        title: 'Apply Fundamental Theorem of Calculus',
        rule: 'FTC: F(b) − F(a)',
        latex: `\\left[${astToLatex(anti)}\\right]_{${low.latex}}^{${up.latex}} = F(${up.latex}) - F(${low.latex}) = \\left(${astToLatex(symbolicSubB)}\\right) - \\left(${astToLatex(symbolicSubA)}\\right) = ${exactLatex}`,
        explanation: `Evaluate F(${up.latex}) ≈ ${fmtNum(fAtB, 10)} and subtract F(${low.latex}) ≈ ${fmtNum(fAtA, 10)}.`,
      });
    }
  }

  const numericStr = fmtNum(numQuad, 12);
  steps.push({
    title: anti ? 'Numerical quadrature cross-check' : 'Evaluate via Adaptive Simpson Quadrature',
    rule: 'Adaptive Simpson Quadrature',
    latex: `\\int_{${low.latex}}^{${up.latex}} ${fLatex}\\,d${variable} \\approx ${numericStr}`,
    explanation: anti
      ? `Adaptive recursive Simpson quadrature confirms the definite integral value ≈ ${numericStr}.`
      : `Since ${fText} has no elementary antiderivative, compute the area directly using recursive Adaptive Simpson Quadrature (tolerance 10⁻¹¹).`,
  });

  const fa = fEval(a);
  const fb = fEval(b);
  const boundPts: PlotPoint2D[] = [];
  if (Number.isFinite(fa)) {
    boundPts.push({ id: 'def_a', x: a, y: fa, label: 'Lower a', color: '#0284C7', source: 'solver' });
  }
  if (Number.isFinite(fb)) {
    boundPts.push({ id: 'def_b', x: b, y: fb, label: 'Upper b', color: '#D97706', source: 'solver' });
  }

  const span = Math.max(2, Math.abs(b - a));
  const loBound = Math.min(a, b) - span * 0.35;
  const hiBound = Math.max(a, b) + span * 0.35;
  const methodBadge = anti ? `FTC (${traced.methodBadge})` : 'Adaptive Simpson Quadrature';
  const resultLatex = exactLatex && exactLatex !== numericStr ? `${exactLatex} \\approx ${numericStr}` : numericStr;
  const resultText = exactText && exactText !== numericStr ? `${exactText} ≈ ${numericStr}` : numericStr;

  const highlights: CalculusKeyValue[] = [
    { label: 'Definite Integral', value: numericStr, latex: resultLatex },
    { label: 'Interval [a, b]', value: `[${fmtCoord(a)}, ${fmtCoord(b)}]` },
    { label: 'Method', value: methodBadge },
  ];
  if (anti) {
    highlights.push({ label: `Antiderivative F(${variable})`, value: astToText(anti), latex: astToLatex(anti) });
  }
  if (exactBigDec) {
    highlights.push({ label: 'High-Precision F(b)−F(a)', value: exactBigDec });
  }

  return {
    operation: 'definite_integral',
    methodBadge,
    problemLatex: `\\int_{${low.latex}}^{${up.latex}} \\left(${astToLatex(rawAst)}\\right)\\,d${variable}`,
    resultText,
    resultLatex,
    numericValue: numericStr,
    exactNumericValue: exactBigDec,
    steps,
    highlights,
    graphPayload: {
      id: `calc_def_${fText}_${variable}_${a}_${b}`,
      title: `Definite Integral [${fmtCoord(a)}, ${fmtCoord(b)}]`,
      equations: [{ expr: fPlotText, type: 'explicit', color: '#0284C7' }],
      shadedRegions: [
        {
          id: 'def_shaded_area',
          expr: fPlotText,
          xMin: Math.min(a, b),
          xMax: Math.max(a, b),
          label: `Area ≈ ${fmtNum(numQuad, 6)}`,
        },
      ],
      points: boundPts,
      viewport: buildFunctionViewport(fEval, loBound, hiBound, boundPts),
      replaceExisting: true,
    },
  };
}

/* ============================================================================
 * 3. STEP-BY-STEP LIMIT SOLVER
 * ============================================================================ */

function parseApproachTarget(raw: string, angleMode: AngleMode): { approach: number; label: string; latex: string } {
  const clean = raw.trim().toLowerCase();
  if (clean === 'inf' || clean === '+inf' || clean === 'infinity' || clean === '+infinity' || raw.trim() === '∞') {
    return { approach: Infinity, label: '∞', latex: '\\infty' };
  }
  if (clean === '-inf' || clean === '-infinity' || raw.trim() === '-∞') {
    return { approach: -Infinity, label: '-∞', latex: '-\\infty' };
  }
  const ev = evalScalarInput(raw, angleMode);
  return { approach: ev.numeric, label: fmtCoord(ev.numeric), latex: ev.latex };
}

function tryConjugateRationalization(num: MathNode, den: MathNode, v: string): {
  newNum: MathNode;
  newDen: MathNode;
  conjugate: MathNode;
} | null {
  // Check pattern sqrt(A) - B or A - sqrt(B) or sqrt(A) - sqrt(B) in numerator
  if (num.type === 'binary' && (num.op === '-' || num.op === '+')) {
    const hasLeftSqrt = num.left.type === 'call' && num.left.name === 'sqrt';
    const hasRightSqrt = num.right.type === 'call' && num.right.name === 'sqrt';
    if (hasLeftSqrt || hasRightSqrt) {
      const conjOp: '+' | '-' = num.op === '-' ? '+' : '-';
      const conjugate: MathNode = { type: 'binary', op: conjOp, left: num.left, right: num.right };
      const sqLeft: MathNode = { type: 'binary', op: '^', left: num.left, right: { type: 'number', value: '2' } };
      const sqRight: MathNode = { type: 'binary', op: '^', left: num.right, right: { type: 'number', value: '2' } };
      const rawDiffSq = simplifyAst({ type: 'binary', op: '-', left: sqLeft, right: sqRight });
      const newNum = simplifyAst(expandAst(rawDiffSq));

      // Cancel linear factor if newNum / den simplifies polynomially
      const nPoly = extractUnivariatePoly(newNum, v);
      const dPoly = extractUnivariatePoly(den, v);
      if (nPoly && dPoly && nPoly.length >= 2 && dPoly.length >= 2) {
        const ratio = simplifyAst({ type: 'binary', op: '/', left: newNum, right: den });
        return {
          newNum: ratio,
          newDen: conjugate,
          conjugate,
        };
      }
      return {
        newNum,
        newDen: simplifyAst({ type: 'binary', op: '*', left: den, right: conjugate }),
        conjugate,
      };
    }
  }
  return null;
}

export function solveLimitStepByStep(
  exprInput: string,
  variable = 'x',
  approachInput = '0',
  direction: 'both' | 'left' | 'right' = 'both',
  angleMode: AngleMode = 'rad',
): CalculusSolveResult {
  const rawAst = parseExpression(exprInput);
  const sAst = simplifyAst(rawAst);
  const fText = astToText(sAst);
  const fPlotText = toPlotText(sAst, variable);
  const fLatex = astToLatex(sAst);
  const fEval = makeEvalFn(sAst, variable, angleMode);

  const target = parseApproachTarget(approachInput, angleMode);
  const dirSuffix = direction === 'left' ? '^-' : direction === 'right' ? '^+' : '';
  const problemLatex = `\\lim_{${variable} \\to ${target.latex}${dirSuffix}} \\left(${astToLatex(rawAst)}\\right)`;

  const steps: CalculusStep[] = [];
  let methodBadge = 'Direct Substitution';
  let resultVal = 'undefined';
  let resultLatex = '\\text{undefined}';
  let finiteLimitNum: number | null = null;

  if (!Number.isFinite(target.approach)) {
    const sign = target.approach > 0 ? 1 : -1;
    // Check rational P(x)/Q(x) asymptotic degree comparison first
    if (sAst.type === 'binary' && sAst.op === '/') {
      const numPoly = extractUnivariatePoly(sAst.left, variable);
      const denPoly = extractUnivariatePoly(sAst.right, variable);
      if (numPoly && denPoly) {
        const degN = numPoly.length - 1;
        const degD = denPoly.length - 1;
        const leadN = numPoly[degN];
        const leadD = denPoly[degD];
        methodBadge = 'Asymptotic Degree Analysis';

        if (degN < degD) {
          resultVal = '0';
          resultLatex = '0';
          finiteLimitNum = 0;
          steps.push({
            title: `Compare degrees: deg(numerator) = ${degN} < deg(denominator) = ${degD}`,
            rule: 'Rational Asymptote Rule',
            latex: `\\lim_{${variable} \\to ${target.latex}} ${fLatex} = 0`,
            explanation: 'Because the denominator grows faster than the numerator, the rational limit at infinity is 0.',
          });
        } else if (degN === degD) {
          const ratio = leadN.div(leadD);
          resultVal = ratio.toString();
          resultLatex = astToLatex(ratio.toNode());
          finiteLimitNum = ratio.toNumber();
          steps.push({
            title: `Equal degrees (${degN} = ${degD}): take ratio of leading coefficients`,
            rule: 'Leading Coefficient Ratio',
            latex: `\\lim_{${variable} \\to ${target.latex}} \\frac{${astToLatex(leadN.toNode())}${variable}^{${degN}}}{${astToLatex(leadD.toNode())}${variable}^{${degD}}} = ${resultLatex}`,
            explanation: `Divide top and bottom by ${variable}^${degN}; lower-degree terms vanish as ${variable} → ${target.label}.`,
          });
        } else {
          const leadRatio = leadN.div(leadD).toNumber();
          const parity = (degN - degD) % 2 === 1 ? sign : 1;
          const totalSign = leadRatio * parity >= 0 ? 1 : -1;
          resultVal = totalSign > 0 ? '∞' : '-∞';
          resultLatex = totalSign > 0 ? '\\infty' : '-\\infty';
          steps.push({
            title: `Numerator degree (${degN}) exceeds denominator degree (${degD})`,
            rule: 'Divergent Leading Term',
            latex: `\\lim_{${variable} \\to ${target.latex}} ${fLatex} = ${resultLatex}`,
            explanation: `The numerator dominates, diverging to ${resultVal}.`,
          });
        }
      }
    }

    if (steps.length === 0) {
      const symLim = computeLimit(sAst, variable, target.approach);
      methodBadge = symLim.method;
      resultVal = symLim.value;
      resultLatex = symLim.latex;
      if (resultVal === 'e') {
        finiteLimitNum = Math.E;
      } else {
        const parsedNum = Number(resultVal);
        if (Number.isFinite(parsedNum)) finiteLimitNum = parsedNum;
      }

      if (sAst.type === 'binary' && sAst.op === '^' && symLim.method.includes('ln-transform')) {
        steps.push({
          title: 'Identify exponential indeterminate form 1^∞',
          rule: 'Indeterminate Form Check',
          latex: `\\left(${astToLatex(sAst.left)}\\right)^{${astToLatex(sAst.right)}} \\xrightarrow{${variable}\\to ${target.latex}} 1^{\\infty}`,
          explanation: `The base tends to 1 while the exponent grows without bound as ${variable} → ${target.label}.`,
        });
        steps.push({
          title: 'Take natural logarithm: ln(L) = lim g·ln(f)',
          rule: 'Logarithmic Transformation',
          latex: `\\ln(L) = \\lim_{${variable} \\to ${target.latex}} ${astToLatex(sAst.right)} \\cdot \\ln\\left(${astToLatex(sAst.left)}\\right)`,
          explanation: `Rewrite f(${variable})^g(${variable}) as exp(g(${variable})·ln(f(${variable}))) and evaluate the product limit.`,
        });
        steps.push({
          title: 'Exponentiate to recover exact limit L',
          rule: 'Exponential Recovery',
          latex: `L = e^{\\ln(L)} = ${resultLatex}`,
          explanation: `Exponentiating the transformed limit yields ${resultVal}.`,
        });
      } else {
        steps.push({
          title: `Analyze tail behavior as ${variable} → ${target.label}`,
          rule: symLim.method,
          latex: `\\lim_{${variable} \\to ${target.latex}} ${fLatex} = ${resultLatex}`,
          explanation: `Evaluate ${fText} asymptotically as ${variable} → ${target.label} to determine horizontal asymptote or divergence.`,
        });
      }
    }

    const vp = buildFunctionViewport(fEval, target.approach > 0 ? 0 : -20, target.approach > 0 ? 20 : 0);
    return {
      operation: 'limit',
      methodBadge,
      problemLatex,
      resultText: resultVal,
      resultLatex,
      numericValue: finiteLimitNum !== null ? fmtNum(finiteLimitNum, 10) : undefined,
      steps,
      highlights: [
        { label: 'Target', value: `${variable} → ${target.label}` },
        { label: 'Limit Result', value: resultVal, latex: resultLatex },
        { label: 'Method', value: methodBadge },
      ],
      graphPayload: {
        id: `calc_lim_${fText}_${variable}_${target.label}`,
        title: `Limit as ${variable} → ${target.label}`,
        equations: [{ expr: fPlotText, type: 'explicit', color: '#0284C7' }],
        points: [],
        viewport: vp,
        replaceExisting: true,
      },
    };
  }

  // FINITE APPROACH x -> c
  const c = target.approach;
  const direct = fEval(c);

  if (Number.isFinite(direct)) {
    const clean = fmtNum(direct, 10);
    finiteLimitNum = direct;
    resultVal = clean;
    resultLatex = clean;
    // Try exact symbolic substitution value if clean
    try {
      const cAst = evalScalarInput(approachInput, angleMode).ast;
      const symSub = simplifyAst(substituteSymbol(sAst, variable, cAst));
      const rat = nodeToRational(symSub);
      if (rat) {
        resultVal = rat.toString();
        resultLatex = astToLatex(rat.toNode());
      } else if (!dependsOn(symSub, variable) && astToText(symSub).length < 28) {
        resultLatex = astToLatex(symSub);
      }
    } catch {
      // Ignore symbolic sub errors
    }

    steps.push({
      title: `Substitute ${variable} = ${target.label} directly`,
      rule: 'Direct Substitution',
      latex: `\\lim_{${variable} \\to ${target.latex}${dirSuffix}} ${fLatex} = ${resultLatex}`,
      explanation: `Since the expression is continuous and defined at ${variable} = ${target.label}, direct substitution yields the exact limit.`,
    });
  } else {
    // Analyze one-sided behavior first for jump discontinuities or vertical asymptotes
    const leftProbe = fEval(c - 1e-7);
    const rightProbe = fEval(c + 1e-7);
    const leftDeep = fEval(c - 1e-9);
    const rightDeep = fEval(c + 1e-9);

    const isPole = (p1: number, p2: number) => !Number.isFinite(p1) || Math.abs(p2) > 1e6;
    const oneSidedDiff = Number.isFinite(leftProbe) && Number.isFinite(rightProbe) && Math.abs(leftProbe - rightProbe) > 1e-3;

    if (direction === 'left' || direction === 'right') {
      const probe1 = direction === 'left' ? leftProbe : rightProbe;
      const probe2 = direction === 'left' ? leftDeep : rightDeep;
      if (isPole(probe1, probe2) && Math.abs(probe2) > Math.abs(probe1) * 5) {
        const infSign = probe2 > 0 ? '\\infty' : '-\\infty';
        resultVal = probe2 > 0 ? '∞' : '-∞';
        resultLatex = infSign;
        methodBadge = 'One-Sided Asymptote';
        steps.push({
          title: `Check ${direction}-hand approach as ${variable} → ${target.label}${dirSuffix}`,
          rule: 'One-Sided Infinite Limit',
          latex: `\\lim_{${variable} \\to ${target.latex}${dirSuffix}} ${fLatex} = ${resultLatex}`,
          explanation: `As ${variable} approaches ${target.label} from the ${direction}, values grow without bound toward ${resultVal}.`,
        });
      } else if (Number.isFinite(probe1)) {
        const clean = fmtNum(probe1, 9);
        finiteLimitNum = probe1;
        resultVal = clean;
        resultLatex = clean;
        methodBadge = `One-Sided Limit (${direction})`;
        steps.push({
          title: `Evaluate ${direction}-hand limit as ${variable} → ${target.label}${dirSuffix}`,
          rule: 'One-Sided Evaluation',
          latex: `\\lim_{${variable} \\to ${target.latex}${dirSuffix}} ${fLatex} = ${clean}`,
          explanation: `Approaching from the ${direction} gives f(${target.label}${dirSuffix}) → ${clean}.`,
        });
      }
    } else if (oneSidedDiff && Math.abs(leftDeep - leftProbe) < 1e-2 && Math.abs(rightDeep - rightProbe) < 1e-2) {
      methodBadge = 'Jump Discontinuity (DNE)';
      resultVal = 'DNE (Does Not Exist)';
      resultLatex = '\\text{DNE (left } \\ne \\text{ right)}';
      steps.push({
        title: `Direct substitution at ${variable} = ${target.label} is undefined`,
        rule: 'Indeterminate / Discontinuity Check',
        latex: `f(${target.latex}) \\text{ is undefined}`,
        explanation: 'Cannot evaluate directly; inspect left-hand and right-hand limits.',
      });
      steps.push({
        title: 'Compare Left-Hand and Right-Hand Limits',
        rule: 'Two-Sided Limit Existence Test',
        latex: `\\lim_{${variable}\\to ${target.latex}^-} f(${variable}) = ${fmtNum(leftProbe, 7)} \\neq \\lim_{${variable}\\to ${target.latex}^+} f(${variable}) = ${fmtNum(rightProbe, 7)}`,
        explanation: 'Because the left-hand and right-hand limits disagree, the two-sided limit does not exist.',
      });
    } else if (sAst.type === 'binary' && sAst.op === '/') {
      const nVal = makeEvalFn(sAst.left, variable, angleMode)(c);
      const dVal = makeEvalFn(sAst.right, variable, angleMode)(c);
      const isZeroOverZero = Math.abs(nVal) < 1e-9 && Math.abs(dVal) < 1e-9;
      const isInfOverInf = (!Number.isFinite(nVal) || Math.abs(nVal) > 1e8) && (!Number.isFinite(dVal) || Math.abs(dVal) > 1e8);

      if (isZeroOverZero || isInfOverInf) {
        steps.push({
          title: 'Identify indeterminate form on direct substitution',
          rule: 'Indeterminate Form Check',
          latex: `\\frac{${astToLatex(sAst.left)}}{${astToLatex(sAst.right)}} \\xrightarrow{${variable}\\to ${target.latex}} ${isZeroOverZero ? '\\frac{0}{0}' : '\\frac{\\infty}{\\infty}'}`,
          explanation: 'Both numerator and denominator tend toward ' + (isZeroOverZero ? '0' : '∞') + ', so algebraic reduction or L’Hôpital’s Rule is needed.',
        });

        let solvedByAlgebra = false;

        // Try Factoring & Cancellation if rational polynomial
        if (isZeroOverZero) {
          const nPoly = extractUnivariatePoly(sAst.left, variable);
          const dPoly = extractUnivariatePoly(sAst.right, variable);
          if (nPoly && dPoly) {
            const facN = factorAst(sAst.left, variable);
            const facD = factorAst(sAst.right, variable);
            const numAfter = differentiateAst(sAst.left, variable);
            const denAfter = differentiateAst(sAst.right, variable);
            const symLim = computeLimit(sAst, variable, c);
            if (symLim.value !== 'undefined') {
              solvedByAlgebra = true;
              methodBadge = 'Factor & Cancel';
              resultVal = symLim.value;
              resultLatex = symLim.latex;
              const pNum = Number(resultVal);
              if (Number.isFinite(pNum)) finiteLimitNum = pNum;

              steps.push({
                title: 'Factor numerator and denominator & cancel common root factor',
                rule: 'Algebraic Factoring',
                latex: `\\frac{${astToLatex(facN)}}{${astToLatex(facD)}} \\implies \\text{cancel common factor at } ${variable} = ${target.latex}`,
                explanation: `Factor out (${variable} - ${target.label}) from numerator and denominator to remove the removable hole.`,
              });
              steps.push({
                title: 'Evaluate reduced expression at limit point',
                rule: 'Direct Substitution After Cancel',
                latex: `\\lim_{${variable} \\to ${target.latex}} ${fLatex} = ${resultLatex}`,
                explanation: `Substitute ${variable} = ${target.label} into the simplified quotient (verified with ${astToText(numAfter)} / ${astToText(denAfter)} = ${resultVal}).`,
              });
            }
          }
        }

        // Try Conjugate Rationalization for square-root numerators
        if (!solvedByAlgebra && isZeroOverZero) {
          const conj = tryConjugateRationalization(sAst.left, sAst.right, variable);
          if (conj) {
            const probeVal = makeEvalFn(
              { type: 'binary', op: '/', left: conj.newNum, right: conj.newDen },
              variable,
              angleMode,
            )(c);
            const symLim = computeLimit(sAst, variable, c);
            if (Number.isFinite(probeVal) || symLim.value !== 'undefined') {
              solvedByAlgebra = true;
              methodBadge = 'Conjugate Rationalization';
              resultVal = Number.isFinite(probeVal) ? fmtNum(probeVal, 10) : symLim.value;
              resultLatex = resultVal;
              finiteLimitNum = Number(resultVal);

              steps.push({
                title: 'Multiply numerator & denominator by the radical conjugate',
                rule: 'Conjugate Rationalization',
                latex: `\\frac{${astToLatex(sAst.left)}}{${astToLatex(sAst.right)}} \\cdot \\frac{${astToLatex(conj.conjugate)}}{${astToLatex(conj.conjugate)}}`,
                explanation: `Use (a - b)(a + b) = a² - b² to eliminate the square root in the numerator.`,
              });
              steps.push({
                title: 'Cancel common factor and substitute',
                rule: 'Reduced Quotient Evaluation',
                latex: `\\lim_{${variable} \\to ${target.latex}} ${fLatex} = ${resultLatex}`,
                explanation: `After canceling the zero factor, substituting ${variable} = ${target.label} gives ${resultVal}.`,
              });
            }
          }
        }

        // Fallback to iterative L'Hopital's Rule
        if (!solvedByAlgebra) {
          let curN = sAst.left;
          let curD = sAst.right;
          for (let iter = 1; iter <= 4; iter++) {
            curN = differentiateAst(curN, variable);
            curD = differentiateAst(curD, variable);
            const ratioExpr: MathNode = { type: 'binary', op: '/', left: curN, right: curD };
            const ratioVal = makeEvalFn(ratioExpr, variable, angleMode)(c);
            if (Number.isFinite(ratioVal)) {
              solvedByAlgebra = true;
              methodBadge = `L'Hôpital's Rule (${iter} step${iter > 1 ? 's' : ''})`;
              const clean = fmtNum(ratioVal, 10);
              finiteLimitNum = ratioVal;
              resultVal = clean;
              resultLatex = clean;
              steps.push({
                title: `Apply L'Hôpital's Rule (Step ${iter})`,
                rule: "L'Hôpital's Rule",
                latex: `\\lim_{${variable} \\to ${target.latex}} \\frac{\\frac{d}{d${variable}}[\\text{num}]}{\\frac{d}{d${variable}}[\\text{den}]} = \\lim_{${variable} \\to ${target.latex}} \\frac{${astToLatex(curN)}}{${astToLatex(curD)}} = ${clean}`,
                explanation: `Differentiate numerator and denominator separately and re-evaluate at ${variable} = ${target.label}.`,
              });
              break;
            }
            const nextN = makeEvalFn(curN, variable, angleMode)(c);
            const nextD = makeEvalFn(curD, variable, angleMode)(c);
            steps.push({
              title: `L'Hôpital Step ${iter} remains indeterminate`,
              rule: "L'Hôpital's Rule (Iterate)",
              latex: `\\frac{${astToLatex(curN)}}{${astToLatex(curD)}} \\xrightarrow{${variable}\\to ${target.latex}} \\frac{${fmtCoord(nextN)}}{${fmtCoord(nextD)}}`,
              explanation: 'Differentiate top and bottom once more.',
            });
          }
        }
      }
    }

    // Final numerical two-sided probe fallback if still unresolved
    if (steps.length === 0 || resultVal === 'undefined') {
      if (isPole(leftProbe, leftDeep) && isPole(rightProbe, rightDeep)) {
        if (leftDeep * rightDeep < 0) {
          methodBadge = 'Vertical Asymptote (DNE)';
          resultVal = 'DNE (±∞)';
          resultLatex = '\\text{DNE } (-\\infty \\text{ vs } +\\infty)';
        } else {
          const infStr = leftDeep > 0 ? '∞' : '-∞';
          methodBadge = 'Vertical Asymptote';
          resultVal = infStr;
          resultLatex = leftDeep > 0 ? '\\infty' : '-\\infty';
        }
        steps.push({
          title: `Vertical asymptote at ${variable} = ${target.label}`,
          rule: 'Asymptotic Divergence',
          latex: `\\lim_{${variable} \\to ${target.latex}^-} f = ${leftDeep > 0 ? '+\\infty' : '-\\infty'}, \\quad \\lim_{${variable} \\to ${target.latex}^+} f = ${rightDeep > 0 ? '+\\infty' : '-\\infty'}`,
          explanation: `Denominator vanishes with non-zero numerator near ${variable} = ${target.label}.`,
        });
      } else if (Number.isFinite(leftProbe) && Number.isFinite(rightProbe) && Math.abs(leftProbe - rightProbe) < 1e-4) {
        const avg = (leftProbe + rightProbe) / 2;
        const clean = fmtNum(avg, 9);
        finiteLimitNum = avg;
        resultVal = clean;
        resultLatex = clean;
        methodBadge = 'Two-Sided Convergence';
        steps.push({
          title: `Verify left and right convergence near ${variable} = ${target.label}`,
          rule: 'Two-Sided Probe',
          latex: `\\lim_{${variable}\\to ${target.latex}^-} f = ${fmtNum(leftProbe, 7)}, \\; \\lim_{${variable}\\to ${target.latex}^+} f = ${fmtNum(rightProbe, 7)} \\implies L = ${clean}`,
          explanation: 'Both one-sided limits converge to the same finite value.',
        });
      }
    }
  }

  const pts: PlotPoint2D[] = [];
  if (finiteLimitNum !== null && Number.isFinite(finiteLimitNum)) {
    pts.push({
      id: 'limit_pt',
      x: c,
      y: finiteLimitNum,
      label: 'Limit L',
      color: '#10B981',
      source: 'solver',
    });
  }

  return {
    operation: 'limit',
    methodBadge,
    problemLatex,
    resultText: resultVal,
    resultLatex,
    numericValue: finiteLimitNum !== null ? fmtNum(finiteLimitNum, 10) : undefined,
    steps,
    highlights: [
      { label: 'Approach', value: `${variable} → ${target.label}${direction === 'left' ? '⁻' : direction === 'right' ? '⁺' : ''}` },
      { label: 'Limit Value', value: resultVal, latex: resultLatex },
      { label: 'Method', value: methodBadge },
    ],
    graphPayload: {
      id: `calc_lim_${fText}_${variable}_${c}_${direction}`,
      title: `Limit at ${variable} = ${target.label}`,
      equations: [{ expr: fPlotText, type: 'explicit', color: '#0284C7' }],
      points: pts,
      viewport: buildFunctionViewport(fEval, c - 4, c + 4, pts),
      replaceExisting: true,
    },
  };
}

/* ============================================================================
 * 4. STEP-BY-STEP TAYLOR / MACLAURIN SERIES EXPANSION
 * ============================================================================ */

export function solveTaylorSeriesStepByStep(
  exprInput: string,
  variable = 'x',
  centerInput = '0',
  order = 5,
  angleMode: AngleMode = 'rad',
): CalculusSolveResult {
  const safeOrder = Math.max(1, Math.min(10, Math.floor(order)));
  const rawAst = parseExpression(exprInput);
  const sAst = simplifyAst(rawAst);
  const fText = astToText(sAst);
  const fEval = makeEvalFn(sAst, variable, angleMode);

  const centerInfo = evalScalarInput(centerInput, angleMode);
  const c = centerInfo.numeric;
  const seriesAst = taylorSeriesAst(sAst, variable, c, safeOrder);
  const seriesText = astToText(seriesAst);
  const seriesLatex = astToLatex(seriesAst);

  const steps: CalculusStep[] = [];
  const subSteps: CalculusStep[] = [];
  let current = sAst;
  let fact = 1n;

  for (let k = 0; k <= safeOrder; k++) {
    if (k > 0) {
      fact *= BigInt(k);
      current = differentiateAst(current, variable);
    }
    const evalDeriv = makeEvalFn(current, variable, angleMode)(c);
    const coeff = evalDeriv / Number(fact);
    const derivLabel = k === 0 ? `f(${variable})` : k === 1 ? `f'(${variable})` : `f^{(${k})}(${variable})`;
    subSteps.push({
      title: `Order k = ${k} (${k}! = ${fact.toString()})`,
      rule: k === 0 ? 'Zeroth Term' : `Derivative Order ${k}`,
      latex: `${derivLabel} = ${astToLatex(current)} \\implies a_{${k}} = \\frac{${fmtNum(evalDeriv, 7)}}{${fact.toString()}} = ${fmtNum(coeff, 7)}`,
      explanation: `Evaluate ${derivLabel} at ${variable} = ${centerInfo.latex} and divide by ${k}!`,
    });
  }

  steps.push({
    title: c === 0 ? `Compute Maclaurin coefficients up to degree ${safeOrder}` : `Compute Taylor coefficients around ${variable} = ${centerInfo.label}`,
    rule: c === 0 ? 'Maclaurin Series Formula' : 'Taylor Series Formula',
    latex: `T_{${safeOrder}}(${variable}) = \\sum_{k=0}^{${safeOrder}} \\frac{f^{(k)}(${centerInfo.latex})}{k!}(${c === 0 ? variable : `${variable} - ${centerInfo.latex}`})^k`,
    explanation: `Generate successive derivatives f^(k)(${variable}) and compute each polynomial coefficient a_k = f^(k)(c)/k!.`,
    subSteps,
  });

  steps.push({
    title: `Assemble degree-${safeOrder} approximating polynomial`,
    rule: 'Partial Sum Polynomial',
    latex: `T_{${safeOrder}}(${variable}) = ${seriesLatex}`,
    explanation: 'Sum all non-zero Taylor terms to form the approximating polynomial.',
  });

  const sampleX = c + 0.5;
  const fSample = fEval(sampleX);
  const tSample = makeEvalFn(seriesAst, variable, angleMode)(sampleX);
  const approxError = Number.isFinite(fSample) && Number.isFinite(tSample) ? Math.abs(fSample - tSample) : NaN;

  const fc = fEval(c);
  const pts: PlotPoint2D[] = Number.isFinite(fc)
    ? [{ id: 'taylor_center', x: c, y: fc, label: `Center (${fmtCoord(c)}, ${fmtCoord(fc)})`, color: '#10B981', source: 'solver' }]
    : [];

  const fPlotText = toPlotText(sAst, variable);
  const seriesPlotText = toPlotText(seriesAst, variable);

  return {
    operation: 'taylor',
    methodBadge: c === 0 ? `Maclaurin (Order ${safeOrder})` : `Taylor at c=${centerInfo.label} (Order ${safeOrder})`,
    problemLatex: `T_{${safeOrder}}\\left(${astToLatex(rawAst)}\\right) \\text{ around } ${variable} = ${centerInfo.latex}`,
    resultText: `T_${safeOrder}(${variable}) = ${seriesText}`,
    resultLatex: `${seriesLatex} + O\\left(${c === 0 ? variable : `(${variable} - ${centerInfo.latex})`}^{${safeOrder + 1}}\\right)`,
    numericValue: Number.isFinite(approxError) ? fmtNum(approxError, 5) : undefined,
    steps,
    highlights: [
      { label: 'Expansion Center', value: `${variable} = ${centerInfo.label}` },
      { label: 'Polynomial Order', value: `Degree ${safeOrder}` },
      { label: `Error at ${variable} = ${fmtCoord(sampleX)}`, value: Number.isFinite(approxError) ? fmtNum(approxError, 5) : 'N/A' },
    ],
    graphPayload: {
      id: `calc_taylor_${fText}_${variable}_${c}_${safeOrder}`,
      title: `f(${variable}) vs T_${safeOrder}(${variable}) around c=${centerInfo.label}`,
      equations: [
        { expr: fPlotText, type: 'explicit', color: '#0284C7' },
        { expr: seriesPlotText, type: 'explicit', color: '#E11D48' },
      ],
      points: pts,
      viewport: buildFunctionViewport(fEval, c - 3.5, c + 3.5, pts),
      replaceExisting: true,
    },
  };
}

/* ============================================================================
 * 5. FULL CURVE ANALYSIS (f, f', f'', Extrema, Inflections, Concavity)
 * ============================================================================ */

function findBracketedRoots(fn: (x: number) => number, xMin: number, xMax: number, samples = 360): number[] {
  const roots: number[] = [];
  const dx = (xMax - xMin) / samples;
  let px = xMin;
  let py = fn(px);

  const pushUnique = (rx: number) => {
    if (!Number.isFinite(rx)) return;
    if (roots.every((r) => Math.abs(r - rx) > 1e-4)) {
      roots.push(rx);
    }
  };

  if (Number.isFinite(py) && Math.abs(py) < 1e-10) pushUnique(px);

  for (let i = 1; i <= samples; i++) {
    const x = xMin + i * dx;
    const y = fn(x);
    if (Number.isFinite(py) && Number.isFinite(y)) {
      if (Math.abs(y) < 1e-10) {
        pushUnique(x);
      } else if (py * y < 0 && Math.abs(y - py) / dx < 1e4) {
        const rx = brentRoot(fn, px, x, 1e-10, 50);
        if (rx !== null && Math.abs(fn(rx)) < 1e-4) {
          pushUnique(rx);
        }
      }
    }
    px = x;
    py = y;
  }
  return roots.sort((a, b) => a - b);
}

export function solveCurveAnalysisStepByStep(
  exprInput: string,
  variable = 'x',
  xMin = -6,
  xMax = 6,
  angleMode: AngleMode = 'rad',
): CalculusSolveResult {
  const lo = Math.min(xMin, xMax);
  const hi = Math.max(xMin, xMax);
  const rawAst = parseExpression(exprInput);
  const sAst = simplifyAst(rawAst);
  const fText = astToText(sAst);
  const fLatex = astToLatex(sAst);

  const d1Ast = differentiateAst(sAst, variable);
  const d2Ast = differentiateAst(d1Ast, variable);
  const d1Text = astToText(d1Ast);
  const d2Text = astToText(d2Ast);

  const fEval = makeEvalFn(sAst, variable, angleMode);
  const d1Eval = makeEvalFn(d1Ast, variable, angleMode);
  const d2Eval = makeEvalFn(d2Ast, variable, angleMode);

  const roots = findBracketedRoots(fEval, lo, hi, 320);
  const criticalXs = findBracketedRoots(d1Eval, lo, hi, 320);
  const inflectionXs = findBracketedRoots(d2Eval, lo, hi, 320).filter((ix) => {
    const l = d2Eval(ix - 1e-3);
    const r = d2Eval(ix + 1e-3);
    return Number.isFinite(l) && Number.isFinite(r) && l * r < 0;
  });

  const extrema: Array<{ kind: 'Local Minimum' | 'Local Maximum' | 'Saddle Point'; x: number; y: number }> = [];
  for (const cx of criticalXs) {
    const y = fEval(cx);
    if (!Number.isFinite(y)) continue;
    const d2 = d2Eval(cx);
    const l1 = d1Eval(cx - 1e-4);
    const r1 = d1Eval(cx + 1e-4);
    let kind: 'Local Minimum' | 'Local Maximum' | 'Saddle Point' = 'Saddle Point';
    if (Number.isFinite(d2) && Math.abs(d2) > 1e-6) {
      kind = d2 > 0 ? 'Local Minimum' : 'Local Maximum';
    } else if (Number.isFinite(l1) && Number.isFinite(r1)) {
      if (l1 < 0 && r1 > 0) kind = 'Local Minimum';
      else if (l1 > 0 && r1 < 0) kind = 'Local Maximum';
    }
    extrema.push({ kind, x: cx, y });
  }

  // Build monotonicity intervals
  const cuts = [lo, ...criticalXs.filter((c) => c > lo + 1e-4 && c < hi - 1e-4), hi];
  const incIntervals: string[] = [];
  const decIntervals: string[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const mid = (cuts[i] + cuts[i + 1]) / 2;
    const slope = d1Eval(mid);
    if (!Number.isFinite(slope)) continue;
    const label = `(${fmtCoord(cuts[i])}, ${fmtCoord(cuts[i + 1])})`;
    if (slope > 0) incIntervals.push(label);
    else if (slope < 0) decIntervals.push(label);
  }

  const steps: CalculusStep[] = [
    {
      title: "Compute first and second derivatives f'(x) & f''(x)",
      rule: 'Derivative Analysis',
      latex: `f'(${variable}) = ${astToLatex(d1Ast)}, \\qquad f''(${variable}) = ${astToLatex(d2Ast)}`,
      explanation: "Find f'(x) for monotonicity and critical points, and f''(x) for concavity and inflection points.",
      subSteps: traceDerivativeSteps(sAst, variable, 0),
    },
    {
      title: `Solve f'(${variable}) = 0 and classify via Second Derivative Test`,
      rule: 'Second Derivative Test',
      latex:
        extrema.length > 0
          ? extrema.map((e) => `(${fmtCoord(e.x)}, ${fmtCoord(e.y)}) \\;\\text{[${e.kind}]}`).join(',\\; ')
          : `\\text{No critical points detected in } [${fmtCoord(lo)}, ${fmtCoord(hi)}]`,
      explanation: `Evaluate f''(x) at each stationary point: f'' > 0 gives a Local Minimum, f'' < 0 gives a Local Maximum.`,
    },
    {
      title: `Solve f''(${variable}) = 0 for inflection points & concavity`,
      rule: 'Concavity & Inflection Test',
      latex:
        inflectionXs.length > 0
          ? inflectionXs.map((ix) => `(${fmtCoord(ix)}, ${fmtCoord(fEval(ix))})`).join(',\\; ')
          : `\\text{No concavity sign changes in } [${fmtCoord(lo)}, ${fmtCoord(hi)}]`,
      explanation: 'Inflection points occur where f\'\'(x) changes sign from positive (concave up) to negative (concave down) or vice versa.',
    },
    {
      title: 'Monotonicity intervals (increasing vs decreasing)',
      rule: 'First Derivative Sign Chart',
      latex: `\\text{Increasing: } ${incIntervals.join(' \\cup ') || '\\emptyset'} \\qquad \\text{Decreasing: } ${decIntervals.join(' \\cup ') || '\\emptyset'}`,
      explanation: "Determine where f'(x) > 0 (rising) and f'(x) < 0 (falling) between critical points.",
    },
  ];

  const points: PlotPoint2D[] = [];
  extrema.forEach((e, idx) => {
    points.push({
      id: `ca_ext_${idx}`,
      x: e.x,
      y: e.y,
      label: e.kind === 'Local Minimum' ? 'Min' : e.kind === 'Local Maximum' ? 'Max' : 'Saddle',
      color: '#10B981',
      source: 'solver',
    });
  });
  inflectionXs.forEach((ix, idx) => {
    const iy = fEval(ix);
    if (Number.isFinite(iy)) {
      points.push({
        id: `ca_inf_${idx}`,
        x: ix,
        y: iy,
        label: 'Inflect',
        color: '#7C3AED',
        source: 'solver',
      });
    }
  });
  roots.slice(0, 6).forEach((rx, idx) => {
    if (!points.some((p) => Math.abs(p.x - rx) < 1e-3)) {
      points.push({
        id: `ca_root_${idx}`,
        x: rx,
        y: 0,
        label: 'Root',
        color: '#0284C7',
        source: 'solver',
      });
    }
  });

  const highlights: CalculusKeyValue[] = [
    { label: `f'(${variable})`, value: d1Text, latex: astToLatex(d1Ast) },
    { label: `f''(${variable})`, value: d2Text, latex: astToLatex(d2Ast) },
    {
      label: 'Extrema',
      value: extrema.map((e) => `${e.kind.replace('Local ', '')} (${fmtCoord(e.x)}, ${fmtCoord(e.y)})`).join('; ') || 'None in interval',
    },
    {
      label: 'Inflection Points',
      value: inflectionXs.map((ix) => `(${fmtCoord(ix)}, ${fmtCoord(fEval(ix))})`).join('; ') || 'None in interval',
    },
    { label: 'Increasing On', value: incIntervals.join(', ') || 'None' },
    { label: 'Decreasing On', value: decIntervals.join(', ') || 'None' },
  ];

  const fPlotText = toPlotText(sAst, variable);
  const d1PlotText = toPlotText(d1Ast, variable);
  const vp = points.length > 0 ? computeViewportForPoints(points, 3.5) : buildFunctionViewport(fEval, lo, hi);

  return {
    operation: 'curve_analysis',
    methodBadge: `Full Curve Analysis [${fmtCoord(lo)}, ${fmtCoord(hi)}]`,
    problemLatex: `f(${variable}) = ${fLatex}`,
    resultText: `f' = ${d1Text} | f'' = ${d2Text}`,
    resultLatex: `f'(${variable}) = ${astToLatex(d1Ast)}, \\quad f''(${variable}) = ${astToLatex(d2Ast)}`,
    steps,
    highlights,
    graphPayload: {
      id: `calc_curve_${fText}_${variable}_${lo}_${hi}`,
      title: `Curve Analysis: f(${variable}) & f'(${variable})`,
      equations: [
        { expr: fPlotText, type: 'explicit', color: '#0284C7' },
        { expr: d1PlotText, type: 'explicit', color: '#D97706' },
      ],
      points,
      viewport: vp,
      replaceExisting: true,
    },
  };
}

/* ============================================================================
 * 6. IMPLICIT DIFFERENTIATION SOLVER (F(x, y) = 0 -> dy/dx = -Fx / Fy)
 * ============================================================================ */

export function solveImplicitDiffStepByStep(
  eqInput: string,
  indepVar = 'x',
  depVar = 'y',
  evalPoint?: { x?: string; y?: string },
  angleMode: AngleMode = 'rad',
): CalculusSolveResult {
  const raw = eqInput.trim();
  const parsed = parseExpression(raw);
  const fAst =
    parsed.type === 'binary' && parsed.op === '='
      ? simplifyAst({ type: 'binary', op: '-', left: parsed.left, right: parsed.right })
      : simplifyAst(parsed);

  const fxAst = differentiateAst(fAst, indepVar);
  const fyAst = differentiateAst(fAst, depVar);
  const negFx = simplifyAst({ type: 'unary', op: '-', arg: fxAst });

  const splitScalar = (node: MathNode): { sign: number; num: number; den: number; rest: MathNode } => {
    let cur = node;
    let sign = 1;
    while (cur.type === 'unary' && cur.op === '-') {
      sign *= -1;
      cur = cur.arg;
    }
    if (cur.type === 'number' && /^\d+$/.test(cur.value)) {
      return { sign, num: Number(cur.value), den: 1, rest: { type: 'number', value: '1' } };
    }
    if (cur.type === 'binary' && cur.op === '*') {
      const l = splitScalar(cur.left);
      const r = splitScalar(cur.right);
      const hasLNum = cur.left.type === 'number' && /^\d+$/.test(cur.left.value);
      const hasRNum = cur.right.type === 'number' && /^\d+$/.test(cur.right.value);
      if (hasLNum) {
        return { sign: sign * l.sign * r.sign, num: l.num * r.num, den: 1, rest: r.rest };
      }
      if (hasRNum) {
        return { sign: sign * l.sign * r.sign, num: l.num * r.num, den: 1, rest: l.rest };
      }
    }
    return { sign, num: 1, den: 1, rest: cur };
  };

  const gcdInt = (a: number, b: number): number => {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y !== 0) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x || 1;
  };

  let dydxAst = simplifyAst({ type: 'binary', op: '/', left: negFx, right: fyAst });
  const top = splitScalar(negFx);
  const bot = splitScalar(fyAst);
  if (Number.isInteger(top.num) && Number.isInteger(bot.num)) {
    const g = gcdInt(top.num, bot.num);
    const overallSign = top.sign * bot.sign;
    const tNum = top.num / g;
    const bNum = bot.num / g;
    const numCore =
      tNum === 1
        ? top.rest
        : simplifyAst({ type: 'binary', op: '*', left: { type: 'number', value: String(tNum) }, right: top.rest });
    const denCore =
      bNum === 1
        ? bot.rest
        : simplifyAst({ type: 'binary', op: '*', left: { type: 'number', value: String(bNum) }, right: bot.rest });
    const ratio = simplifyAst({ type: 'binary', op: '/', left: numCore, right: denCore });
    dydxAst = overallSign < 0 ? simplifyAst({ type: 'unary', op: '-', arg: ratio }) : ratio;
  }

  const dydxText = astToText(dydxAst);
  const dydxLatex = astToLatex(dydxAst);

  const steps: CalculusStep[] = [
    {
      title: `Rewrite equation in standard implicit form F(${indepVar}, ${depVar}) = 0`,
      rule: 'Implicit Function Form',
      latex: `F(${indepVar}, ${depVar}) = ${astToLatex(fAst)} = 0`,
      explanation: `Move all terms to the left-hand side to define F(${indepVar}, ${depVar}).`,
    },
    {
      title: `Compute partial derivatives ∂F/∂${indepVar} and ∂F/∂${depVar}`,
      rule: 'Partial Differentiation',
      latex: `F_{${indepVar}} = ${astToLatex(fxAst)}, \\qquad F_{${depVar}} = ${astToLatex(fyAst)}`,
      explanation: `Differentiate F treating ${depVar} as constant for F_${indepVar}, and ${indepVar} as constant for F_${depVar}.`,
    },
    {
      title: `Apply Implicit Function Theorem: d${depVar}/d${indepVar} = −F_${indepVar} / F_${depVar}`,
      rule: 'Implicit Function Theorem',
      latex: `\\frac{d${depVar}}{d${indepVar}} = -\\frac{F_{${indepVar}}}{F_{${depVar}}} = ${dydxLatex}`,
      explanation: `Divide −∂F/∂${indepVar} by ∂F/∂${depVar} (assuming F_${depVar} ≠ 0).`,
    },
  ];

  let plotEq = raw.includes('=') ? raw : `${raw} = 0`;
  if (indepVar !== 'x' || depVar !== 'y') {
    let pAst = fAst;
    if (indepVar !== 'x') pAst = substituteSymbol(pAst, indepVar, { type: 'symbol', name: 'x' });
    if (depVar !== 'y') pAst = substituteSymbol(pAst, depVar, { type: 'symbol', name: 'y' });
    plotEq = `${astToText(pAst)} = 0`;
  }

  const graphEqs: SolverGraphPayload['equations'] = [{ expr: plotEq, type: 'implicit', color: '#0284C7' }];
  const points: PlotPoint2D[] = [];
  const highlights: CalculusKeyValue[] = [
    { label: `d${depVar}/d${indepVar}`, value: dydxText, latex: dydxLatex },
    { label: `∂F/∂${indepVar}`, value: astToText(fxAst), latex: astToLatex(fxAst) },
    { label: `∂F/∂${depVar}`, value: astToText(fyAst), latex: astToLatex(fyAst) },
  ];

  let numericValue: string | undefined;
  const fCompiled = compileFastEvaluator(fAst, angleMode);
  const dydxCompiled = compileFastEvaluator(dydxAst, angleMode);

  if (evalPoint?.x && evalPoint.x.trim()) {
    const x0 = evalScalarInput(evalPoint.x, angleMode).numeric;
    let y0: number | null = null;
    if (evalPoint.y && evalPoint.y.trim()) {
      y0 = evalScalarInput(evalPoint.y, angleMode).numeric;
    } else {
      const ySlice = (yy: number) => {
        try {
          return fCompiled({ [indepVar]: x0, [depVar]: yy });
        } catch {
          return NaN;
        }
      };
      const roots = findBracketedRoots(ySlice, -20, 20, 240);
      if (roots.length > 0) {
        y0 = roots[0];
      }
    }

    if (y0 !== null && Number.isFinite(y0)) {
      try {
        const slope = dydxCompiled({ [indepVar]: x0, [depVar]: y0 });
        if (Number.isFinite(slope)) {
          numericValue = fmtNum(slope, 9);
          const intercept = y0 - slope * x0;
          const tangentExpr = `${slope} * (x - (${x0})) + (${y0})`;
          const tangentDisp = `${depVar} = ${fmtNum(slope, 6)}${indepVar} ${intercept >= 0 ? '+' : '-'} ${fmtNum(Math.abs(intercept), 6)}`;
          highlights.push({ label: `Slope at (${fmtCoord(x0)}, ${fmtCoord(y0)})`, value: numericValue });
          highlights.push({ label: 'Tangent Line', value: tangentDisp });
          steps.push({
            title: `Evaluate slope & tangent at (${fmtCoord(x0)}, ${fmtCoord(y0)})`,
            rule: 'Implicit Tangent Line',
            latex: `\\left.\\frac{d${depVar}}{d${indepVar}}\\right|_{(${fmtCoord(x0)}, ${fmtCoord(y0)})} = ${numericValue} \\implies ${depVar} - ${fmtCoord(y0)} = ${numericValue}(${indepVar} - ${fmtCoord(x0)})`,
            explanation: `Substitute (${fmtCoord(x0)}, ${fmtCoord(y0)}) into d${depVar}/d${indepVar} to compute the tangent line slope.`,
          });
          graphEqs.push({ expr: tangentExpr, type: 'explicit', color: '#10B981' });
          points.push({ id: 'imp_tangent_pt', x: x0, y: y0, label: 'Tangent Pt', color: '#10B981', source: 'solver' });
        }
      } catch {
        // Ignore division-by-zero slope
      }
    }
  }

  return {
    operation: 'implicit_diff',
    methodBadge: 'Implicit Function Theorem',
    problemLatex: `\\frac{d${depVar}}{d${indepVar}} \\text{ for } ${astToLatex(parsed)}`,
    resultText: `d${depVar}/d${indepVar} = ${dydxText}`,
    resultLatex: dydxLatex,
    numericValue,
    steps,
    highlights,
    graphPayload: {
      id: `calc_impdiff_${raw}_${indepVar}_${depVar}`,
      title: `Implicit Curve: ${raw}`,
      equations: graphEqs,
      points,
      viewport: points.length ? computeViewportForPoints(points, 6) : { xMin: -6, xMax: 6, yMin: -6, yMax: 6 },
      replaceExisting: true,
    },
  };
}

/* ============================================================================
 * 7. ARC LENGTH SOLVER (L = ∫ sqrt(1 + [f'(v)]^2) dv)
 * ============================================================================ */

export function solveArcLengthStepByStep(
  exprInput: string,
  variable = 'x',
  lowerInput = '0',
  upperInput = '2',
  angleMode: AngleMode = 'rad',
): CalculusSolveResult {
  const rawAst = parseExpression(exprInput);
  const sAst = simplifyAst(rawAst);
  const fText = astToText(sAst);
  const fPlotText = toPlotText(sAst, variable);
  const low = evalScalarInput(lowerInput, angleMode);
  const up = evalScalarInput(upperInput, angleMode);
  const a = low.numeric;
  const b = up.numeric;

  const derivAst = differentiateAst(sAst, variable);
  const sqDeriv: MathNode = { type: 'binary', op: '^', left: derivAst, right: { type: 'number', value: '2' } };
  const insideAst = simplifyAst({ type: 'binary', op: '+', left: { type: 'number', value: '1' }, right: sqDeriv });
  const integrandAst = simplifyAst({ type: 'call', name: 'sqrt', args: [insideAst] });
  const integrandEval = makeEvalFn(integrandAst, variable, angleMode);
  const fEval = makeEvalFn(sAst, variable, angleMode);

  const lengthVal = Math.abs(adaptiveSimpsonIntegrate(integrandEval, a, b, 1e-11));
  const lengthStr = fmtNum(lengthVal, 11);
  const anti = integrateAst(integrandAst, variable);

  const steps: CalculusStep[] = [
    {
      title: `Differentiate f(${variable})`,
      rule: 'First Derivative',
      latex: `f'(${variable}) = ${astToLatex(derivAst)}`,
      explanation: `Compute f'(${variable}) to measure the slope element along the curve.`,
      subSteps: traceDerivativeSteps(sAst, variable, 0),
    },
    {
      title: 'Form the arc length integrand ds',
      rule: 'Arc Length Differential',
      latex: `ds = \\sqrt{1 + \\left[f'(${variable})\\right]^2}\\,d${variable} = ${astToLatex(integrandAst)}\\,d${variable}`,
      explanation: 'Substitute f\' into the Pythagorean differential √(1 + [f\']²).',
    },
  ];

  let exactText: string | undefined;
  let exactLatex: string | undefined;
  if (anti) {
    const subB = simplifyAst(substituteSymbol(anti, variable, up.ast));
    const subA = simplifyAst(substituteSymbol(anti, variable, low.ast));
    const diff = simplifyAst({ type: 'binary', op: '-', left: subB, right: subA });
    exactText = astToText(diff);
    exactLatex = astToLatex(diff);
    steps.push({
      title: 'Integrate ds exactly via antiderivative',
      rule: 'FTC Exact Arc Length',
      latex: `L = \\left[${astToLatex(anti)}\\right]_{${low.latex}}^{${up.latex}} = ${exactLatex} \\approx ${lengthStr}`,
      explanation: 'Evaluate the closed-form antiderivative between the interval endpoints.',
    });
  } else {
    steps.push({
      title: 'Integrate ds via Adaptive Simpson Quadrature',
      rule: 'Adaptive Simpson Quadrature',
      latex: `L = \\int_{${low.latex}}^{${up.latex}} ${astToLatex(integrandAst)}\\,d${variable} \\approx ${lengthStr}`,
      explanation: 'Numerically integrate √(1 + [f\']²) to 10⁻¹¹ tolerance.',
    });
  }

  const pts: PlotPoint2D[] = [];
  if (Number.isFinite(fEval(a))) pts.push({ id: 'arc_a', x: a, y: fEval(a), label: `A (${fmtCoord(a)})`, color: '#0284C7', source: 'solver' });
  if (Number.isFinite(fEval(b))) pts.push({ id: 'arc_b', x: b, y: fEval(b), label: `B (${fmtCoord(b)})`, color: '#D97706', source: 'solver' });

  const resultLatex = exactLatex && exactLatex !== lengthStr ? `${exactLatex} \\approx ${lengthStr}` : lengthStr;
  const resultText = exactText && exactText !== lengthStr ? `${exactText} ≈ ${lengthStr}` : lengthStr;
  const span = Math.max(2, Math.abs(b - a));

  return {
    operation: 'arc_length',
    methodBadge: anti ? 'Exact FTC Arc Length' : 'Adaptive Simpson Arc Length',
    problemLatex: `L = \\int_{${low.latex}}^{${up.latex}} \\sqrt{1 + \\left(\\frac{d}{d${variable}}\\left[${astToLatex(rawAst)}\\right]\\right)^2}\\,d${variable}`,
    resultText,
    resultLatex,
    numericValue: lengthStr,
    steps,
    highlights: [
      { label: 'Arc Length L', value: lengthStr, latex: resultLatex },
      { label: `f'(${variable})`, value: astToText(derivAst), latex: astToLatex(derivAst) },
      { label: 'Interval', value: `[${fmtCoord(a)}, ${fmtCoord(b)}]` },
    ],
    graphPayload: {
      id: `calc_arc_${fText}_${variable}_${a}_${b}`,
      title: `Arc Length on [${fmtCoord(a)}, ${fmtCoord(b)}]`,
      equations: [{ expr: fPlotText, type: 'explicit', color: '#0284C7' }],
      points: pts,
      viewport: buildFunctionViewport(fEval, Math.min(a, b) - span * 0.3, Math.max(a, b) + span * 0.3, pts),
      replaceExisting: true,
    },
  };
}

/* ============================================================================
 * 8. RIEMANN SUMS & NUMERICAL QUADRATURE SOLVER
 * ============================================================================ */

export function solveRiemannSumStepByStep(
  exprInput: string,
  variable = 'x',
  lowerInput = '0',
  upperInput = '2',
  partitions = 6,
  rule: 'left' | 'right' | 'midpoint' | 'trapezoid' | 'simpson' = 'midpoint',
  angleMode: AngleMode = 'rad',
): CalculusSolveResult {
  const rawAst = parseExpression(exprInput);
  const sAst = simplifyAst(rawAst);
  const fText = astToText(sAst);
  const fPlotText = toPlotText(sAst, variable);
  const fEval = makeEvalFn(sAst, variable, angleMode);
  const low = evalScalarInput(lowerInput, angleMode);
  const up = evalScalarInput(upperInput, angleMode);
  const a = low.numeric;
  const b = up.numeric;

  let n = Math.max(1, Math.min(200, Math.floor(partitions)));
  if (rule === 'simpson' && n % 2 === 1) n += 1;
  const dx = (b - a) / n;

  const samplePts: Array<{ x: number; y: number; weight: number }> = [];
  let sumVal = 0;

  if (rule === 'left' || rule === 'right' || rule === 'midpoint') {
    for (let i = 0; i < n; i++) {
      const xi =
        rule === 'left'
          ? a + i * dx
          : rule === 'right'
            ? a + (i + 1) * dx
            : a + (i + 0.5) * dx;
      const yi = fEval(xi);
      if (!Number.isFinite(yi)) {
        throw new Error(`Function undefined at sample point ${variable} = ${fmtCoord(xi)}.`);
      }
      samplePts.push({ x: xi, y: yi, weight: 1 });
      sumVal += yi * dx;
    }
  } else if (rule === 'trapezoid') {
    for (let i = 0; i <= n; i++) {
      const xi = a + i * dx;
      const yi = fEval(xi);
      if (!Number.isFinite(yi)) {
        throw new Error(`Function undefined at sample point ${variable} = ${fmtCoord(xi)}.`);
      }
      const w = i === 0 || i === n ? 0.5 : 1;
      samplePts.push({ x: xi, y: yi, weight: w });
      sumVal += w * yi * dx;
    }
  } else {
    for (let i = 0; i <= n; i++) {
      const xi = a + i * dx;
      const yi = fEval(xi);
      if (!Number.isFinite(yi)) {
        throw new Error(`Function undefined at sample point ${variable} = ${fmtCoord(xi)}.`);
      }
      const w = i === 0 || i === n ? 1 : i % 2 === 1 ? 4 : 2;
      samplePts.push({ x: xi, y: yi, weight: w });
      sumVal += w * yi;
    }
    sumVal *= dx / 3;
  }

  const exactRef = adaptiveSimpsonIntegrate(fEval, a, b, 1e-11);
  const absErr = Number.isFinite(exactRef) ? Math.abs(sumVal - exactRef) : NaN;
  const approxStr = fmtNum(sumVal, 10);
  const exactStr = fmtNum(exactRef, 10);

  const ruleTitle =
    rule === 'left'
      ? 'Left Riemann Sum'
      : rule === 'right'
        ? 'Right Riemann Sum'
        : rule === 'midpoint'
          ? 'Midpoint Riemann Sum'
          : rule === 'trapezoid'
            ? 'Trapezoidal Rule'
            : "Simpson's 1/3 Rule";

  const previewTerms = samplePts
    .slice(0, 6)
    .map((p) => (p.weight === 1 ? `${fmtCoord(p.y)}` : `${p.weight}\\cdot ${fmtCoord(p.y)}`))
    .join(' + ');
  const ellipsis = samplePts.length > 6 ? ' + \\cdots' : '';

  const steps: CalculusStep[] = [
    {
      title: `Partition [${low.label}, ${up.label}] into n = ${n} subintervals`,
      rule: 'Step Size Δ' + variable,
      latex: `\\Delta ${variable} = \\frac{${up.latex} - ${low.latex}}{${n}} = ${fmtNum(dx, 8)}`,
      explanation: `Divide the interval width by n = ${n} equal subintervals.`,
    },
    {
      title: `Evaluate ${ruleTitle} weighted samples`,
      rule: ruleTitle,
      latex:
        rule === 'simpson'
          ? `S_{${n}} = \\frac{${fmtNum(dx, 6)}}{3}\\left(${previewTerms}${ellipsis}\\right) = ${approxStr}`
          : `R_{${n}} = ${fmtNum(dx, 6)}\\left(${previewTerms}${ellipsis}\\right) = ${approxStr}`,
      explanation: `Evaluate f(${variable}) at each ${rule} sample node and sum weighted areas.`,
    },
    {
      title: 'Compare against exact Adaptive Simpson reference',
      rule: 'Error Analysis',
      latex: `\\left|R_{${n}} - \\int_{${low.latex}}^{${up.latex}} f(${variable})\\,d${variable}\\right| = \\left|${approxStr} - ${exactStr}\\right| = ${fmtNum(absErr, 6)}`,
      explanation: `Measure the discretization error against the high-accuracy integral value ${exactStr}.`,
    },
  ];

  const plotPoints: PlotPoint2D[] = samplePts.slice(0, 25).map((p, idx) => ({
    id: `riem_pt_${idx}`,
    x: p.x,
    y: p.y,
    label: `y${idx}`,
    color: '#10B981',
    source: 'solver',
  }));
  const span = Math.max(2, Math.abs(b - a));

  return {
    operation: 'riemann_sum',
    methodBadge: `${ruleTitle} (n = ${n})`,
    problemLatex: `\\sum_{i=1}^{${n}} f(${variable}_i^*)\\,\\Delta ${variable} \\;\\text{ for }\\int_{${low.latex}}^{${up.latex}} ${astToLatex(rawAst)}\\,d${variable}`,
    resultText: approxStr,
    resultLatex: `${approxStr} \\quad (\\text{Exact } \\approx ${exactStr})`,
    numericValue: approxStr,
    steps,
    highlights: [
      { label: ruleTitle, value: approxStr },
      { label: `Step Size Δ${variable}`, value: fmtNum(dx, 8) },
      { label: 'Exact Integral', value: exactStr },
      { label: 'Absolute Error', value: fmtNum(absErr, 6) },
    ],
    graphPayload: {
      id: `calc_riem_${fText}_${variable}_${a}_${b}_${n}_${rule}`,
      title: `${ruleTitle} (n=${n}) on [${fmtCoord(a)}, ${fmtCoord(b)}]`,
      equations: [{ expr: fPlotText, type: 'explicit', color: '#0284C7' }],
      shadedRegions: [
        {
          id: 'riem_shaded',
          expr: fPlotText,
          xMin: Math.min(a, b),
          xMax: Math.max(a, b),
          label: `${ruleTitle} ≈ ${fmtNum(sumVal, 5)}`,
        },
      ],
      points: plotPoints,
      viewport: buildFunctionViewport(fEval, Math.min(a, b) - span * 0.25, Math.max(a, b) + span * 0.25, plotPoints),
      replaceExisting: true,
    },
  };
}

/* ============================================================================
 * 9. INFINITE SERIES CONVERGENCE & SUM SOLVER
 * ============================================================================ */

export function solveSeriesStepByStep(
  exprInput: string,
  variable = 'n',
  startIndex = 1,
  angleMode: AngleMode = 'rad',
): CalculusSolveResult {
  const rawAst = parseExpression(exprInput);
  const sAst = simplifyAst(rawAst);
  const fText = astToText(sAst);
  const fPlotText = toPlotText(sAst, variable);
  const aEval = makeEvalFn(sAst, variable, angleMode);
  const n0 = Math.max(0, Math.floor(startIndex));

  const terms: Array<{ k: number; val: number }> = [];
  for (let k = n0; k < n0 + 12; k++) {
    const v = aEval(k);
    if (Number.isFinite(v)) terms.push({ k, val: v });
  }

  const partialSum = (limitN: number): number => {
    let s = 0;
    for (let k = n0; k <= n0 + limitN; k++) {
      const v = aEval(k);
      if (!Number.isFinite(v)) return NaN;
      s += v;
    }
    return s;
  };

  const s10 = partialSum(10);
  const s50 = partialSum(50);
  const s200 = partialSum(200);
  const s1000 = partialSum(1000);

  // Geometric series check: constant ratio r
  let geometricRatio: number | null = null;
  if (terms.length >= 5 && Math.abs(terms[0].val) > 1e-14) {
    const r0 = terms[1].val / terms[0].val;
    const isConstRatio = terms.slice(1, 5).every((t, idx) => {
      const prev = terms[idx].val;
      return Math.abs(prev) > 1e-14 && Math.abs(t.val / prev - r0) < 1e-8;
    });
    if (isConstRatio && Number.isFinite(r0)) {
      geometricRatio = r0;
    }
  }

  // n-th term limit
  const nthLim = computeLimit(sAst, variable, Infinity);
  const nthNum = Number(nthLim.value);

  // Ratio test at large n
  const ratioAt200 = Math.abs(aEval(201) / (aEval(200) || 1e-300));
  const ratioAt1000 = Math.abs(aEval(1001) / (aEval(1000) || 1e-300));
  const ratioL = Number.isFinite(ratioAt1000) ? ratioAt1000 : ratioAt200;

  // Root test estimate
  const rootAt400 = Math.pow(Math.abs(aEval(400)), 1 / 400);

  // Alternating check
  const isAlternating =
    terms.length >= 6 &&
    terms.slice(0, 5).every((t, i) => t.val * terms[i + 1].val < 0) &&
    terms.slice(0, 5).every((t, i) => Math.abs(terms[i + 1].val) <= Math.abs(t.val) + 1e-12);

  let status: 'Converges' | 'Converges Absolutely' | 'Converges Conditionally' | 'Diverges' | 'Inconclusive' = 'Inconclusive';
  let methodBadge = 'Series Convergence Analysis';
  let sumStr: string | undefined;
  let resultLatex = '';

  const steps: CalculusStep[] = [
    {
      title: `Inspect first terms starting at ${variable} = ${n0}`,
      rule: 'Sequence Terms',
      latex: terms
        .slice(0, 5)
        .map((t) => `a_{${t.k}} = ${fmtNum(t.val, 6)}`)
        .join(', \\; '),
      explanation: `Evaluate initial terms to inspect magnitude decay and sign alternation.`,
    },
  ];

  if (geometricRatio !== null) {
    const a0 = terms[0].val;
    if (Math.abs(geometricRatio) < 1) {
      const exactGeo = a0 / (1 - geometricRatio);
      status = 'Converges';
      methodBadge = `Geometric Series (r = ${fmtNum(geometricRatio, 6)})`;
      sumStr = fmtNum(exactGeo, 10);
      resultLatex = `\\text{Converges to } ${sumStr}`;
      steps.push({
        title: `Identify geometric series with constant ratio r = ${fmtNum(geometricRatio, 6)}`,
        rule: 'Geometric Series Theorem',
        latex: `|r| = ${fmtNum(Math.abs(geometricRatio), 6)} < 1 \\implies S = \\frac{a_{${n0}}}{1 - r} = \\frac{${fmtNum(a0, 7)}}{1 - (${fmtNum(geometricRatio, 7)})} = ${sumStr}`,
        explanation: 'Because |r| < 1, the geometric series converges to the exact closed-form sum a₀/(1 - r).',
      });
    } else {
      status = 'Diverges';
      methodBadge = `Geometric Series (|r| = ${fmtNum(Math.abs(geometricRatio), 6)} ≥ 1)`;
      resultLatex = '\\text{Diverges}';
      steps.push({
        title: `Geometric ratio |r| = ${fmtNum(Math.abs(geometricRatio), 6)} ≥ 1`,
        rule: 'Geometric Divergence',
        latex: `|r| \\ge 1 \\implies \\sum_{${variable}=${n0}}^{\\infty} a_{${variable}} \\text{ diverges}`,
        explanation: 'A geometric series diverges whenever |r| ≥ 1.',
      });
    }
  } else if ((Number.isFinite(nthNum) && Math.abs(nthNum) > 1e-5) || nthLim.value === '∞' || nthLim.value === '-∞') {
    status = 'Diverges';
    methodBadge = 'n-th Term Divergence Test';
    resultLatex = '\\text{Diverges}';
    steps.push({
      title: `Apply n-th Term Test for Divergence`,
      rule: 'n-th Term Test',
      latex: `\\lim_{${variable}\\to\\infty} a_{${variable}} = ${nthLim.latex} \\ne 0 \\implies \\text{Diverges}`,
      explanation: 'If lim a_n ≠ 0 as n → ∞, the infinite series necessarily diverges.',
    });
  } else if (Number.isFinite(ratioL) && ratioL < 0.999) {
    status = 'Converges Absolutely';
    methodBadge = `Ratio Test (L ≈ ${fmtNum(ratioL, 5)})`;
    sumStr = fmtNum(s1000, 9);
    resultLatex = `\\text{Converges Absolutely } (S \\approx ${sumStr})`;
    steps.push({
      title: 'Apply Ratio Test',
      rule: 'Ratio Test (L < 1)',
      latex: `L = \\lim_{${variable}\\to\\infty} \\left|\\frac{a_{${variable}+1}}{a_{${variable}}}\\right| \\approx ${fmtNum(ratioL, 6)} < 1`,
      explanation: 'Since the limiting ratio L < 1, the series converges absolutely.',
    });
  } else if (Number.isFinite(ratioL) && ratioL > 1.001) {
    status = 'Diverges';
    methodBadge = `Ratio Test (L ≈ ${fmtNum(ratioL, 5)} > 1)`;
    resultLatex = '\\text{Diverges}';
    steps.push({
      title: 'Apply Ratio Test',
      rule: 'Ratio Test (L > 1)',
      latex: `L = \\lim_{${variable}\\to\\infty} \\left|\\frac{a_{${variable}+1}}{a_{${variable}}}\\right| \\approx ${fmtNum(ratioL, 6)} > 1`,
      explanation: 'Since L > 1, terms grow exponentially and the series diverges.',
    });
  } else {
    // Compare power decay p from log(|a_1000|/|a_200|) / log(200/1000)
    const a200 = Math.abs(aEval(200));
    const a1000 = Math.abs(aEval(1000));
    const estP = a200 > 0 && a1000 > 0 ? Math.log(a200 / a1000) / Math.log(5) : NaN;
    if (isAlternating && Math.abs(a1000) < 1e-2) {
      status = Number.isFinite(estP) && estP > 1.05 ? 'Converges Absolutely' : 'Converges Conditionally';
      methodBadge = 'Alternating Series (Leibniz) Test';
      sumStr = fmtNum(s1000, 7);
      resultLatex = `\\text{${status}} (S_{1000} \\approx ${sumStr})`;
      steps.push({
        title: 'Apply Alternating Series (Leibniz) Test',
        rule: 'Alternating Series Test',
        latex: `(-1)^k b_k \\text{ with } |a_{${variable}+1}| \\le |a_{${variable}}| \\text{ and } \\lim_{${variable}\\to\\infty} |a_{${variable}}| = 0`,
        explanation: 'Terms alternate in sign and decrease monotonically in magnitude toward 0, so the series converges.',
      });
    } else if (Number.isFinite(estP)) {
      if (estP > 1.05) {
        status = 'Converges';
        methodBadge = `p-Series / Asymptotic Test (p ≈ ${fmtNum(estP, 4)})`;
        sumStr = fmtNum(s1000, 7);
        resultLatex = `\\text{Converges } (p \\approx ${fmtNum(estP, 3)},\\; S_{1000} \\approx ${sumStr})`;
        steps.push({
          title: `Asymptotic p-series power comparison (p ≈ ${fmtNum(estP, 4)} > 1)`,
          rule: 'Limit Comparison / p-Series Test',
          latex: `|a_{${variable}}| \\sim \\frac{C}{${variable}^{${fmtNum(estP, 3)}}}, \\quad p > 1 \\implies \\text{Converges}`,
          explanation: `Terms decay like n^(-${fmtNum(estP, 3)}) with p > 1, ensuring convergence.`,
        });
      } else {
        status = 'Diverges';
        methodBadge = `p-Series / Divergence Test (p ≈ ${fmtNum(estP, 4)} ≤ 1)`;
        resultLatex = `\\text{Diverges } (p \\approx ${fmtNum(estP, 3)} \\le 1)`;
        steps.push({
          title: `Asymptotic p-series power comparison (p ≈ ${fmtNum(estP, 4)} ≤ 1)`,
          rule: 'p-Series Divergence',
          latex: `|a_{${variable}}| \\sim \\frac{C}{${variable}^{${fmtNum(estP, 3)}}}, \\quad p \\le 1 \\implies \\text{Diverges}`,
          explanation: `Terms decay no faster than 1/n (p ≤ 1), so the partial sums diverge (like the harmonic series).`,
        });
      }
    }
  }

  steps.push({
    title: 'Partial sum progression check',
    rule: 'Partial Sums S_N',
    latex: `S_{10} = ${fmtNum(s10, 7)}, \\quad S_{50} = ${fmtNum(s50, 7)}, \\quad S_{200} = ${fmtNum(s200, 7)}, \\quad S_{1000} = ${fmtNum(s1000, 7)}`,
    explanation: 'Compare partial sums across increasing N to observe stabilization or unbounded growth.',
  });

  const termPts: PlotPoint2D[] = terms.slice(0, 10).map((t) => ({
    id: `ser_pt_${t.k}`,
    x: t.k,
    y: t.val,
    label: `a${t.k}`,
    color: '#10B981',
    source: 'solver',
  }));

  const resultText = sumStr ? `${status} (${sumStr})` : status;

  return {
    operation: 'series',
    methodBadge,
    problemLatex: `\\sum_{${variable}=${n0}}^{\\infty} ${astToLatex(rawAst)}`,
    resultText,
    resultLatex,
    numericValue: sumStr,
    steps,
    highlights: [
      { label: 'Convergence Status', value: status },
      { label: sumStr ? 'Estimated / Exact Sum' : 'Partial Sum S₁₀₀₀', value: sumStr ?? fmtNum(s1000, 7) },
      { label: 'Ratio Test L', value: Number.isFinite(ratioL) ? fmtNum(ratioL, 6) : 'N/A' },
      { label: 'Root Test |aₙ|^(1/n)', value: Number.isFinite(rootAt400) ? fmtNum(rootAt400, 6) : 'N/A' },
    ],
    graphPayload: {
      id: `calc_ser_${fText}_${variable}_${n0}`,
      title: `Series Terms a_${variable} from ${variable}=${n0}`,
      equations: [{ expr: fPlotText, type: 'explicit', color: '#0284C7' }],
      points: termPts,
      viewport: termPts.length > 0 ? computeViewportForPoints(termPts, 2) : { xMin: 0, xMax: 12, yMin: -2, yMax: 2 },
      replaceExisting: true,
    },
  };
}

/* ============================================================================
 * 10. CALCULUS SHORTHAND COMMAND PARSER
 * ============================================================================ */

export interface ParsedCalculusCommand {
  mode: CalculusOperation;
  expression: string;
  variable: string;
  approach?: string;
  direction?: 'both' | 'left' | 'right';
  lower?: string;
  upper?: string;
  order?: number;
  center?: string;
}

function splitTopLevelCommas(inner: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = inner.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

export function parseCalculusShorthand(raw: string): ParsedCalculusCommand | null {
  const trimmed = raw.trim();

  // d/dn(expr) or d/dx(expr)
  const leibnizMatch = trimmed.match(/^d\s*\/\s*d([a-zA-Z])\s*\((.+)\)$/i);
  if (leibnizMatch) {
    return {
      mode: 'derivative',
      variable: leibnizMatch[1],
      expression: leibnizMatch[2].trim(),
      order: 1,
    };
  }

  // lim(n->2, expr) or limit(x->0+, expr)
  const fnMatch = trimmed.match(/^([a-zA-Z_]+)\s*\((.+)\)$/);
  if (!fnMatch) return null;
  const cmd = fnMatch[1].toLowerCase();
  const args = splitTopLevelCommas(fnMatch[2]);

  if (cmd === 'lim' || cmd === 'limit') {
    if (args.length >= 2) {
      const targetMatch = args[0].match(/^([a-zA-Z])\s*(?:->|→)\s*(.+)$/);
      if (targetMatch) {
        let app = targetMatch[2].trim();
        let direction: 'both' | 'left' | 'right' = 'both';
        if (app.endsWith('+') && app.length > 1 && app.toLowerCase() !== '+inf') {
          direction = 'right';
          app = app.slice(0, -1).trim();
        } else if (app.endsWith('-') && app.length > 1 && app.toLowerCase() !== '-inf') {
          direction = 'left';
          app = app.slice(0, -1).trim();
        }
        return {
          mode: 'limit',
          variable: targetMatch[1],
          approach: app,
          direction,
          expression: args.slice(1).join(', '),
        };
      }
      if (args.length >= 3) {
        return {
          mode: 'limit',
          expression: args[0],
          variable: args[1],
          approach: args[2],
        };
      }
    }
  }

  if (cmd === 'int' || cmd === 'integrate') {
    if (args.length >= 4) {
      return {
        mode: 'definite_integral',
        expression: args[0],
        variable: args[1],
        lower: args[2],
        upper: args[3],
      };
    }
    if (args.length === 3) {
      return {
        mode: 'definite_integral',
        expression: args[0],
        variable: 'x',
        lower: args[1],
        upper: args[2],
      };
    }
    if (args.length === 2) {
      return {
        mode: 'integral',
        expression: args[0],
        variable: /^[a-zA-Z]$/.test(args[1]) ? args[1] : 'x',
      };
    }
    if (args.length === 1) {
      return { mode: 'integral', expression: args[0], variable: 'x' };
    }
  }

  if (cmd === 'diff' || cmd === 'deriv' || cmd === 'derivative') {
    if (args.length >= 1) {
      const variable = args[1] && /^[a-zA-Z]$/.test(args[1]) ? args[1] : 'x';
      const order = args[2] && /^\d+$/.test(args[2]) ? Number(args[2]) : 1;
      return { mode: 'derivative', expression: args[0], variable, order };
    }
  }

  if (cmd === 'taylor') {
    if (args.length >= 1) {
      const variable = args[1] && /^[a-zA-Z]$/.test(args[1]) ? args[1] : 'x';
      const center = args[2] ?? '0';
      const order = args[3] && /^\d+$/.test(args[3]) ? Number(args[3]) : 5;
      return { mode: 'taylor', expression: args[0], variable, center, order };
    }
  }

  if (cmd === 'series' || cmd === 'sum') {
    if (args.length >= 1) {
      const variable = args[1] && /^[a-zA-Z]$/.test(args[1]) ? args[1] : 'n';
      const lower = args[2] ?? '1';
      return { mode: 'series', expression: args[0], variable, lower };
    }
  }

  if (cmd === 'arclength') {
    if (args.length >= 4) {
      return { mode: 'arc_length', expression: args[0], variable: args[1], lower: args[2], upper: args[3] };
    }
    if (args.length === 3) {
      return { mode: 'arc_length', expression: args[0], variable: 'x', lower: args[1], upper: args[2] };
    }
  }

  if (cmd === 'implicit') {
    return { mode: 'implicit_diff', expression: args[0], variable: args[1] ?? 'x' };
  }

  return null;
}

