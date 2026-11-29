import { evaluateDualEngine } from '../engines/orchestrator';
import { astToLatex, astToText, collectVariables, parseExpression } from '../engines/parser/Parser';
import {
  parseVariableAssignment,
  resolveTrackedVariables,
  substituteTrackedVariables,
} from '../engines/variables/VariableStore';
import {
  AngleMode,
  BatchLineResult,
  BatchSolveReport,
  TrackedVariable,
} from '../types/math';
import {
  parseCalculusShorthand,
  solveArcLengthStepByStep,
  solveDerivativeStepByStep,
  solveImplicitDiffStepByStep,
  solveIntegralStepByStep,
  solveLimitStepByStep,
  solveSeriesStepByStep,
  solveTaylorSeriesStepByStep,
} from './CalculusSolver';

export function solveBatchScript(
  script: string,
  initialVariables: Array<{ name: string; expression: string; updatedAt?: number }> = [],
  angleMode: AngleMode = 'rad',
  precisionDigits = 50,
): BatchSolveReport {
  const t0 = performance.now();
  const rawLines = script.split(/\r?\n/);
  const workingVars = new Map<string, { name: string; expression: string; updatedAt: number }>();

  for (const v of initialVariables) {
    if (v.name.trim() && v.expression.trim()) {
      workingVars.set(v.name.trim(), {
        name: v.name.trim(),
        expression: v.expression.trim(),
        updatedAt: v.updatedAt ?? Date.now(),
      });
    }
  }

  let latestResolved: Record<string, TrackedVariable> = {};
  let latestAstMap: Record<string, ReturnType<typeof parseExpression>> = {};

  const refreshVariables = () => {
    const res = resolveTrackedVariables(
      Array.from(workingVars.values()),
      angleMode,
      Math.min(Math.max(25, precisionDigits), 80),
    );
    latestResolved = res.resolved;
    latestAstMap = res.astMap;
  };

  refreshVariables();

  const results: BatchLineResult[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i].trim();
    const lineNumber = i + 1;
    if (!raw) continue;

    const lineStart = performance.now();

    if (raw.startsWith('#') || raw.startsWith('//')) {
      const commentText = raw.replace(/^(\/\/|#)\s*/, '');
      results.push({
        lineNumber,
        raw,
        kind: 'comment',
        label: 'Note',
        resultText: commentText,
        resultLatex: `\\text{${commentText}}`,
        formalLatex: `% ${commentText}`,
        readsVars: [],
        elapsedMs: performance.now() - lineStart,
      });
      continue;
    }

    // 1. Check Calculus Shorthand Commands first (lim, int, diff, taylor, series, arclength, implicit)
    const calcCmd = parseCalculusShorthand(raw);
    if (calcCmd) {
      try {
        const subExprAst = substituteTrackedVariables(
          parseExpression(calcCmd.expression),
          latestAstMap,
          new Set([calcCmd.variable, 'y']),
        );
        const exprToSolve = astToText(subExprAst);
        const readsVars = Array.from(collectVariables(parseExpression(calcCmd.expression))).filter(
          (sym) => sym !== calcCmd.variable && Boolean(latestAstMap[sym]),
        );

        let solved;
        switch (calcCmd.mode) {
          case 'limit':
            solved = solveLimitStepByStep(
              exprToSolve,
              calcCmd.variable,
              calcCmd.approach ?? '0',
              calcCmd.direction ?? 'both',
              angleMode,
            );
            break;
          case 'integral':
            solved = solveIntegralStepByStep(exprToSolve, calcCmd.variable, undefined, angleMode);
            break;
          case 'definite_integral':
            solved = solveIntegralStepByStep(
              exprToSolve,
              calcCmd.variable,
              { lower: calcCmd.lower ?? '0', upper: calcCmd.upper ?? '1' },
              angleMode,
            );
            break;
          case 'derivative':
            solved = solveDerivativeStepByStep(
              exprToSolve,
              calcCmd.variable,
              calcCmd.order ?? 1,
              undefined,
              angleMode,
            );
            break;
          case 'taylor':
            solved = solveTaylorSeriesStepByStep(
              exprToSolve,
              calcCmd.variable,
              calcCmd.center ?? '0',
              calcCmd.order ?? 5,
              angleMode,
            );
            break;
          case 'series':
            solved = solveSeriesStepByStep(
              exprToSolve,
              calcCmd.variable,
              Number(calcCmd.lower ?? '1') || 1,
              angleMode,
            );
            break;
          case 'arc_length':
            solved = solveArcLengthStepByStep(
              exprToSolve,
              calcCmd.variable,
              calcCmd.lower ?? '0',
              calcCmd.upper ?? '2',
              angleMode,
            );
            break;
          case 'implicit_diff':
            solved = solveImplicitDiffStepByStep(exprToSolve, calcCmd.variable, 'y', undefined, angleMode);
            break;
          default:
            solved = solveDerivativeStepByStep(exprToSolve, calcCmd.variable, 1, undefined, angleMode);
        }

        results.push({
          lineNumber,
          raw,
          kind: 'calculus',
          label: solved.methodBadge,
          resultText: solved.resultText,
          resultLatex: solved.resultLatex,
          formalLatex: `${solved.problemLatex} = ${solved.resultLatex}`,
          readsVars,
          elapsedMs: performance.now() - lineStart,
        });
      } catch (err) {
        results.push({
          lineNumber,
          raw,
          kind: 'error',
          label: 'Calculus Error',
          resultText: '',
          resultLatex: '',
          formalLatex: '',
          readsVars: [],
          elapsedMs: performance.now() - lineStart,
          error: err instanceof Error ? err.message : 'Calculus evaluation failed',
        });
      }
      continue;
    }

    // 2. Check Variable Assignment (`x := expr`, `let x = expr`, or bare `a = 5`)
    const assign = parseVariableAssignment(raw, {
      allowBareEquals: true,
      existingVars: new Set(workingVars.keys()),
    });
    if (assign) {
      let readsVars: string[] = [];
      let rhsLatex = assign.expression;
      try {
        const rhsAst = parseExpression(assign.expression);
        rhsLatex = astToLatex(rhsAst);
        readsVars = Array.from(collectVariables(rhsAst)).filter((sym) => workingVars.has(sym));
      } catch {
        // Handled by resolveTrackedVariables error field
      }

      workingVars.set(assign.name, {
        name: assign.name,
        expression: assign.expression,
        updatedAt: Date.now(),
      });
      refreshVariables();
      const resolvedVar = latestResolved[assign.name];

      if (resolvedVar?.error) {
        results.push({
          lineNumber,
          raw,
          kind: 'error',
          label: `Assign ${assign.name}`,
          resultText: '',
          resultLatex: '',
          formalLatex: '',
          readsVars,
          writesVar: assign.name,
          elapsedMs: performance.now() - lineStart,
          error: resolvedVar.error,
        });
      } else {
        const val = resolvedVar?.numericValue ?? assign.expression;
        results.push({
          lineNumber,
          raw,
          kind: 'assignment',
          label: `Variable ${assign.name}`,
          resultText: `${assign.name} = ${val}`,
          resultLatex: `${assign.name} = ${val}`,
          formalLatex:
            rhsLatex !== val ? `${assign.name} = ${rhsLatex} = ${val}` : `${assign.name} = ${val}`,
          readsVars,
          writesVar: assign.name,
          elapsedMs: performance.now() - lineStart,
        });
      }
      continue;
    }

    // 3. Standard Equation or Expression via Dual Engine
    try {
      const parsed = parseExpression(raw);
      const readsVars = Array.from(collectVariables(parsed)).filter((sym) => workingVars.has(sym));
      const varRecord: Record<string, string> = {};
      for (const [k, v] of workingVars.entries()) {
        varRecord[k] = v.expression;
      }

      const evalRes = evaluateDualEngine(`batch_${lineNumber}`, {
        input: raw,
        precisionDigits: Math.min(Math.max(20, precisionDigits), 100),
        angleMode,
        solveBounds: { min: -25, max: 25 },
        variables: varRecord,
      });

      if (evalRes.error) {
        results.push({
          lineNumber,
          raw,
          kind: 'error',
          label: 'Error',
          resultText: '',
          resultLatex: '',
          formalLatex: '',
          readsVars,
          elapsedMs: performance.now() - lineStart,
          error: evalRes.error,
        });
        continue;
      }

      if (evalRes.isEquation) {
        const roots = evalRes.bruteForce?.roots ?? [];
        const rootText =
          roots.length > 0
            ? roots.map((r, idx) => `x_${idx + 1} ≈ ${r.x}`).join(', ')
            : 'No real roots in [-25, 25]';
        const rootLatex =
          roots.length > 0
            ? roots.map((r, idx) => `x_{${idx + 1}} \\approx ${r.x}`).join(',\\; ')
            : '\\text{No real roots in } [-25, 25]';

        results.push({
          lineNumber,
          raw,
          kind: 'equation',
          label: `Equation (${roots.length} root${roots.length === 1 ? '' : 's'})`,
          resultText: rootText,
          resultLatex: rootLatex,
          formalLatex: `${evalRes.inputLatex} \\implies ${rootLatex}`,
          readsVars,
          elapsedMs: performance.now() - lineStart,
        });
      } else {
        const numVal = evalRes.bigDec?.formatted ?? evalRes.symbolic?.simplifiedText ?? '';
        const symLatex = evalRes.symbolic?.simplifiedLatex;
        const resultLatex =
          symLatex && symLatex !== numVal && !symLatex.includes('\\text')
            ? `${symLatex} \\approx ${numVal}`
            : numVal;

        results.push({
          lineNumber,
          raw,
          kind: 'expression',
          label: evalRes.verification.status === 'verified' ? 'Verified Expr' : 'Expression',
          resultText: numVal,
          resultLatex,
          formalLatex:
            symLatex && symLatex !== evalRes.inputLatex
              ? `${evalRes.inputLatex} = ${resultLatex}`
              : `${evalRes.inputLatex} = ${numVal}`,
          readsVars,
          elapsedMs: performance.now() - lineStart,
        });
      }
    } catch (err) {
      results.push({
        lineNumber,
        raw,
        kind: 'error',
        label: 'Syntax Error',
        resultText: '',
        resultLatex: '',
        formalLatex: '',
        readsVars: [],
        elapsedMs: performance.now() - lineStart,
        error: err instanceof Error ? err.message : 'Unable to parse line',
      });
    }
  }

  const validLatexLines = results
    .filter((r) => r.kind !== 'comment' && r.kind !== 'error' && r.formalLatex)
    .map((r) => `  & ${r.formalLatex}`);

  const combinedLatex =
    validLatexLines.length > 0
      ? `\\begin{aligned}\n${validLatexLines.join(' \\\\\n')}\n\\end{aligned}`
      : '';

  return {
    lines: results,
    finalVariables: latestResolved,
    combinedLatex,
    totalElapsedMs: performance.now() - t0,
  };
}
