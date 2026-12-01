export interface ThemeTokens {
  page: string;
  panel: string;
  raised: string;
  border: string;
  primary: string;
  highlight: string;
  text: string;
  muted: string;
  critical: string;
  warning: string;
  success: string;
}

export function getThemeTokens(): ThemeTokens {
  const styles =
    typeof window !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  const read = (varName: string, fallback: string) =>
    styles?.getPropertyValue(varName).trim() || fallback;

  return {
    page: read('--color-obsidian-page', '#050507'),
    panel: read('--color-obsidian-panel', '#0B0D12'),
    raised: read('--color-obsidian-raised', '#161922'),
    border: read('--color-obsidian-border', '#333A4D'),
    primary: read('--color-obsidian-primary', '#38BDF8'),
    highlight: read('--color-obsidian-highlight', '#BAE6FD'),
    text: read('--color-obsidian-text', '#F4F5F8'),
    muted: read('--color-obsidian-muted', '#A3ACBE'),
    critical: read('--color-obsidian-critical', '#FF6B6B'),
    warning: read('--color-obsidian-warning', '#FBBF24'),
    success: read('--color-obsidian-success', '#4ADE80'),
  };
}

export function hexToRgbTuple(colorStr: string): [number, number, number] {
  const trimmed = colorStr.trim();
  const rgbMatch = trimmed.match(/rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  }
  const clean = trimmed.replace('#', '');
  if (clean.length !== 6) return [5, 5, 7];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [Number.isNaN(r) ? 5 : r, Number.isNaN(g) ? 5 : g, Number.isNaN(b) ? 7 : b];
}
