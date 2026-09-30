/* eslint-disable react-refresh/only-export-components */
import { ConfigProvider, theme as antTheme } from 'antd';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { migrateVisibleStorage, secureStorage } from '../utils/secureStorage.js';

const ThemeContext = createContext(null);

const STORAGE_KEY = 'embr3.theme';

/** Convert #rrggbb → "r, g, b" string */
const hexToRgb = (hex) => {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
};

/** Mix primary color into a dark base at given ratio (0–1) */
const mixWithBase = (primary, base, ratio = 0.18) => {
  const p = (h) => ({
    r: parseInt(h.replace('#', '').slice(0, 2), 16),
    g: parseInt(h.replace('#', '').slice(2, 4), 16),
    b: parseInt(h.replace('#', '').slice(4, 6), 16)
  });
  const pc = p(primary); const bc = p(base);
  const r = Math.round(bc.r * (1 - ratio) + pc.r * ratio);
  const g = Math.round(bc.g * (1 - ratio) + pc.g * ratio);
  const b = Math.round(bc.b * (1 - ratio) + pc.b * ratio);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
};

const PRESET_COLORS = [
  { label: 'Ocean Blue', value: '#1677ff' },
  { label: 'Emerald', value: '#10b981' },
  { label: 'Violet', value: '#7c3aed' },
  { label: 'Rose', value: '#e11d48' },
  { label: 'Amber', value: '#d97706' },
  { label: 'Teal', value: '#0891b2' },
  { label: 'Slate', value: '#475569' }
];

const DEFAULT_PALETTE = {
  primaryColor: '#1677ff',
  darkPrimaryColor: '#38bdf8',
  darkSurfaceColor: '#18191a',
  borderRadius: 6
};

const save = (data) => secureStorage.setItem(STORAGE_KEY, data).catch(() => {});

export function ThemeProvider({ children }) {
  const [mode, setMode] = useState('light');
  const [palette, setPalette] = useState(DEFAULT_PALETTE);

  const isDark = mode === 'dark';

  useEffect(() => {
    let mounted = true;
    migrateVisibleStorage()
      .then(async () => {
        const saved = await secureStorage.getItem(STORAGE_KEY);
        if (saved) return saved;
        const legacy = await secureStorage.getItem(`legacy.local.${STORAGE_KEY}`);
        if (!legacy) return null;
        try { return JSON.parse(legacy); } catch { return null; }
      })
      .then((saved) => {
        if (!mounted || !saved) return;
        setMode(saved.mode === 'dark' ? 'dark' : 'light');
        setPalette({ ...DEFAULT_PALETTE, ...(saved.palette || {}) });
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', mode);
    document.body.classList.toggle('theme-dark', isDark);
    const activePrimary = isDark ? (palette.darkPrimaryColor || palette.primaryColor) : palette.primaryColor;
    const darkSurface = palette.darkSurfaceColor || DEFAULT_PALETTE.darkSurfaceColor;
    // Inject CSS vars so header/sider/borders can react to primary color
    const siderBg = isDark
      ? mixWithBase(activePrimary, darkSurface, 0.18)
      : mixWithBase(activePrimary, '#0d1520', 0.22);
    const headerBg = isDark
      ? mixWithBase(activePrimary, '#242526', 0.12)
      : mixWithBase(activePrimary, '#ffffff', 0.08);
    document.documentElement.style.setProperty('--primary-color', activePrimary);
    document.documentElement.style.setProperty('--primary-rgb', hexToRgb(activePrimary));
    document.documentElement.style.setProperty('--dark-surface-color', darkSurface);
    document.documentElement.style.setProperty('--sider-bg', siderBg);
    document.documentElement.style.setProperty('--header-bg', headerBg);
  }, [mode, isDark, palette.primaryColor, palette.darkPrimaryColor, palette.darkSurfaceColor]);

  const toggleMode = useCallback(() => {
    setMode((prev) => {
      const next = prev === 'light' ? 'dark' : 'light';
      setPalette((p) => {
        save({ mode: next, palette: p });
        return p;
      });
      return next;
    });
  }, []);

  // Apply mode + palette atomically (used by Settings "Save Changes")
  const applySettings = useCallback((newMode, newPalette) => {
    setMode(newMode);
    setPalette(newPalette);
    save({ mode: newMode, palette: newPalette });
  }, []);

  const updatePalette = useCallback((updates) => {
    setPalette((prev) => {
      const next = { ...prev, ...updates };
      save({ mode, palette: next });
      return next;
    });
  }, [mode]);

  const resetPalette = useCallback(() => {
    setPalette(DEFAULT_PALETTE);
    save({ mode, palette: DEFAULT_PALETTE });
  }, [mode]);

  const antdTheme = useMemo(() => ({
    algorithm: isDark ? antTheme.darkAlgorithm : antTheme.defaultAlgorithm,
    token: {
      colorPrimary: isDark ? (palette.darkPrimaryColor || palette.primaryColor) : palette.primaryColor,
      borderRadius: palette.borderRadius,
      fontFamily: "'Poppins', system-ui, -apple-system, sans-serif",
      // Base of antd's whole overlay stack. Modals must clear the VERA launcher
      // and panel (z-index 1100), which used to be done by forcing
      // `.ant-modal-wrap` to 1200 in CSS. That lifted the modal but not the
      // popups antd layers relative to it, so every Select / DatePicker opened
      // inside a modal (e.g. Match Receiver's employee list, inline z-index 1150)
      // rendered BEHIND the modal. Raising the base keeps them in step.
      zIndexPopupBase: 1200,
      // Facebook-style dark tokens
      ...(isDark && {
        colorBgBase: palette.darkSurfaceColor || '#18191a',
        colorBgContainer: mixWithBase(palette.darkPrimaryColor || palette.primaryColor, palette.darkSurfaceColor || '#18191a', 0.08),
        colorBgElevated: '#3a3b3c',
        colorBorderSecondary: 'rgba(255,255,255,0.08)',
        colorTextBase: '#e4e6eb',
        colorTextSecondary: '#b0b3b8'
      })
    },
    components: {
      Layout: {
        siderBg: isDark ? mixWithBase(palette.darkPrimaryColor || palette.primaryColor, palette.darkSurfaceColor || '#18191a', 0.18) : mixWithBase(palette.primaryColor, '#0d1520', 0.22),
        triggerBg: isDark
          ? mixWithBase(palette.darkPrimaryColor || palette.primaryColor, palette.darkSurfaceColor || '#18191a', 0.28)
          : mixWithBase(palette.primaryColor, '#0d1520', 0.32),
        headerBg: isDark ? '#242526' : '#ffffff'
      },
      Menu: {
        darkItemBg: 'transparent',
        darkSubMenuItemBg: 'transparent'
      },
      Card: { borderRadiusLG: 8 },
      Button: { borderRadius: 6 }
    }
  }), [isDark, palette]);

  const ctx = useMemo(
    () => ({ mode, isDark, toggleMode, applySettings, palette, updatePalette, resetPalette, PRESET_COLORS }),
    [mode, isDark, toggleMode, applySettings, palette, updatePalette, resetPalette]
  );

  return (
    <ThemeContext.Provider value={ctx}>
      <ConfigProvider theme={antdTheme}>
        {children}
      </ConfigProvider>
    </ThemeContext.Provider>
  );
}

export const useTheme = () => {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
};
