/**
 * Copy browser-ready ES modules of the runtime libraries from node_modules
 * into vendor/, so the game runs as plain static files (no bundler) on
 * GitHub Pages / itch.io. The game imports them by relative path
 * (e.g. ../../vendor/planck.mjs), which also works inside Web Workers.
 *
 * Run after installing/upgrading a library:  npm install && npm run vendor
 */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('..', import.meta.url);
const nm = (p) => new URL(`node_modules/${p}`, root);
const vendor = (p) => new URL(`vendor/${p}`, root);

await mkdir(vendor('robust-predicates/esm/'), { recursive: true });
await mkdir(vendor('licenses/'), { recursive: true });

// Planck.js (physics)
await copyFile(nm('planck/dist/planck.mjs'), vendor('planck.mjs'));
await copyFile(nm('planck/LICENSE.txt'), vendor('LICENSE.txt'));

// polygon-clipping (boolean union) + its two dependencies
// Its two dependencies are imported by relative path, so the vendored files
// work without an import map (Web Workers can't use one).
const clipping = (await readFile(nm('polygon-clipping/dist/polygon-clipping.esm.js'), 'utf8'))
  .replace("from 'splaytree'", "from './splaytree.mjs'")
  .replace("from 'robust-predicates'", "from './robust-predicates/index.js'");
await writeFile(vendor('polygon-clipping.mjs'), clipping);
await copyFile(nm('polygon-clipping/LICENSE.md'), vendor('licenses/polygon-clipping.txt'));
await copyFile(nm('splaytree/dist/splaytree.js'), vendor('splaytree.mjs'));
// splaytree ships no license file; its package.json declares MIT.
await writeFile(vendor('licenses/splaytree.txt'), 'splaytree by Alexander Milevski, MIT License (per its package.json).\n');
await copyFile(nm('robust-predicates/index.js'), vendor('robust-predicates/index.js'));
for (const f of ['orient2d.js', 'orient3d.js', 'incircle.js', 'insphere.js', 'util.js']) {
  await copyFile(nm(`robust-predicates/esm/${f}`), vendor(`robust-predicates/esm/${f}`));
}
await copyFile(nm('robust-predicates/LICENSE'), vendor('licenses/robust-predicates.txt'));

// poly-decomp (convex decomposition) ships only CommonJS: wrap it as an ES module.
const decompSrc = await readFile(nm('poly-decomp/src/index.js'), 'utf8');
await writeFile(
  vendor('poly-decomp.mjs'),
  `// poly-decomp ${JSON.parse(await readFile(nm('poly-decomp/package.json'), 'utf8')).version} (MIT), wrapped as an ES module by tools/vendor.mjs\n` +
    `const module = { exports: {} };\n${decompSrc}\nexport default module.exports;\n`,
);
await copyFile(nm('poly-decomp/LICENSE'), vendor('licenses/poly-decomp.txt'));

// lz-string (level share codes) ships CommonJS: wrap it as an ES module.
const lzSrc = await readFile(nm('lz-string/libs/lz-string.js'), 'utf8');
await writeFile(
  vendor('lz-string.mjs'),
  `// lz-string 1.5.0 (MIT), wrapped as an ES module by tools/vendor.mjs\nconst module = { exports: {} };\n${lzSrc}\nexport default module.exports;\n`,
);
await copyFile(nm('lz-string/LICENSE'), vendor('licenses/lz-string.txt'));

// Colyseus browser SDK (parties): a UMD bundle that defines globalThis.Colyseus
// when loaded with a <script> tag (src/party/net.js loads it on demand).
await copyFile(nm('@colyseus/sdk/dist/colyseus.js'), vendor('colyseus.js'));
await copyFile(nm('@colyseus/sdk/LICENSE'), vendor('licenses/colyseus-sdk.txt'));

// Supabase browser SDK (online levels): a UMD bundle that defines globalThis.supabase
// when loaded with a <script> tag (src/online/supabase.js loads it on demand).
await copyFile(nm('@supabase/supabase-js/dist/umd/supabase.js'), vendor('supabase.js'));
await copyFile(nm('@supabase/supabase-js/LICENSE'), vendor('licenses/supabase-js.txt'));

console.log('Vendored planck, polygon-clipping (+splaytree, robust-predicates), poly-decomp, colyseus SDK, lz-string, supabase-js into vendor/');
