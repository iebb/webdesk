// After editing public/icon.svg or public/favicon.svg, run node dev/icons.mjs with Inkscape 1.x installed.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const file = (name) => new URL('../' + name, import.meta.url);
const icon = readFileSync(file('public/icon.svg'), 'utf8');
const favicon = readFileSync(file('public/favicon.svg'), 'utf8');

// The OS rounds the corners. Fit the ghost and pointer inside Android's 80% safe circle.
const square = icon.replace(' rx="56"', '');
const maskable = square
  .replace('viewBox="0 0 256 256"', 'viewBox="-32 -32 320 320"')
  .replace('<rect width="256" height="256"', '<rect x="-32" y="-32" width="320" height="320"');
writeFileSync(file('public/maskable.svg'), maskable);

function png(svg, size, name) {
  const bytes = execFileSync('inkscape', ['--pipe', '--export-type=png', '--export-width=' + size, '--export-filename=-'], { input: svg });
  writeFileSync(file('public/' + name + '.png'), bytes);
}
png(favicon, 32, 'favicon-32');
png(icon, 192, 'icon-192');
png(icon, 512, 'icon-512');
png(square, 180, 'apple-touch-icon');
png(maskable, 512, 'maskable-512');

// Keep the wordmarks self-contained so they also work as standalone images.
const mark = icon.trim().replace('<svg ', '<svg x="0" y="4" width="64" height="64" ').replace(/^/gm, '  ');
for (const [mode, ink, accent] of [['light', '#121620', '#087b83'], ['dark', '#e9edf5', '#25e5c3']]) {
  writeFileSync(file('docs/logo-' + mode + '.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 330 72" width="330" height="72">
${mark}
  <text x="80" y="46" font-family="'Google Sans', 'Product Sans', 'Helvetica Neue', Arial, sans-serif" font-size="38" font-weight="700" letter-spacing="-1" fill="${ink}">web<tspan fill="${accent}">desk</tspan></text>
</svg>
`);
}
