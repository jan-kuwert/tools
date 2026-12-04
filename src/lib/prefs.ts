import type { RatioId, SizeId } from './editor';

// Preferences only. Never store documents, filenames or consent here.
const KEY = 'tools:prefs';

export interface Prefs {
  theme?: 'system' | 'light' | 'dark';
  imageFormat?: 'image/jpeg' | 'image/png' | 'image/webp';
  imageQuality?: number;
  editorRatio?: RatioId;
  editorSize?: SizeId;
  /** Resizable app panes (sidebars, inspectors), CSS pixels by pane key; see lib/resize.ts. */
  paneSizes?: Record<string, number>;
}

export const loadPrefs = (): Prefs => {
  try {
    const prefs = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) return {};
    if (!['system', 'light', 'dark'].includes(prefs.theme)) delete prefs.theme;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(prefs.imageFormat)) delete prefs.imageFormat;
    if (!Number.isFinite(prefs.imageQuality) || prefs.imageQuality < 1 || prefs.imageQuality > 100) delete prefs.imageQuality;
    for (const key of ['editorRatio', 'editorSize']) {
      if (typeof prefs[key] !== 'string' || !/^[a-z0-9:]+$/.test(prefs[key])) delete prefs[key];
    }
    if (prefs.paneSizes && typeof prefs.paneSizes === 'object' && !Array.isArray(prefs.paneSizes)) {
      prefs.paneSizes = Object.fromEntries(Object.entries(prefs.paneSizes).filter(([, size]) => typeof size === 'number' && Number.isFinite(size) && size > 0));
    } else delete prefs.paneSizes;
    return prefs;
  } catch {
    return {};
  }
};

export const savePrefs = (patch: Prefs): boolean => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...loadPrefs(), ...patch }));
    return true;
  } catch {
    return false;
  }
};

export const resetPrefs = (): boolean => {
  delete document.documentElement.dataset.theme;
  try {
    localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
};

export const applyTheme = (theme: Prefs['theme']): void => {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
};
