const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Module } = require('node:module');
const { test } = require('node:test');
const ts = require('typescript');

const project = path.resolve(__dirname, '..');
const sourcePath = path.join(project, 'src/lib/render-math.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
  },
}).outputText;
const loaded = new Module(sourcePath);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
loaded._compile(compiled, sourcePath);
const { renderMathHtml } = loaded.exports;

function stripCode(markdown) {
  return markdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/~~~[\s\S]*?~~~/g, '')
    .replace(/`[^`\n]+`/g, '');
}

/** Match the lecture reader: a display formula starts at a line, inline dollars stay on one line. */
function extractFormulas(markdown) {
  const source = stripCode(markdown);
  const display = [];
  const lines = source.split('\n');
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith('$$')) {
      kept.push(lines[i]);
      continue;
    }
    if (trimmed.endsWith('$$') && trimmed.length > 4) {
      display.push(trimmed.slice(2, -2));
      continue;
    }
    const parts = [];
    const first = trimmed.slice(2).trim();
    if (first) parts.push(first);
    while (++i < lines.length) {
      const current = lines[i].trim();
      if (current.endsWith('$$')) {
        const before = current.slice(0, -2).trim();
        if (before) parts.push(before);
        break;
      }
      parts.push(current);
    }
    display.push(parts.join('\n'));
  }
  const inline = [];
  const inlinePattern = /(?<!\\)\$([^$\n]+?)\$/g;
  let match;
  const prose = kept.join('\n');
  while ((match = inlinePattern.exec(prose))) inline.push(match[1]);
  return { display, inline };
}

function walkMarkdown(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdown(full, files);
    else if (entry.name.endsWith('.md')) files.push(full);
  }
  return files;
}

test('transpose, matrix, and subscripted sum render as KaTeX', () => {
  const transpose = renderMathHtml('R^\\top', false);
  assert.match(transpose, /class="katex"/);
  assert.doesNotMatch(transpose, /→/);
  assert.match(transpose, /⊤/);

  const matrix = renderMathHtml(
    '\\begin{bmatrix} R & p \\\\ 0^\\top & 1 \\end{bmatrix}',
    true
  );
  assert.match(matrix, /mtable/);
  assert.doesNotMatch(matrix, /katex-error/);

  const summed = renderMathHtml('\\sum_{i=0}^{k-1} \\hat{a}_{t+i}', true);
  assert.match(summed, /op-symbol large-op/);
  assert.doesNotMatch(summed, /katex-error/);

  const labeled = renderMathHtml('\\text{轨迹重构}', false);
  assert.match(labeled, /轨迹重构/);
  assert.match(labeled, /cjk_fallback/);
});

test('every lecture formula renders without a KaTeX error', () => {
  const failures = [];
  for (const file of walkMarkdown(path.join(project, 'content'))) {
    const relative = path.relative(project, file);
    const { display, inline } = extractFormulas(fs.readFileSync(file, 'utf8'));
    for (const [displayMode, formulas] of [[true, display], [false, inline]]) {
      formulas.forEach((tex, index) => {
        const html = renderMathHtml(tex, displayMode);
        if (html.includes('katex-error')) {
          failures.push(`${relative} ${displayMode ? 'display' : 'inline'} #${index + 1}: ${tex.trim().slice(0, 180)}`);
        }
      });
    }
  }
  assert.deepEqual(failures, []);
});
