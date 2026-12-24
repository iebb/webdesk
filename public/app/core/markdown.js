// Minimal, safe Markdown for what agents write: paragraphs, lists, headings, fenced and inline code, bold and
// links. Builds DOM, never innerHTML.
import { h } from './dom.js';

const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
function inline(text) {
  return text.split(INLINE).map((s, i) => {
    if (i % 2 === 0) return s;
    if (s[0] === '`') return h('code', {}, s.slice(1, -1));
    if (s[0] === '*') return h('b', {}, s.slice(2, -2));
    const [, label, href] = /\[([^\]]+)\]\(([^)]+)\)/.exec(s);
    return h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label);
  });
}
const ITEM = /^\s*(?:([-*•])|\d{1,3}[.)])\s+(.*)$/, HEADING = /^#{1,6}\s+(.*)$/;

export function md(text) {
  const out = h('div', { class: 'md' });
  const parts = String(text).split(/```(\w*)\n?([\s\S]*?)(?:```|$)/g);
  for (let i = 0; i < parts.length; i += 3) {
    let para = [], list = null;
    const flush = () => { if (para.length) out.append(h('p', {}, inline(para.join('\n')))); para = []; };
    for (const line of parts[i].split('\n')) {
      const item = ITEM.exec(line), head = HEADING.exec(line);
      if (!line.trim()) { flush(); continue; } // a blank line between items doesn't end the list
      if (item) {
        flush();
        const tag = item[1] ? 'ul' : 'ol';
        if (list?.localName !== tag) out.append(list = h(tag));
        list.append(h('li', {}, inline(item[2])));
      } else if (list?.lastChild && /^\s{2,}\S/.test(line) && !para.length) list.lastChild.append('\n', ...inline(line.trim())); // the item goes on
      else { list = null; if (head) { flush(); out.append(h('p', {}, h('b', {}, inline(head[1])))); } else para.push(line); }
    }
    flush();
    if (parts[i + 2] !== undefined) out.append(h('pre', {}, h('code', {}, parts[i + 2].replace(/\n$/, ''))));
  }
  return out;
}
