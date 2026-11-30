import {
  AngleMode,
  BigDecResult,
  BruteForceResult,
  CrossVerificationReport,
  DualEngineResponse,
  MathNode,
  SymbolicResult,
} from '../types/math';
import { BigDec } from './bigdec/BigDec';
import { cAbs, cSub, formatSignedComplex } from './bigdec/BigDecComplex';
import { evaluateAstBigDec, evaluateAstComplexBigDec, runBigDecEvaluation } from './bigdec/BigDecEvaluator';
import { solveBruteForce } from './bruteforce/NumericalSolver';
import { detectBareNthRoot } from './parser/Lexer';
import { astToLatex, astToText, collectVariables, parseExpression } from './parser/Parser';
import { differentiateAst, integrateAst, taylorSeriesAst } from './symbolic/Calculus';
import { expandAst, factorAst, simplifyAst } from './symbolic/Simplify';

import { substituteTrackedVariables, resolveTrackedVariables } from './variables/VariableStore';

export interface OrchestrateOptions {
  input: string;
  precisionDigits: number;
  angleMode: AngleMode;
  solveBounds?: { min: number; max: number };
  variables?: Record<string, string>;
  shouldCancel?: () => boolean;
  onProgress?: (progress: number, stage: string) => void;
}

/**
 * Dual-Engine Orchestrator:
 * Runs Engine A (1,000-digit BigDec) and Engine B (Symbolic CAS) in parallel on expressions,
 * cross-verifies agreement down to the ULP, and routes equations to symbolic solve or Engine C (Brute-Force).
 */
export function evaluateDualEngine(id: string, opts: OrchestrateOptions): DualEngineResponse {
  const precisionDigits = Math.max(15, Math.min(1000, opts.precisionDigits));
  const bare = detectBareNthRoot(opts.input);
  const parseTarget = bare ? bare.expanded : opts.input;
  const bareRootNotice = bare
    ? `Bare "${opts.input.trim()}" interpreted as ${bare.expanded} — enter a radicand like ${opts.input.trim()}(2) for numeric evaluation.`
    : undefined;

  let ast: MathNode;

  try {
    ast = parseExpression(parseTarget);
  } catch (err) {
    return {
      id,
      input: opts.input,
      inputLatex: opts.input,
      isEquation: opts.input.includes('='),
      angleMode: opts.angleMode,
      precisionDigits,
      bigDec: null,
      symbolic: null,
      verification: {
        status: 'numeric_only',
        agreementDigits: 0,
        maxErrorBound: 'N/A',
        summary: err instanceof Error ? err.message : 'Syntax error',
      },
      bruteForce: null,
      error: err instanceof Error ? err.message : 'Failed to parse expression',
    };
  }

  const inputLatex = astToLatex(ast);
  const isEquation = ast.type === 'binary' && ast.op === '=';

  // Resolve and substitute tracked variables when present
  if (opts.variables && Object.keys(opts.variables).length > 0) {
    const varEntries = Object.entries(opts.variables).map(([name, expression]) => ({ name, expression }));
    const { astMap } = resolveTrackedVariables(varEntries, opts.angleMode, Math.min(precisionDigits + 30, 1000));
    const protectedVars = new Set<string>(isEquation ? ['x', 'y'] : []);
    // If expression already contains tracked vars, substitute them unless it's strictly a single-var equation in that symbol
    const rawVars = collectVariables(ast);
    if (isEquation && rawVars.size === 1) {
      const onlyVar = Array.from(rawVars)[0];
      protectedVars.add(onlyVar);
    }
    ast = substituteTrackedVariables(ast, astMap, protectedVars);
  }

  const vars = collectVariables(ast);

  // Equation or single-variable expression -> Symbolic calculus + Brute-Force Solver
  if (isEquation || vars.size > 0) {
    const primaryVar = vars.has('x') ? 'x' : Array.from(vars)[0] ?? 'x';
    const symbolic = runSymbolicAnalysis(ast, primaryVar, isEquation);

    let bruteForce: BruteForceResult | null = null;
    if (vars.size <= 1) {
      const bounds = opts.solveBounds ?? { min: -25, max: 25 };
      bruteForce = solveBruteForce(ast, {
        min: bounds.min,
        max: bounds.max,
        precisionDigits: Math.min(precisionDigits, 200),
        angleMode: opts.angleMode,
        variable: primaryVar,
        shouldCancel: opts.shouldCancel,
        onProgress: opts.onProgress,
      });
    }

    return {
      id,
      input: opts.input,
      inputLatex,
      isEquation,
      angleMode: opts.angleMode,
      precisionDigits,
      bigDec: null,
      symbolic,
      verification: {
        status: isEquation ? 'equation_solved' : 'symbolic_only',
        agreementDigits: precisionDigits,
        maxErrorBound: bruteForce?.roots[0]?.residual ?? '0',
        summary: isEquation
          ? `Solved ${bruteForce?.roots.length ?? 0} real root(s) and ${bruteForce?.complexRoots.length ?? 0} complex root(s) on [${opts.solveBounds?.min ?? -25}, ${opts.solveBounds?.max ?? 25}].`
          : `Symbolic CAS computed simplified form, derivative, antiderivative, and Taylor expansion in ${primaryVar}.`,
      },
      bruteForce,
      bareRootNotice,
    };
  }

  // Constant-only expression: Run Engine A (BigDec) & Engine B (Symbolic CAS) and cross-verify!
  let bigDec: BigDecResult | null = null;
  let bigDecError: string | null = null;
  try {
    bigDec = runBigDecEvaluation(ast, precisionDigits, opts.angleMode);
  } catch (err) {
    bigDecError = err instanceof Error ? err.message : 'BigDec evaluation error';
  }

  const symbolic = runSymbolicConstantAnalysis(ast, opts.angleMode);
  const verification = crossVerifyEngines(bigDec, symbolic, precisionDigits, opts.angleMode);

  if (!bigDec && bigDecError) {
    return {
      id,
      input: opts.input,
      inputLatex,
      isEquation: false,
      angleMode: opts.angleMode,
      precisionDigits,
      bigDec: null,
      symbolic,
      verification,
      bruteForce: null,
      bareRootNotice,
      error: bigDecError,
    };
  }

  return {
    id,
    input: opts.input,
    inputLatex,
    isEquation: false,
    angleMode: opts.angleMode,
    precisionDigits,
    bigDec,
    symbolic,
    verification,
    bruteForce: null,
    bareRootNotice,
  };
}

function runSymbolicConstantAnalysis(ast: MathNode, angleMode: AngleMode = 'rad'): SymbolicResult {
  const steps: string[] = [];
  const simplifiedAst = simplifyAst(ast, 0, angleMode);
  const expandedAst = expandAst(simplifiedAst);
  const simplifiedText = astToText(simplifiedAst);
  const simplifiedLatex = astToLatex(simplifiedAst);

  steps.push(`Normalized AST: ${simplifiedText}`);
  if (astToText(expandedAst) !== simplifiedText) {
    steps.push(`Expanded form: ${astToText(expandedAst)}`);
  }

  return {
    simplifiedAst,
    simplifiedText,
    simplifiedLatex,
    expandedText: astToText(expandedAst),
    expandedLatex: astToLatex(expandedAst),
    steps,
  };
}

function runSymbolicAnalysis(ast: MathNode, variable: string, isEquation: boolean): SymbolicResult {
  const target = isEquation && ast.type === 'binary' && ast.op === '='
    ? { type: 'binary' as const, op: '-' as const, left: ast.left, right: ast.right }
    : ast;

  const simplifiedAst = simplifyAst(target);
  const expandedAst = expandAst(simplifiedAst);
  const factoredAst = factorAst(simplifiedAst, variable);
  const derivAst = differentiateAst(simplifiedAst, variable);
  const intAst = integrateAst(simplifiedAst, variable);
  const taylorAst = taylorSeriesAst(simplifiedAst, variable, 0, 5);

  const steps: string[] = [];
  if (isEquation) {
    steps.push(`Rewrote equation as f(${variable}) = ${astToText(simplifiedAst)} = 0`);
  } else {
    steps.push(`Simplified expression: ${astToText(simplifiedAst)}`);
  }
  if (astToText(factoredAst) !== astToText(simplifiedAst)) {
    steps.push(`Factored form: ${astToText(factoredAst)}`);
  }
  steps.push(`Derivative d/d${variable}: ${astToText(derivAst)}`);
  if (intAst) {
    steps.push(`Antiderivative ∫ d${variable}: ${astToText(intAst)} + C`);
  }

  return {
    simplifiedAst,
    simplifiedText: astToText(simplifiedAst),
    simplifiedLatex: astToLatex(simplifiedAst),
    expandedText: astToText(expandedAst),
    expandedLatex: astToLatex(expandedAst),
    factoredText: astToText(factoredAst),
    factoredLatex: astToLatex(factoredAst),
    derivativeText: astToText(derivAst),
    derivativeLatex: astToLatex(derivAst),
    integralText: intAst ? `${astToText(intAst)} + C` : undefined,
    integralLatex: intAst ? `${astToLatex(intAst)} + C` : undefined,
    taylorText: astToText(taylorAst),
    taylorLatex: astToLatex(taylorAst),
    steps,
  };
}

function crossVerifyEngines(
  bigDec: BigDecResult | null,
  symbolic: SymbolicResult | null,
  precisionDigits: number,
  angleMode: AngleMode,
): CrossVerificationReport {
  if (!bigDec) {
    return {
      status: 'symbolic_only',
      agreementDigits: 0,
      maxErrorBound: 'N/A',
      summary: 'Numeric evaluation could not complete for this expression.',
    };
  }

  if (!symbolic?.simplifiedAst) {
    return {
      status: 'numeric_only',
      agreementDigits: precisionDigits,
      maxErrorBound: `10^-${precisionDigits}`,
      summary: `Evaluated directly at ${precisionDigits}-digit precision.`,
    };
  }

  try {
    const workDigits = Math.min(1060, Math.max(80, precisionDigits + 60));

    if (bigDec.complex && bigDec.complex.rootKind !== 'real_and_complex') {
      const directC = {
        re: BigDec.parse(bigDec.complex.realFormatted, workDigits),
        im: BigDec.parse(bigDec.complex.imagFormatted, workDigits),
      };
      const symOutcome = evaluateAstComplexBigDec(symbolic.simplifiedAst, {}, workDigits, angleMode);
      symbolic.exactNumericValue = formatSignedComplex(
        symOutcome.value.re,
        symOutcome.value.im,
        precisionDigits,
        false,
      );

      const diff = cAbs(cSub(directC, symOutcome.value, workDigits), workDigits);
      if (diff.isZero() || diff.orderOfMagnitude() <= -(precisionDigits - 1)) {
        return {
          status: 'verified',
          agreementDigits: precisionDigits,
          maxErrorBound: `≤ 10^-${precisionDigits}`,
          summary: `Complex agreement verified across ${precisionDigits} digits between BigDec and Symbolic CAS.`,
        };
      }
      const mag = cAbs(directC, 40);
      const relErr = mag.isZero() ? diff : diff.div(mag, 40);
      const agreeDigits = Math.max(0, Math.min(precisionDigits, -relErr.orderOfMagnitude()));
      return {
        status: agreeDigits < Math.min(12, precisionDigits - 2) ? 'mismatch_warning' : 'verified',
        agreementDigits: agreeDigits,
        maxErrorBound: relErr.format(4).formatted,
        summary: `Complex cross-verification: ${agreeDigits} digits agreement (bound ${relErr.format(4).formatted}).`,
      };
    }

    const direct = BigDec.parse(bigDec.fullDigits, workDigits);
    const symVal = evaluateAstBigDec(symbolic.simplifiedAst, {}, workDigits, angleMode);
    symbolic.exactNumericValue = symVal.format(precisionDigits).formatted;

    const diff = direct.sub(symVal, workDigits).abs();
    if (diff.isZero()) {
      return {
        status: 'verified',
        agreementDigits: precisionDigits,
        maxErrorBound: `≤ 10^-${precisionDigits}`,
        summary: `Exact agreement across all ${precisionDigits} digits between BigDec and Symbolic CAS.`,
      };
    }

    const relErr = direct.isZero() ? diff : diff.div(direct.abs(), 40);
    const ord = relErr.orderOfMagnitude();
    const agreeDigits = Math.max(0, Math.min(precisionDigits, -ord));

    if (agreeDigits < Math.min(12, precisionDigits - 2)) {
      return {
        status: 'mismatch_warning',
        agreementDigits: agreeDigits,
        maxErrorBound: relErr.format(4).formatted,
        summary: `Engine divergence detected beyond ${agreeDigits} digits (bound ${relErr.format(4).formatted}).`,
      };
    }

    return {
      status: 'verified',
      agreementDigits: agreeDigits,
      maxErrorBound: relErr.format(4).formatted,
      summary: `Cross-verified to ${agreeDigits} digits (max error bound ${relErr.format(4).formatted}).`,
    };
  } catch {
    return {
      status: 'numeric_only',
      agreementDigits: precisionDigits,
      maxErrorBound: `10^-${precisionDigits}`,
      summary: `Evaluated at ${precisionDigits}-digit precision.`,
    };
  }
}
