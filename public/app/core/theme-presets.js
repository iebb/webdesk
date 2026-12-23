// The built-in themes. Their names are translated (theme.<id>); users copy one to make their own.
const P = (id, base, colors, extra = {}) => ({ id, name: id, base, colors, font: 'sans', round: 1, backdrop: 'none', glass: false, glow: false, style: 'modern', builtin: true, ...extra });

const GREEN = ['#0a140b', '#3fbf4f', '#39ff6a', '#a8ff60', '#2fbf8a', '#7dffb0', '#5effc8', '#b6ffb8', '#1f4a24', '#5fdf6f', '#7aff9a', '#d4ff8a', '#4fdfaa', '#a6ffcc', '#8affdc', '#eaffea'];
const AMBER = ['#160e06', '#ff7a1a', '#ffb000', '#ffd166', '#e09a3e', '#ffa45c', '#ffc87a', '#ffd59a', '#4a3014', '#ff9440', '#ffc233', '#ffe08a', '#f0b060', '#ffbd80', '#ffd89e', '#fff1d6'];

export const PRESETS = [
  // classics
  P('dark', 'dark', { bg: '#0b0d12', bg2: '#11141b', panel: '#161a23', panel2: '#1c212c', line: '#262c39', line2: '#323a4b', ink: '#e9edf5', ink2: '#b4bccb', muted: '#8a93a6', accent: '#22c993', accent2: '#3b82f6', accentInk: '#04130d' }),
  P('light', 'light', { bg: '#f3f5f9', bg2: '#eceff5', panel: '#ffffff', panel2: '#f7f8fb', line: '#e2e6ee', line2: '#d3d9e4', ink: '#121620', ink2: '#3c4556', muted: '#5a6374', accent: '#10a877', accent2: '#3b82f6', accentInk: '#ffffff' }),
  P('midnight', 'dark', { bg: '#070b18', bg2: '#0c1224', panel: '#111a33', panel2: '#16213f', line: '#1f2c50', line2: '#2a3a66', ink: '#e6ecff', ink2: '#aab6dc', muted: '#8390b8', accent: '#6c8cff', accent2: '#a78bfa', accentInk: '#ffffff' }),
  P('nord', 'dark', { bg: '#2e3440', bg2: '#323946', panel: '#3b4252', panel2: '#434c5e', line: '#4c566a', line2: '#566176', ink: '#eceff4', ink2: '#d8dee9', muted: '#b4bdce', accent: '#88c0d0', accent2: '#81a1c1', accentInk: '#1f2530', danger: '#bf616a', warn: '#ebcb8b' }),
  P('paper', 'light', { bg: '#f6f1e7', bg2: '#efe8da', panel: '#fbf8f1', panel2: '#f3ecdf', line: '#e3d9c6', line2: '#d6cab3', ink: '#2b2620', ink2: '#554c40', muted: '#6b6152', accent: '#b5651d', accent2: '#7a5c3a', accentInk: '#ffffff' }),
  P('contrast', 'dark', { bg: '#000000', bg2: '#000000', panel: '#0a0a0a', panel2: '#141414', line: '#5a5a5a', line2: '#8a8a8a', ink: '#ffffff', ink2: '#f0f0f0', muted: '#c8c8c8', accent: '#ffd400', accent2: '#4cc3ff', accentInk: '#000000', danger: '#ff6b6b' }),
  // creative
  P('mint', 'dark', { bg: '#0b132a', bg2: '#101c3a', panel: '#152340', panel2: '#1b2d4d', line: '#2d4260', line2: '#435b79', ink: '#f5f9ff', ink2: '#d2e0f4', muted: '#a4b8d4', accent: '#25e5c3', accent2: '#ffab94', accentInk: '#081931', danger: '#ff9093', warn: '#ffcf89' }, { font: 'rounded', round: 1.25, backdrop: 'glow' }), // matches the app icon
  P('synthwave', 'dark', { bg: '#140a26', panel: '#1e1036', line: '#3a1f5c', ink: '#fbe9ff', muted: '#b9a2d4', accent: '#ff3ea5', accent2: '#2de2e6', warn: '#ffd319' }, { backdrop: 'neon', glow: true }),
  P('phosphor', 'dark', { bg: '#050a05', panel: '#0a140b', line: '#16331a', ink: '#b6ffb8', muted: '#5fbf6a', accent: '#39ff6a', accent2: '#7dffb0', danger: '#ff5f4f', warn: '#e8ff59' }, { font: 'mono', round: 0.25, backdrop: 'crt', glow: true, ansi: GREEN }),
  P('amber', 'dark', { bg: '#0d0804', panel: '#160e06', line: '#3a250f', ink: '#ffd59a', muted: '#c4924a', accent: '#ffb000', accent2: '#ff7a1a', danger: '#ff5a36', warn: '#ffd166' }, { font: 'mono', round: 0.25, backdrop: 'crt', glow: true, ansi: AMBER }),
  P('aurora', 'dark', { bg: '#070912', panel: '#0f1322', line: '#20263d', ink: '#eef1ff', muted: '#8d93b3', accent: '#7cf3c4', accent2: '#b07cff' }, { backdrop: 'aurora', glass: true }),
  P('ocean', 'dark', { bg: '#04121c', panel: '#082030', line: '#12354a', ink: '#dff3ff', muted: '#7fa5ba', accent: '#1fc7d4', accent2: '#4c8dff' }, { backdrop: 'glow', glass: true, round: 1.3 }),
  P('forest', 'dark', { bg: '#0c140f', panel: '#132019', line: '#22382a', ink: '#e3efe5', muted: '#8fa897', accent: '#7ccf6a', accent2: '#d9b45a' }, { backdrop: 'glow', font: 'rounded' }),
  P('sunset', 'dark', { bg: '#1a0f14', panel: '#24141c', line: '#3e2330', ink: '#ffe9e0', muted: '#c49a92', accent: '#ff8a4c', accent2: '#ff4f7b' }, { backdrop: 'sunset' }),
  P('nightshade', 'dark', { bg: '#1e1f29', panel: '#282a36', line: '#44475a', ink: '#f8f8f2', muted: '#a0a6c4', accent: '#bd93f9', accent2: '#ff79c6', danger: '#ff5555', warn: '#f1fa8c' }, { backdrop: 'stars' }),
  P('blueprint', 'dark', { bg: '#0b2a4a', panel: '#0f345a', line: '#2d5c8a', ink: '#e8f3ff', muted: '#9cc0e4', accent: '#ffd23f', accent2: '#8fd3ff' }, { font: 'mono', round: 0.2, backdrop: 'grid' }),
  P('sakura', 'light', { bg: '#fff5f8', panel: '#ffffff', line: '#f6d6e1', ink: '#3a2330', muted: '#8a6576', accent: '#d63c72', accent2: '#9b6bd8' }, { font: 'rounded', round: 1.5, backdrop: 'glow' }),
  P('latte', 'light', { bg: '#f5efe6', panel: '#fffaf3', line: '#e6d8c6', ink: '#3b2a1e', muted: '#7d6654', accent: '#8b5a2b', accent2: '#c07f4a' }, { font: 'rounded', backdrop: 'dots' }),
  P('glacier', 'light', { bg: '#eef6fb', panel: '#ffffff', line: '#d3e5f0', ink: '#0f2233', muted: '#56707f', accent: '#1580c4', accent2: '#6c5ce7' }, { backdrop: 'aurora', glass: true, round: 1.3 }),
  // retro: whole-window styles (css/styles.css)
  P('classic98', 'light', { bg: '#008080', panel: '#c0c0c0', panel2: '#d4d0c8', line: '#808080', line2: '#404040', ink: '#000000', ink2: '#202020', muted: '#404040', accent: '#000080', accent2: '#1084d0', accentInk: '#ffffff', danger: '#a00000', warn: '#806000' }, { style: 'win98', font: 'classic', round: 0 }),
  P('luna', 'light', { bg: '#3a6ea5', panel: '#ece9d8', panel2: '#f4f3ee', line: '#aca899', ink: '#000000', ink2: '#222222', muted: '#555555', accent: '#0054e3', accent2: '#2b8ef7', accentInk: '#ffffff', danger: '#c0262d', warn: '#8a5a00' }, { style: 'winxp', font: 'classic', round: 0.5, backdrop: 'bliss' }),
  P('platinum', 'light', { bg: '#66669a', panel: '#dddddd', panel2: '#eeeeee', line: '#888888', line2: '#555555', ink: '#000000', ink2: '#222222', muted: '#4a4a4a', accent: '#ccccff', accent2: '#8888cc', accentInk: '#000000', danger: '#b00000', warn: '#7a5200' }, { style: 'platinum', font: 'chicago', round: 0.4 }),
  P('aqua', 'light', { bg: '#dcdcdc', panel: '#ececec', panel2: '#f6f6f6', line: '#a5a5a5', line2: '#7d7d7d', ink: '#000000', ink2: '#222222', muted: '#4f4f4f', accent: '#2f80e0', accent2: '#7cbcff', accentInk: '#ffffff', danger: '#c4271f', warn: '#8a5a00' }, { style: 'aqua', font: 'grande', round: 1, backdrop: 'pinstripe' }),
  P('aero7', 'light', { bg: '#1b5fae', panel: '#ffffff', panel2: '#f3f7fb', line: '#a9b8cc', line2: '#7a8ca5', ink: '#000000', ink2: '#1e1e1e', muted: '#4c5a6c', accent: '#2f7fd8', accent2: '#79c2ff', accentInk: '#ffffff', danger: '#c42b1c', warn: '#8a5a00' }, { style: 'aero', font: 'segoe', round: 0.6, backdrop: 'harmony' }),
  P('newsprint', 'light', { bg: '#f4f4f2', panel: '#ffffff', line: '#d8d8d4', ink: '#111111', muted: '#5e5e5a', accent: '#111111', accent2: '#8a1c1c' }, { font: 'serif', round: 0 }),
];
export const presetById = (id) => PRESETS.find((p) => p.id === id) || null;
