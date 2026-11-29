import test from 'node:test';
import assert from 'node:assert/strict';
import { BigDec } from '../engines/bigdec/BigDec';
import { evaluateDualEngine } from '../engines/orchestrator';
import { astToLatex, astToText, parseExpression } from '../engines/parser/Parser';
import { differentiateAst, integrateAst, taylorSeriesAst, computeLimit } from '../engines/symbolic/Calculus';
import { factorAst, simplifyAst } from '../engines/symbolic/Simplify';
import { analyzeMatrix } from '../engines/symbolic/LinearAlgebra';
import { generateSampleHandwriting, groupAndRecognizeStrokes } from '../handwriting/SymbolRecognizer';
import { parseSpatialLayout } from '../handwriting/SpatialParser';
import { analyzeConic, extractConicCoefficients, solveParabolaFromThreePoints } from './ConicsSolver';
import {
  computeDescriptiveStats,
  computeRegression,
  convertUnit,
  findPolynomialRoots,
  solveLinearSystem,
  solveTriangle,
} from './EquationsAndStats';
import {
  convertScientificNotation,
  solveFractionSimplification,
  solveRadicalSimplification,
} from './FractionAndRadicalSolver';
import {
  parseCalculusShorthand,
  solveArcLengthStepByStep,
  solveCurveAnalysisStepByStep,
  solveDerivativeStepByStep,
  solveImplicitDiffStepByStep,
  solveIntegralStepByStep,
  solveLimitStepByStep,
  solveRiemannSumStepByStep,
  solveSeriesStepByStep,
  solveTaylorSeriesStepByStep,
} from './CalculusSolver';
import {
  parseVariableAssignment,
  resolveTrackedVariables,
  substituteTrackedVariables,
} from '../engines/variables/VariableStore';
import { solveBatchScript } from './BatchSolver';

test('Symbolic CAS differentiates, integrates, factors, and computes limits', () => {
  const poly = parseExpression('x^3 - 6*x^2 + 11*x - 6');
  const deriv = differentiateAst(poly, 'x');
  assert.ok(astToText(deriv).includes('3*x^2'));

  const anti = integrateAst(parseExpression('3*x^2 + cos(x)'), 'x');
  assert.ok(anti !== null);
  assert.ok(astToText(anti!).includes('sin(x)'));

  const factored = factorAst(poly, 'x');
  assert.ok(astToText(factored).includes('x - 1'));
  assert.ok(astToText(factored).includes('x - 2'));
  assert.ok(astToText(factored).includes('x - 3'));

  const lim = computeLimit(parseExpression('sin(x)/x'), 'x', 0);
  assert.equal(lim.value, '1');

  const tay = taylorSeriesAst(parseExpression('exp(x)'), 'x', 0, 3);
  assert.ok(astToText(tay).includes('1/6'));

  const dNth = differentiateAst(parseExpression('¹⁰⁰√(x)'), 'x');
  assert.ok(astToText(dNth).includes('root(x, 100)'), `Expected root(x, 100) in derivative, got ${astToText(dNth)}`);
  assert.ok(astToText(dNth).includes('99'), `Expected exponent 99 in derivative, got ${astToText(dNth)}`);

  const iNth = integrateAst(parseExpression('¹⁰⁰√(x)'), 'x');
  assert.ok(iNth !== null);
  assert.ok(astToText(iNth!).includes('100/101'), `Expected 100/101 in antiderivative, got ${astToText(iNth!)}`);
});

test('Brute-Force Solver solves transcendental cos(x) = x and cubic polynomial', () => {
  const res = evaluateDualEngine('bf1', {
    input: 'cos(x) = x',
    precisionDigits: 50,
    angleMode: 'rad',
    solveBounds: { min: 0, max: 2 },
  });
  assert.ok(res.bruteForce);
  assert.equal(res.bruteForce.roots.length, 1);
  assert.ok(res.bruteForce.roots[0].x.startsWith('0.73908513321516064165531208767'));
});

test('Conics Solver analyzes Parabola y = 2*x^2 - 8*x + 6 accurately', () => {
  const coeffs = extractConicCoefficients('y = 2*x^2 - 8*x + 6');
  const analysis = analyzeConic(coeffs);
  assert.equal(analysis.conicType, 'parabola');
  assert.equal(analysis.orientation, 'vertical');
  assert.deepEqual(analysis.vertex, { x: 2, y: -2 });
  assert.equal(analysis.foci[0].x, 2);
  assert.ok(Math.abs(analysis.foci[0].y - -1.875) < 1e-9);
  assert.equal(analysis.directrix, 'y = -2.125');
  assert.equal(analysis.xIntercepts.length, 2);
  assert.equal(analysis.xIntercepts[0].x, 1);
  assert.equal(analysis.xIntercepts[1].x, 3);
});

test('Linear Algebra, Systems, Polynomial, Triangle, Units, and Stats solvers work accurately', () => {
  const mat = analyzeMatrix([
    [1, 2],
    [3, 4],
  ]);
  assert.equal(mat.determinant, '-2');
  assert.equal(mat.trace, '5');

  const lin = solveLinearSystem(
    [
      [2, 1],
      [1, -1],
    ],
    [5, 1],
  );
  assert.equal(lin.status, 'unique');
  assert.deepEqual(lin.values, ['2', '1']);

  const roots = findPolynomialRoots([1, 0, 1]);
  assert.equal(roots.length, 2);
  assert.equal(roots[0].im, 1);

  const tri = solveTriangle({ a: 3, b: 4, c: 5 });
  assert.equal(tri.length, 1);
  assert.ok(Math.abs(tri[0].area - 6) < 1e-9);
  assert.ok(Math.abs(tri[0].C - 90) < 1e-6);

  assert.ok(Math.abs(convertUnit('temperature', 'C', 'F', 100) - 212) < 1e-9);

  const stats = computeDescriptiveStats([2, 4, 6, 8, 10]);
  assert.equal(stats.mean, 6);
  assert.equal(stats.median, 6);

  const reg = computeRegression(
    [
      { x: 1, y: 3 },
      { x: 2, y: 5 },
      { x: 3, y: 7 },
    ],
    'linear',
  );
  assert.ok(Math.abs(reg.rSquared - 1) < 1e-9);
});

test('Handwriting sample strokes recognize all 5 presets accurately', () => {
  const quadStrokes = generateSampleHandwriting('quadratic');
  const quadGlyphs = groupAndRecognizeStrokes(quadStrokes);
  const quadParsed = parseSpatialLayout(quadGlyphs);
  assert.ok(quadParsed.expression.includes('x^(2)'), `Expected x^(2), got ${quadParsed.expression}`);
  assert.ok(quadParsed.expression.includes('+'), `Expected +, got ${quadParsed.expression}`);
  assert.ok(quadParsed.ast !== null);

  const piStrokes = generateSampleHandwriting('pi_circle');
  const piParsed = parseSpatialLayout(groupAndRecognizeStrokes(piStrokes));
  assert.ok(piParsed.expression.includes('pi'));
  assert.ok(piParsed.expression.includes('+'));
  assert.ok(piParsed.ast !== null);

  const sqrtStrokes = generateSampleHandwriting('sqrt_two');
  const sqrtParsed = parseSpatialLayout(groupAndRecognizeStrokes(sqrtStrokes));
  assert.ok(sqrtParsed.ast !== null);

  const boltzStrokes = generateSampleHandwriting('boltzmann');
  const boltzParsed = parseSpatialLayout(groupAndRecognizeStrokes(boltzStrokes));
  assert.ok(boltzParsed.expression.includes('k_B'));
  assert.ok(boltzParsed.expression.includes('N_A'));

  const fracStrokes = generateSampleHandwriting('fraction');
  const fracGlyphs = groupAndRecognizeStrokes(fracStrokes);
  const fracParsed = parseSpatialLayout(fracGlyphs);
  assert.ok(fracParsed.latex.includes('\\frac'));
  assert.ok(fracParsed.ast !== null);

  const nthStrokes = generateSampleHandwriting('nth_root_100');
  const nthGlyphs = groupAndRecognizeStrokes(nthStrokes);
  const nthParsed = parseSpatialLayout(nthGlyphs);
  assert.equal(nthParsed.latex, '\\sqrt[100]{x}');
  assert.equal(nthParsed.expression, 'root(x, 100)');
  assert.ok(nthParsed.ast !== null);
});

test('Auto Radical Simplifier handles integers, fractions, products, and conjugate rationalization', () => {
  assert.equal(astToText(simplifyAst(parseExpression('sqrt(72)'))), '6*sqrt(2)');
  assert.equal(astToText(simplifyAst(parseExpression('sqrt(48) + sqrt(27)'))), '7*sqrt(3)');
  assert.equal(astToText(simplifyAst(parseExpression('sqrt(2) * sqrt(8)'))), '4');
  assert.equal(astToText(simplifyAst(parseExpression('cbrt(54)'))), '3*cbrt(2)');
  assert.equal(astToLatex(simplifyAst(parseExpression('sqrt(1/2)'))), '\\frac{\\sqrt{2}}{2}');
  assert.equal(astToLatex(simplifyAst(parseExpression('1/(1 + sqrt(2))'))), '\\sqrt{2} - 1');

  const rad = solveRadicalSimplification('sqrt(72)');
  assert.equal(rad.simplifiedText, '6*sqrt(2)');
  assert.ok(rad.steps.length >= 2);
  assert.ok(rad.numericValue?.startsWith('8.48528137'));
});

test('Fraction Simplifier reduces fractions, mixed numbers, terminating/repeating decimals, and expressions', () => {
  const f1 = solveFractionSimplification('84/126');
  assert.equal(f1.simplifiedText, '2/3');
  assert.equal(f1.gcdUsed, '42');
  assert.equal(f1.repeatingDecimalText, '0.(6)');

  const f2 = solveFractionSimplification('2 3/4');
  assert.equal(f2.simplifiedText, '11/4');
  assert.equal(f2.decimalText, '2.75');

  const f3 = solveFractionSimplification('0.375');
  assert.equal(f3.simplifiedText, '3/8');
  assert.equal(f3.percentageText, '37.5%');

  const f4 = solveFractionSimplification('0.(3)');
  assert.equal(f4.simplifiedText, '1/3');

  const f5 = solveFractionSimplification('(3/4 + 5/6) / (7/8)');
  assert.equal(f5.simplifiedText, '38/21');
  assert.equal(f5.mixedNumberText, '1 17/21');
});

test('Scientific Notation formats standard, scientific, and engineering notation accurately', () => {
  const n = BigDec.parse('0.0000452').formatNotations(15);
  assert.equal(n.scientificFormatted, '4.52 × 10^-5');
  assert.equal(n.scientificE, '4.52e-5');
  assert.equal(n.engineeringFormatted, '45.2 × 10^-6');

  const sci = convertScientificNotation('2^100', 15);
  assert.equal(sci.exponent, 30);
  assert.ok(sci.scientificText.startsWith('1.2676506'));
  assert.equal(sci.orderOfMagnitude, 30);
});

test('3-Points Parabola Solver solves vertical, fractional, horizontal, and collinear cases', () => {
  const v = solveParabolaFromThreePoints([
    { x: '1', y: '6' },
    { x: '2', y: '3' },
    { x: '3', y: '4' },
  ]);
  assert.equal(v.orientation, 'vertical');
  assert.equal(v.isCollinear, false);
  assert.equal(v.coefficients.aExact, '2');
  assert.equal(v.coefficients.bExact, '-9');
  assert.equal(v.coefficients.cExact, '13');
  assert.deepEqual(v.analysis?.vertex, { x: 2.25, y: 2.875 });

  const fracV = solveParabolaFromThreePoints([
    { x: '0', y: '1' },
    { x: '2', y: '2' },
    { x: '4', y: '5' },
  ]);
  assert.equal(fracV.coefficients.aExact, '1/4');
  assert.equal(fracV.coefficients.bExact, '0');
  assert.equal(fracV.coefficients.cExact, '1');

  const horiz = solveParabolaFromThreePoints([
    { x: '3', y: '-1' },
    { x: '0', y: '2' },
    { x: '3', y: '5' },
  ]);
  assert.equal(horiz.orientation, 'horizontal');
  assert.equal(horiz.coefficients.aExact, '1/3');

  const line = solveParabolaFromThreePoints([
    { x: '0', y: '1' },
    { x: '1', y: '3' },
    { x: '2', y: '5' },
  ]);
  assert.equal(line.isCollinear, true);
});

test('Plotter2D helpers compute bounding viewport and format coordinates cleanly', async () => {
  const { computeViewportForPoints, formatCoordValue } = await import('../graphing/Plotter2D');
  assert.equal(formatCoordValue(2.25), '2.25');
  assert.equal(formatCoordValue(-1e-12), '0');
  assert.equal(formatCoordValue(3), '3');

  const vp = computeViewportForPoints([
    { x: 1, y: 6 },
    { x: 2, y: 3 },
    { x: 3, y: 4 },
  ]);
  assert.ok(vp.xMin < 1 && vp.xMax > 3);
  assert.ok(vp.yMin < 3 && vp.yMax > 6);
});

test('CalculusSolver solves derivatives step-by-step with Product, Quotient, Chain rules & tangent line', () => {
  const prod = solveDerivativeStepByStep('x^2 * sin(x)', 'x', 1, '1', 'rad');
  assert.equal(prod.operation, 'derivative');
  assert.ok(prod.resultText.includes('2*x*sin(x)') || prod.resultText.includes('sin(x)'));
  assert.ok(prod.steps.some((s) => JSON.stringify(s).includes('Product Rule')));
  assert.ok(prod.graphPayload && prod.graphPayload.equations.length === 3);
  assert.equal(prod.graphPayload?.points.length, 1);

  const quot = solveDerivativeStepByStep('(x^2 + 1)/(x - 2)', 'x', 1);
  assert.ok(quot.steps.some((s) => JSON.stringify(s).includes('Quotient Rule')));

  const chain = solveDerivativeStepByStep('sin(x^2)', 'x', 1);
  assert.ok(chain.resultText.includes('cos(x^2)'));
  assert.ok(chain.steps.some((s) => JSON.stringify(s).includes('Chain Rule')));

  const cotDiff = differentiateAst(parseExpression('cot(x)'), 'x');
  assert.ok(astToText(cotDiff).includes('sin(x)^2'));
});

test('CalculusSolver handles u-substitution, LIATE integration by parts, partial fractions, and definite integrals', () => {
  const uSub = solveIntegralStepByStep('2*x*cos(x^2)', 'x');
  assert.equal(uSub.methodBadge, 'u-Substitution');
  assert.ok(uSub.resultText.includes('sin(x^2)'), `Expected sin(x^2) in ${uSub.resultText}`);

  const ibp = solveIntegralStepByStep('x^2 * sin(x)', 'x');
  assert.ok(ibp.methodBadge.includes('Integration by Parts'), `Got ${ibp.methodBadge}`);
  assert.ok(ibp.resultText.includes('cos(x)') && ibp.resultText.includes('sin(x)'), `Got ${ibp.resultText}`);

  const pf = solveIntegralStepByStep('1 / (x^2 - 1)', 'x');
  assert.equal(pf.methodBadge, 'Partial Fractions');
  assert.ok(pf.resultText.includes('ln('), `Expected ln terms in ${pf.resultText}`);

  const def = solveIntegralStepByStep('sin(x)', 'x', { lower: '0', upper: 'pi' });
  assert.equal(def.operation, 'definite_integral');
  assert.ok(Math.abs(Number(def.numericValue) - 2) < 1e-9, `Expected 2, got ${def.numericValue}`);
  assert.ok(def.graphPayload?.shadedRegions && def.graphPayload.shadedRegions.length === 1);
  assert.equal(def.graphPayload?.shadedRegions?.[0].xMin, 0);

  const nonElem = solveIntegralStepByStep('exp(-x^2)', 'x', { lower: '0', upper: '1' });
  assert.ok(Math.abs(Number(nonElem.numericValue) - 0.7468241328) < 1e-6);
  assert.ok(nonElem.methodBadge.includes('Simpson'));
});

test('CalculusSolver computes limits (factor, conjugate, L-Hopital, infinity, DNE), Taylor series, and Curve Analysis', () => {
  const facLim = solveLimitStepByStep('(x^2 - 4)/(x - 2)', 'x', '2', 'both');
  assert.equal(facLim.resultText, '4');
  assert.equal(facLim.methodBadge, 'Factor & Cancel');

  const conjLim = solveLimitStepByStep('(sqrt(x + 4) - 2)/x', 'x', '0', 'both');
  assert.ok(Math.abs(Number(conjLim.resultText) - 0.25) < 1e-9, `Got ${conjLim.resultText}`);
  assert.equal(conjLim.methodBadge, 'Conjugate Rationalization');

  const infLim = solveLimitStepByStep('(3*x^2 + 1)/(2*x^2 - 5)', 'x', 'inf', 'both');
  assert.equal(infLim.resultText, '3/2');

  const dneLim = solveLimitStepByStep('abs(x)/x', 'x', '0', 'both');
  assert.ok(dneLim.resultText.includes('DNE'));

  const tay = solveTaylorSeriesStepByStep('exp(x)', 'x', '0', 4);
  assert.ok(tay.resultText.includes('1/24'));
  assert.equal(tay.graphPayload?.equations.length, 2);

  const curve = solveCurveAnalysisStepByStep('x^3 - 3*x', 'x', -4, 4);
  assert.ok(curve.highlights.some((h) => h.label === 'Extrema' && h.value.includes('Maximum') && h.value.includes('Minimum')));
  assert.ok(curve.highlights.some((h) => h.label === 'Inflection Points' && h.value.includes('(0, 0)')));
  assert.ok((curve.graphPayload?.points.length ?? 0) >= 3);
});

test('CalculusSolver supports arbitrary variables (n, t), exponential limits, improper integrals, and plot normalization', () => {
  const limN0 = solveLimitStepByStep('sin(n)/n', 'n', '0', 'both');
  assert.equal(limN0.resultText, '1');
  assert.ok(limN0.graphPayload?.equations[0].expr.includes('x'));
  assert.ok(!limN0.graphPayload?.equations[0].expr.includes('n/'));

  const limN2 = solveLimitStepByStep('(n^2 - 4)/(n - 2)', 'n', '2', 'both');
  assert.equal(limN2.resultText, '4');

  const eulerLim = solveLimitStepByStep('(1 + 1/n)^n', 'n', 'inf', 'both');
  assert.ok(
    eulerLim.resultText === 'e' || Math.abs(Number(eulerLim.numericValue ?? eulerLim.resultText) - Math.E) < 1e-6,
    `Expected e for (1 + 1/n)^n, got ${eulerLim.resultText}`,
  );

  const improper = solveIntegralStepByStep('1/n^2', 'n', { lower: '1', upper: 'inf' });
  assert.equal(improper.operation, 'definite_integral');
  assert.ok(Math.abs(Number(improper.numericValue ?? improper.resultText) - 1) < 1e-5, `Expected 1, got ${improper.resultText}`);
  assert.ok(improper.graphPayload?.equations[0].expr.includes('x'));
});

test('CalculusSolver supports Implicit Diff, Arc Length, Riemann Sums, Infinite Series, and Shorthand Parser', () => {
  const imp = solveImplicitDiffStepByStep('x^2 + y^2 = 25', 'x', 'y', { x: '3', y: '4' });
  assert.equal(imp.operation, 'implicit_diff');
  assert.ok(
    imp.resultText.includes('-x/y') || imp.resultText.includes('(-x)/y') || imp.resultText.includes('-(x/y)'),
    `Got ${imp.resultText}`,
  );
  assert.ok(Math.abs(Number(imp.numericValue) - -0.75) < 1e-9, `Expected -0.75 slope, got ${imp.numericValue}`);

  const arc = solveArcLengthStepByStep('x^(3/2)', 'x', '0', '4');
  assert.equal(arc.operation, 'arc_length');
  // Exact arc length of x^(3/2) on [0,4] is (8/27)*(10*sqrt(10) - 1) ≈ 9.073415289
  assert.ok(Math.abs(Number(arc.numericValue) - 9.073415289) < 1e-5, `Got ${arc.numericValue}`);

  const riem = solveRiemannSumStepByStep('x^2', 'x', '0', '3', 6, 'midpoint');
  assert.equal(riem.operation, 'riemann_sum');
  assert.ok(Math.abs(Number(riem.numericValue) - 8.9375) < 1e-6, `Expected 8.9375, got ${riem.numericValue}`);

  const geo = solveSeriesStepByStep('(1/2)^n', 'n', 1);
  assert.equal(geo.operation, 'series');
  assert.ok(geo.resultText.includes('Converges') && Math.abs(Number(geo.numericValue) - 1) < 1e-6, `Got ${geo.resultText}`);

  const div = solveSeriesStepByStep('1/n', 'n', 1);
  assert.ok(div.resultText.includes('Diverges'), `Expected 1/n to diverge, got ${div.resultText}`);

  const pLim = parseCalculusShorthand('lim(n->2, (n^2 - 4)/(n - 2))');
  assert.deepEqual(pLim, {
    mode: 'limit',
    variable: 'n',
    approach: '2',
    direction: 'both',
    expression: '(n^2 - 4)/(n - 2)',
  });

  const pInt = parseCalculusShorthand('int(1/n^2, n, 1, inf)');
  assert.deepEqual(pInt, {
    mode: 'definite_integral',
    expression: '1/n^2',
    variable: 'n',
    lower: '1',
    upper: 'inf',
  });

  const pDiff = parseCalculusShorthand('d/dt(sin(t))');
  assert.deepEqual(pDiff, {
    mode: 'derivative',
    variable: 't',
    expression: 'sin(t)',
    order: 1,
  });
});

test('VariableStore resolves dependency chains, detects cycles, and substitutes tracked symbols', () => {
  const assign1 = parseVariableAssignment('a := 3');
  assert.deepEqual(assign1, { name: 'a', expression: '3', explicit: true });
  assert.equal(parseVariableAssignment('x^2 - 4 = 0', { allowBareEquals: true }), null);

  const { resolved, astMap } = resolveTrackedVariables([
    { name: 'b', expression: 'a * 2 + 1' },
    { name: 'a', expression: '3' },
  ]);
  assert.equal(resolved.a.numericValue, '3');
  assert.equal(resolved.b.numericValue, '7');
  assert.deepEqual(resolved.b.dependencies, ['a']);

  const substituted = substituteTrackedVariables(parseExpression('b*x + a'), astMap, new Set(['x']));
  assert.ok(astToText(substituted).includes('7') && astToText(substituted).includes('3'));

  const cyc = resolveTrackedVariables([
    { name: 'p', expression: 'q + 1' },
    { name: 'q', expression: 'p + 1' },
  ]);
  assert.ok(cyc.resolved.p.error?.includes('Circular') || cyc.resolved.q.error?.includes('Circular'));
});

test('BatchSolver executes sequential variable chains, calculus shorthand, and equations with combined LaTeX', () => {
  const report = solveBatchScript(
    [
      '# Projectile setup',
      'v0 := 20',
      'g_eff = 9.8',
      'v0^2 / (2 * g_eff)',
      'lim(n->2, (n^2 - 4)/(n - 2))',
      'x^2 - v0 + 11 = 0',
    ].join('\n'),
  );

  assert.equal(report.lines.length, 6);
  assert.equal(report.lines[0].kind, 'comment');
  assert.equal(report.lines[1].kind, 'assignment');
  assert.equal(report.lines[1].writesVar, 'v0');
  assert.equal(report.lines[2].kind, 'assignment');
  assert.equal(report.lines[3].kind, 'expression');
  assert.deepEqual(report.lines[3].readsVars.sort(), ['g_eff', 'v0']);
  assert.equal(report.lines[4].kind, 'calculus');
  assert.equal(report.lines[4].resultText, '4');
  assert.equal(report.lines[5].kind, 'equation');
  assert.ok(report.lines[5].resultText.includes('3'));
  assert.ok(report.combinedLatex.includes('\\begin{aligned}') && report.combinedLatex.includes('\\end{aligned}'));
});



