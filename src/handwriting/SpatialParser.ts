import { MathNode, RecognizedGlyph, SpatialRecognitionResult } from '../types/math';
import { parseExpression } from '../engines/parser/Parser';

/**
 * 2D Spatial Layout Parser:
 * Converts spatially positioned recognized glyphs into nested LaTeX & executable AST
 * supporting horizontal fraction bars, radicals, integrals, superscripts (exponents),
 * and subscripts (e.g., k_B, N_A, eps_0, mu_0).
 */
export function parseSpatialLayout(glyphs: RecognizedGlyph[]): SpatialRecognitionResult {
  if (glyphs.length === 0) {
    return { glyphs: [], latex: '', expression: '', ast: null };
  }

  const { latex, expr } = parseRegion([...glyphs].sort((a, b) => a.bbox.minX - b.bbox.minX));

  let ast: MathNode | null = null;
  try {
    if (expr.trim()) {
      ast = parseExpression(expr);
    }
  } catch {
    ast = null;
  }

  return { glyphs, latex, expression: expr, ast };
}

function parseRegion(items: RecognizedGlyph[]): { latex: string; expr: string } {
  if (items.length === 0) return { latex: '', expr: '' };
  const sorted = [...items].sort((a, b) => a.bbox.minX - b.bbox.minX);

  const latexParts: string[] = [];
  const exprParts: string[] = [];
  const consumed = new Set<string>();

  for (let i = 0; i < sorted.length; i++) {
    const g = sorted[i];
    if (consumed.has(g.id)) continue;

    // 0. Check if g (and trailing small glyphs) form the upper-left index pocket of an upcoming radical √
    if (g.symbol !== '√') {
      const nextRadIdx = sorted.findIndex((o, idx) => idx > i && !consumed.has(o.id) && o.symbol === '√');
      if (nextRadIdx > i) {
        const rad = sorted[nextRadIdx];
        const pocketZoneRight = rad.bbox.minX + rad.bbox.width * 0.35;
        const pocketZoneBottom = rad.bbox.minY + rad.bbox.height * 0.62;
        const pocketMaxHeight = Math.max(24, rad.bbox.height * 0.82);

        const candidateIdxGlyphs: RecognizedGlyph[] = [];
        let validChain = true;
        for (let k = i; k < nextRadIdx; k++) {
          const item = sorted[k];
          if (consumed.has(item.id)) continue;
          if (['+', '=', '∫', '∑'].includes(item.symbol)) {
            validChain = false;
            break;
          }
          if (
            item.bbox.cx <= pocketZoneRight &&
            item.bbox.cy <= pocketZoneBottom &&
            item.bbox.height <= pocketMaxHeight
          ) {
            candidateIdxGlyphs.push(item);
          } else {
            validChain = false;
            break;
          }
        }

        if (validChain && candidateIdxGlyphs.length > 0) {
          const rightmost = candidateIdxGlyphs[candidateIdxGlyphs.length - 1];
          const gapToRad = rad.bbox.minX - rightmost.bbox.maxX;
          if (gapToRad < Math.max(90, rad.bbox.height * 1.15)) {
            const inside = sorted.filter(
              (o) =>
                !consumed.has(o.id) &&
                o.id !== rad.id &&
                !candidateIdxGlyphs.some((c) => c.id === o.id) &&
                o.bbox.minX >= rad.bbox.minX + rad.bbox.width * 0.15 &&
                o.bbox.cx <= rad.bbox.maxX + 16 &&
                o.bbox.cy >= rad.bbox.minY - 6 &&
                o.bbox.cy <= rad.bbox.maxY + 14,
            );
            consumed.add(rad.id);
            candidateIdxGlyphs.forEach((c) => consumed.add(c.id));
            inside.forEach((x) => consumed.add(x.id));

            const idxParsed = parseRegion(candidateIdxGlyphs);
            const inner = parseRegion(inside);
            const cleanIdxLatex = idxParsed.latex.replace(/(\d)\s+(?=\d)/g, '$1');
            const idxExpr = idxParsed.expr || '2';
            if (idxExpr === '2') {
              latexParts.push(`\\sqrt{${inner.latex || '?'}}`);
              exprParts.push(`sqrt(${inner.expr || 'x'})`);
            } else {
              latexParts.push(`\\sqrt[${cleanIdxLatex || idxExpr}]{${inner.latex || '?'}}`);
              exprParts.push(`root(${inner.expr || 'x'}, ${idxExpr})`);
            }
            continue;
          }
        }
      }
    }

    // 1. Check horizontal fraction bar (vinculum): '-' with items directly above and below
    if (g.symbol === '-' && g.bbox.width > 34) {
      const above = sorted.filter(
        (o) =>
          !consumed.has(o.id) &&
          o.id !== g.id &&
          o.bbox.cx >= g.bbox.minX - 10 &&
          o.bbox.cx <= g.bbox.maxX + 10 &&
          o.bbox.maxY <= g.bbox.cy + 6,
      );
      const below = sorted.filter(
        (o) =>
          !consumed.has(o.id) &&
          o.id !== g.id &&
          o.bbox.cx >= g.bbox.minX - 10 &&
          o.bbox.cx <= g.bbox.maxX + 10 &&
          o.bbox.minY >= g.bbox.cy - 6,
      );

      if (above.length > 0 && below.length > 0) {
        consumed.add(g.id);
        above.forEach((a) => consumed.add(a.id));
        below.forEach((b) => consumed.add(b.id));
        const num = parseRegion(above);
        const den = parseRegion(below);
        latexParts.push(`\\frac{${num.latex}}{${den.latex}}`);
        exprParts.push(`((${num.expr})/(${den.expr}))`);
        continue;
      }
    }

    // 2. Check radical sign enclosing items inside its roof span
    if (g.symbol === '√') {
      const inside = sorted.filter(
        (o) =>
          !consumed.has(o.id) &&
          o.id !== g.id &&
          o.bbox.minX >= g.bbox.minX + g.bbox.width * 0.15 &&
          o.bbox.cx <= g.bbox.maxX + 14 &&
          o.bbox.cy >= g.bbox.minY - 6 &&
          o.bbox.cy <= g.bbox.maxY + 14,
      );
      consumed.add(g.id);
      inside.forEach((x) => consumed.add(x.id));
      const inner = parseRegion(inside);
      latexParts.push(`\\sqrt{${inner.latex || '?'}}`);
      exprParts.push(`sqrt(${inner.expr || 'x'})`);
      continue;
    }

    // 3. Regular baseline item -> attach trailing superscript / subscript cluster
    consumed.add(g.id);
    const baseHeight = Math.max(24, g.bbox.height);
    const supItems: RecognizedGlyph[] = [];
    const subItems: RecognizedGlyph[] = [];

    for (let j = i + 1; j < sorted.length; j++) {
      const next = sorted[j];
      if (consumed.has(next.id)) continue;

      // Stop collecting scripts if a major operator or far glyph appears
      const gapX = next.bbox.minX - g.bbox.maxX;
      if (gapX > Math.max(48, baseHeight * 1.4)) break;
      if (['+', '-', '=', '√', '∫', '∑'].includes(next.symbol) && supItems.length === 0 && subItems.length === 0) {
        break;
      }

      const isSup =
        next.bbox.cy < g.bbox.minY + baseHeight * 0.3 &&
        next.bbox.height < baseHeight * 0.85 &&
        subItems.length === 0;
      const isSub =
        next.bbox.cy > g.bbox.maxY - baseHeight * 0.25 &&
        next.bbox.height < baseHeight * 0.85 &&
        supItems.length === 0;

      if (isSup) {
        supItems.push(next);
        consumed.add(next.id);
      } else if (isSub) {
        subItems.push(next);
        consumed.add(next.id);
      } else {
        break;
      }
    }

    const baseTex = g.latex;
    const baseExpr = symbolToExpr(g.symbol);

    if (supItems.length > 0) {
      const sup = parseRegion(supItems);
      latexParts.push(`${baseTex}^{${sup.latex}}`);
      exprParts.push(`${baseExpr}^(${sup.expr})`);
    } else if (subItems.length > 0) {
      const sub = parseRegion(subItems);
      const combined = `${g.symbol}_${sub.expr}`;
      if (combined === 'k_B' || combined === 'N_A') {
        latexParts.push(combined);
        exprParts.push(combined);
      } else {
        latexParts.push(`${baseTex}_{${sub.latex}}`);
        exprParts.push(`${baseExpr}_${sub.expr}`);
      }
    } else {
      latexParts.push(baseTex);
      exprParts.push(baseExpr);
    }
  }

  return {
    latex: latexParts.join(' '),
    expr: joinExpressionParts(exprParts),
  };
}

function symbolToExpr(sym: string): string {
  switch (sym) {
    case 'π':
      return 'pi';
    case 'φ':
      return 'phi';
    case 'τ':
      return 'tau';
    case 'θ':
      return 'theta';
    default:
      return sym;
  }
}

function joinExpressionParts(parts: string[]): string {
  if (parts.length === 0) return '';
  let out = parts[0];
  for (let i = 1; i < parts.length; i++) {
    const prev = parts[i - 1];
    const cur = parts[i];
    const prevIsDigitOrDot = /^[\d.]+$/.test(prev);
    const curIsDigitOrDot = /^[\d.]+$/.test(cur);
    // Keep multi-digit numbers contiguous (e.g. '1' + '2' -> '12')
    if (prevIsDigitOrDot && curIsDigitOrDot) {
      out += cur;
    } else if (['+', '-', '*', '/', '='].includes(prev) || ['+', '-', '*', '/', '='].includes(cur)) {
      out += ` ${cur}`;
    } else {
      out += ` ${cur}`;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}
