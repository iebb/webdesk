// Minimal, safe Markdown. Builds DOM, never innerHTML.
import { h } from './dom.js';

// Minimal, safe Markdown: fenced code, inline code, bold, links, paragraphs. Builds DOM, never innerHTML.
export function md(text) {
  const out = h('div', { class: 'md' });
  const parts = String(text).split(/```(\w*)\n?([\s\S]*?)(?:```|$)/g);
  for (let i = 0; i < parts.length; i += 3) {
    for (const para of parts[i].split(/\n{2,}/)) {
      if (!para.trim()) continue;
      const p = h('p');
      const re = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
      let last = 0, mm;
      const lines = para;
      while ((mm = re.exec(lines))) {
        if (mm.index > last) p.append(lines.slice(last, mm.index));
        const tok = mm[0];
        if (tok.startsWith('`')) p.append(h('code', {}, tok.slice(1, -1)));
        else if (tok.startsWith('**')) p.append(h('b', {}, tok.slice(2, -2)));
        else { const [, label, href] = /\[([^\]]+)\]\(([^)]+)\)/.exec(tok); p.append(h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label)); }
        last = mm.index + tok.length;
      }
      if (last < lines.length) p.append(lines.slice(last));
      out.append(p);
    }
    if (parts[i + 2] !== undefined) out.append(h('pre', {}, h('code', {}, parts[i + 2].replace(/\n$/, ''))));
  }
  return out;
}
