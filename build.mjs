// Packages the tracker for use outside this repo. Two modes, no dependencies:
//
//   node build.mjs [out.html]
//     One self-contained HTML file (CSS and JS inlined), by default
//     dist/playoff-race.html, for any static host.
//
//   node build.mjs --embed <dir>
//     The source files for a host site that has its own page shell and
//     bundler (tlgffl's /playoff-picture/ page): the JS modules and the
//     stylesheet unchanged, plus body.html, the tracker's markup without the
//     <html>/<head>/<body>. The host wraps body.html in
//     <div class="pr embedded" data-hide-managers> and loads app.js.
//
// Each ES module in the single file is wrapped in its own function scope so
// their top-level names can't collide; imports between them are rewired to
// those scopes.

import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const read = p => readFileSync(join(root, p), 'utf8');
const MODULES = ['app', 'bracket', 'config', 'live', 'race', 'sleeper'];

const html = read('index.html');
const kb = s => `${(Buffer.byteLength(s) / 1024).toFixed(0)} KB`;

if (process.argv[2] === '--embed') {
  const dir = process.argv[3];
  if (!dir) throw new Error('usage: node build.mjs --embed <dir>');
  embed(resolve(dir));
} else {
  single(resolve(process.argv[2] || join(root, 'dist', 'playoff-race.html')));
}

function embed(dir) {
  mkdirSync(dir, { recursive: true });
  for (const m of MODULES) copyFileSync(join(root, 'js', `${m}.js`), join(dir, `${m}.js`));
  copyFileSync(join(root, 'css', 'style.css'), join(dir, 'style.css'));
  // Everything inside <body>, minus the script tag the host replaces with its own.
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/)?.[1];
  if (!body) throw new Error('index.html has no <body>');
  const markup = body.replace(/\s*<script type="module" src="js\/app\.js"><\/script>\s*/, '\n');
  if (/<script/i.test(markup)) throw new Error('index.html has a script build.mjs does not know about');
  writeFileSync(join(dir, 'body.html'), `${markup.trim()}\n`);
  writeFileSync(join(dir, 'README.md'), `# Playoff race tracker (generated)

Don't edit these files here: they are copied from
[shahazmat/fantasy-playoffs](https://github.com/shahazmat/fantasy-playoffs)
by \`node build.mjs --embed\`, and a sync there overwrites them. Change the
tracker in that repo instead.

- \`app.js\` and the modules it imports: the tracker, loaded by the page as an island.
- \`style.css\`: its styles, every rule scoped under \`.pr\`.
- \`body.html\`: its markup, which the page wraps in \`<div class="pr embedded" data-hide-managers>\`.
  \`data-hide-managers\` keeps Sleeper display names and avatars off the page; only team names show.
`);
  console.log(`Wrote the embeddable tracker to ${dir}`);
}

function single(out) {
  const IMPORT_RE = /^import\s*\{([^}]*)\}\s*from\s*['"]\.\/([\w-]+)\.js['"];?\s*$/gm;
  const EXPORT_RE = /^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([\w$]+)/gm;
  const modules = new Map(); // name -> bundled source, in dependency order

  const bundle = name => {
    if (modules.has(name)) return;
    modules.set(name, null); // reserve slot; guards against import cycles
    let src = read(`js/${name}.js`);
    const deps = [];
    src = src.replace(IMPORT_RE, (_, names, dep) => {
      deps.push(dep);
      const binds = names.split(',').map(s => s.trim()).filter(Boolean)
        .map(s => s.replace(/\s+as\s+/, ': '));
      return `const { ${binds.join(', ')} } = __mod_${dep};`;
    });
    if (/^\s*(import|export)\b/m.test(src.replace(EXPORT_RE, ''))) {
      throw new Error(`js/${name}.js uses an import/export form build.mjs doesn't handle`);
    }
    const exported = [...src.matchAll(EXPORT_RE)].map(m => m[1]);
    src = src.replace(/^export\s+/gm, '');
    deps.forEach(bundle);
    modules.delete(name); // re-insert after its deps
    modules.set(name, `const __mod_${name} = (() => {\n${src}\nreturn { ${exported.join(', ')} };\n})();`);
  };

  bundle('app');
  const js = [...modules.values()].join('\n\n').replace(/<\/script/gi, '<\\/script');
  const css = read('css/style.css').replace(/<\/style/gi, '<\\/style');

  let page = html;
  const swap = (from, to) => {
    if (!page.includes(from)) throw new Error(`index.html no longer contains: ${from}`);
    page = page.replace(from, () => to);
  };
  swap('<link rel="stylesheet" href="css/style.css">', `<style>\n${css}\n</style>`);
  swap('<script type="module" src="js/app.js"></script>', `<script type="module">\n${js}\n</script>`);

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, page);
  console.log(`Wrote ${out} (${kb(page)})`);
}
