// Color themes.

export const THEMES = [
  ['system', 'System', '#1c212c', '#f3f5f9', '#22c993'], ['light', 'Light', '#ffffff', '#f3f5f9', '#10a877'], ['dark', 'Dark', '#161a23', '#0b0d12', '#22c993'],
  ['midnight', 'Midnight', '#111a33', '#070b18', '#6c8cff'], ['nord', 'Nord', '#3b4252', '#2e3440', '#88c0d0'], ['paper', 'Paper', '#fbf8f1', '#f6f1e7', '#b5651d'], ['contrast', 'High contrast', '#0a0a0a', '#000000', '#ffd400'],
];
export function applyTheme(theme) {
  if (!theme || theme === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = theme;
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', bg || '#0b0d12');
}
