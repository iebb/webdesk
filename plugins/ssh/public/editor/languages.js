// File name -> CodeMirror mode, and indentation detection.
import { t as tr } from '/i18n/index.js';

const LANGS = [
  [/\.(m?js|cjs|jsx)$/i, 'javascript', 'JavaScript'],
  [/\.(ts|tsx|mts|cts)$/i, { name: 'javascript', typescript: true }, 'TypeScript'],
  [/\.(json|jsonc|json5|webmanifest|map)$|^\.(babelrc|eslintrc|prettierrc)$/i, { name: 'javascript', json: true }, 'JSON'],
  [/\.(py|pyw|pyi)$|^(SConstruct|SConscript)$/i, 'python', 'Python'],
  [/\.go$/i, 'go', 'Go'], [/\.rs$/i, 'rust', 'Rust'],
  [/\.(sh|bash|zsh|ksh|bats)$|^\.?(bashrc|zshrc|profile|bash_profile|bash_aliases|zprofile|envrc)$|^PKGBUILD$/i, 'shell', 'Shell'],
  [/\.(ya?ml)$|^\.clang-format$/i, 'yaml', 'YAML'], [/\.(md|markdown|mdx)$/i, 'markdown', 'Markdown'],
  [/\.css$/i, 'css', 'CSS'], [/\.scss$/i, 'text/x-scss', 'SCSS'], [/\.less$/i, 'text/x-less', 'Less'],
  [/\.(html?|vue|svelte)$/i, 'htmlmixed', 'HTML'], [/\.(xml|svg|xsd|xsl|xslt|plist|csproj|props)$/i, 'xml', 'XML'],
  [/\.sql$/i, 'text/x-sql', 'SQL'], [/^(Dockerfile|Containerfile)(\..+)?$|\.dockerfile$/i, 'dockerfile', 'Dockerfile'],
  [/\.toml$|^Cargo\.lock$|^Pipfile$/i, 'toml', 'TOML'],
  [/\.(c|h)$/i, 'text/x-csrc', 'C'], [/\.(cc|cpp|cxx|hpp|hh|hxx|ino)$/i, 'text/x-c++src', 'C++'], [/\.java$/i, 'text/x-java', 'Java'],
  [/\.cs$/i, 'text/x-csharp', 'C#'], [/\.(kt|kts)$/i, 'text/x-kotlin', 'Kotlin'], [/\.scala$/i, 'text/x-scala', 'Scala'],
  [/\.(m|mm)$/i, 'text/x-objectivec', 'Objective-C'], [/\.(diff|patch)$/i, 'diff', 'Diff'],
];
export const langFor = (name) => { for (const [re, mode, label] of LANGS) if (re.test(name)) return { mode, label }; return { mode: null, label: tr('ssh.ed.plainText') }; };

export function detectIndent(text) {
  let tabs = 0, two = 0, four = 0, n = 0;
  for (const line of text.split('\n', 1000)) {
    if (line[0] === '\t') { tabs++; continue; }
    const m = /^( +)\S/.exec(line); if (!m) continue;
    n = m[1].length; if (n % 4 === 0) four++; else if (n % 2 === 0) two++;
  }
  if (tabs > two + four) return { tabs: true, unit: 4 };
  return { tabs: false, unit: two ? 2 : four ? 4 : 2 };
}
