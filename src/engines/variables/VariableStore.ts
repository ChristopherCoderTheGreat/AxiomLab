import { CONSTANT_ALIASES } from '../../constants/physicalConstants';
import { AngleMode, MathNode, TrackedVariable } from '../../types/math';
import { evaluateAstBigDec } from '../bigdec/BigDecEvaluator';
import { isKnownFunctionName } from '../parser/Lexer';
import { astToLatex, collectVariables, parseExpression } from '../parser/Parser';
import { substituteSymbol } from '../symbolic/Calculus';
import { simplifyAst } from '../symbolic/Simplify';

const STORAGE_VARS_KEY = 'axiomlab_tracked_vars_v1';

const BLOCKED_VAR_NAMES = new Set([
  'pi',
  'π',
  'tau',
  'τ',
  'e',
  'phi',
  'φ',
  'i',
  'inf',
  'infinity',
  'eps_0',
  'mu_0',
  'k_B',
  'N_A',
  'hbar',
  'q_e',
  'm_e',
  'R_gas',
]);

export function isValidVariableName(name: string): boolean {
  if (!/^[a-zA-Z][a-zA-Z0-9_]{0,15}$/.test(name)) return false;
  if (BLOCKED_VAR_NAMES.has(name) || BLOCKED_VAR_NAMES.has(name.toLowerCase())) return false;
  if (isKnownFunctionName(name)) return false;
  if (name in CONSTANT_ALIASES && !['a', 'b', 'c', 'g', 'h', 'k', 'm', 'n', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z', 'G', 'R'].includes(name)) {
    return false;
  }
  return true;
}

export interface ParsedAssignment {
  name: string;
  expression: string;
  explicit: boolean;
}

export function parseVariableAssignment(
  raw: string,
  options: { allowBareEquals?: boolean; existingVars?: Set<string> } = {},
): ParsedAssignment | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Match `let name = expr` or `name := expr`
  const explicitMatch =
    trimmed.match(/^(?:let|var|set)\s+([a-zA-Z][a-zA-Z0-9_]*)\s*:?=\s*(.+)$/i) ??
    trimmed.match(/^([a-zA-Z][a-zA-Z0-9_]*)\s*:=\s*(.+)$/);
  if (explicitMatch) {
    const name = explicitMatch[1];
    const expression = explicitMatch[2].trim();
    if (expression && isValidVariableName(name)) {
      return { name, expression, explicit: true };
    }
    return null;
  }

  if (!options.allowBareEquals) return null;

  const bareMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9_]*)\s*=\s*(.+)$/);
  if (!bareMatch) return null;
  const name = bareMatch[1];
  const rhs = bareMatch[2].trim();
  if (!rhs || rhs.includes('=') || !isValidVariableName(name)) return null;

  try {
    const rhsAst = parseExpression(rhs);
    const rhsVars = collectVariables(rhsAst);
    // Do not misinterpret equations like x = 2*x - 3 or y = x^2 + 1 as variable assignments
    if (name === 'x' || name === 'y') {
      if (rhsVars.has('x') || rhsVars.has('y')) return null;
    }
    if (rhsVars.has(name) && !options.existingVars?.has(name)) {
      return null;
    }
    if (rhsVars.has('x') && !options.existingVars?.has('x')) {
      return null;
    }
    return { name, expression: rhs, explicit: false };
  } catch {
    return null;
  }
}

export function substituteTrackedVariables(
  ast: MathNode,
  astMap: Record<string, MathNode>,
  protectedVars: Set<string> = new Set(),
): MathNode {
  let current = ast;
  const keys = Object.keys(astMap);
  if (keys.length === 0) return current;
  for (const k of keys) {
    if (protectedVars.has(k)) continue;
    current = substituteSymbol(current, k, astMap[k]);
  }
  return current;
}

export function resolveTrackedVariables(
  entries: Array<{ name: string; expression: string; updatedAt?: number }>,
  angleMode: AngleMode = 'rad',
  precisionDigits = 30,
): {
  resolved: Record<string, TrackedVariable>;
  astMap: Record<string, MathNode>;
} {
  const byName = new Map<string, { name: string; expression: string; updatedAt: number }>();
  for (const e of entries) {
    const clean = e.name.trim();
    if (!clean) continue;
    byName.set(clean, {
      name: clean,
      expression: e.expression,
      updatedAt: e.updatedAt ?? Date.now(),
    });
  }

  const parsedAsts = new Map<string, MathNode>();
  const depsMap = new Map<string, string[]>();
  const parseErrors = new Map<string, string>();

  for (const [name, entry] of byName.entries()) {
    try {
      const ast = parseExpression(entry.expression);
      parsedAsts.set(name, ast);
      const vars = Array.from(collectVariables(ast));
      depsMap.set(name, vars);
    } catch (err) {
      parseErrors.set(name, err instanceof Error ? err.message : 'Syntax error');
      depsMap.set(name, []);
    }
  }

  const resolved: Record<string, TrackedVariable> = {};
  const astMap: Record<string, MathNode> = {};
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (name: string) => {
    if (visited.has(name)) return;
    const entry = byName.get(name);
    if (!entry) return;

    if (visiting.has(name)) {
      resolved[name] = {
        name,
        expression: entry.expression,
        latex: entry.expression,
        numericValue: null,
        dependencies: depsMap.get(name) ?? [],
        error: `Circular dependency involving "${name}"`,
        updatedAt: entry.updatedAt,
      };
      visited.add(name);
      return;
    }

    visiting.add(name);
    const deps = depsMap.get(name) ?? [];
    for (const dep of deps) {
      if (byName.has(dep)) {
        visit(dep);
      }
    }
    visiting.delete(name);
    if (visited.has(name)) return;

    const parseErr = parseErrors.get(name);
    if (parseErr) {
      resolved[name] = {
        name,
        expression: entry.expression,
        latex: entry.expression,
        numericValue: null,
        dependencies: deps,
        error: parseErr,
        updatedAt: entry.updatedAt,
      };
      visited.add(name);
      return;
    }

    const rawAst = parsedAsts.get(name)!;
    const subAst = simplifyAst(substituteTrackedVariables(rawAst, astMap));
    const unresolved = Array.from(collectVariables(subAst));
    const depCycleErr = deps.find((d) => resolved[d]?.error)?.valueOf();

    if (depCycleErr && resolved[depCycleErr]?.error) {
      resolved[name] = {
        name,
        expression: entry.expression,
        latex: astToLatex(rawAst),
        numericValue: null,
        dependencies: deps,
        error: `Upstream error in "${depCycleErr}"`,
        updatedAt: entry.updatedAt,
      };
      visited.add(name);
      return;
    }

    if (unresolved.length > 0) {
      astMap[name] = subAst;
      resolved[name] = {
        name,
        expression: entry.expression,
        latex: astToLatex(rawAst),
        numericValue: null,
        dependencies: deps,
        error: `Undefined symbol(s): ${unresolved.join(', ')}`,
        updatedAt: entry.updatedAt,
      };
      visited.add(name);
      return;
    }

    try {
      const bd = evaluateAstBigDec(subAst, {}, Math.max(20, precisionDigits), angleMode);
      const formatted = bd.format(Math.min(18, precisionDigits)).formatted;
      astMap[name] = subAst;
      resolved[name] = {
        name,
        expression: entry.expression,
        latex: astToLatex(rawAst),
        numericValue: formatted,
        dependencies: deps,
        updatedAt: entry.updatedAt,
      };
    } catch (err) {
      resolved[name] = {
        name,
        expression: entry.expression,
        latex: astToLatex(rawAst),
        numericValue: null,
        dependencies: deps,
        error: err instanceof Error ? err.message : 'Evaluation error',
        updatedAt: entry.updatedAt,
      };
    }
    visited.add(name);
  };

  for (const name of byName.keys()) {
    visit(name);
  }

  return { resolved, astMap };
}

export function loadTrackedVariables(): Array<{ name: string; expression: string; updatedAt: number }> {
  try {
    const raw = localStorage.getItem(STORAGE_VARS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) =>
        item &&
        typeof item.name === 'string' &&
        typeof item.expression === 'string',
    );
  } catch {
    return [];
  }
}

export function saveTrackedVariables(entries: Array<{ name: string; expression: string; updatedAt?: number }>): void {
  try {
    localStorage.setItem(STORAGE_VARS_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}
