import katex from 'katex';
import { useEffect, useRef } from 'react';

interface MathTexProps {
  latex: string;
  displayMode?: boolean;
  className?: string;
}

export function MathTex({ latex, displayMode = false, className = '' }: MathTexProps) {
  const containerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (!latex.trim()) {
      el.textContent = '';
      return;
    }
    try {
      katex.render(latex, el, {
        displayMode,
        throwOnError: false,
        strict: false,
        output: 'htmlAndMathml',
      });
    } catch {
      el.textContent = latex;
    }
  }, [latex, displayMode]);

  return <span ref={containerRef} className={`inline-block max-w-full overflow-x-auto align-middle ${className}`} />;
}
