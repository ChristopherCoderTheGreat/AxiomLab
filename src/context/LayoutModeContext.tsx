import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { DisplayFormatMode } from '../types/math';

const STORAGE_FORMAT_KEY = 'axiomlab_format_mode_v1';

interface LayoutModeContextValue {
  formatMode: DisplayFormatMode;
  isMobile: boolean;
  isDesktop: boolean;
  setFormatMode: (mode: DisplayFormatMode) => void;
  toggleFormatMode: () => void;
}

const LayoutModeContext = createContext<LayoutModeContextValue>({
  formatMode: 'desktop',
  isMobile: false,
  isDesktop: true,
  setFormatMode: () => {},
  toggleFormatMode: () => {},
});

function detectInitialFormatMode(): DisplayFormatMode {
  try {
    const saved = localStorage.getItem(STORAGE_FORMAT_KEY);
    if (saved === 'mobile' || saved === 'desktop') {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  if (typeof window !== 'undefined' && window.innerWidth < 768) {
    return 'mobile';
  }
  return 'desktop';
}

export function LayoutModeProvider({ children }: { children: ReactNode }) {
  const [formatMode, setFormatMode] = useState<DisplayFormatMode>(detectInitialFormatMode);

  useEffect(() => {
    document.documentElement.setAttribute('data-format-mode', formatMode);
    try {
      localStorage.setItem(STORAGE_FORMAT_KEY, formatMode);
    } catch {
      // Ignore storage access errors
    }
  }, [formatMode]);

  const value = useMemo<LayoutModeContextValue>(
    () => ({
      formatMode,
      isMobile: formatMode === 'mobile',
      isDesktop: formatMode === 'desktop',
      setFormatMode,
      toggleFormatMode: () => setFormatMode((prev) => (prev === 'mobile' ? 'desktop' : 'mobile')),
    }),
    [formatMode],
  );

  return <LayoutModeContext.Provider value={value}>{children}</LayoutModeContext.Provider>;
}

export function useFormatMode(): LayoutModeContextValue {
  return useContext(LayoutModeContext);
}
