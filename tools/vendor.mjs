/**
 * Copy browser-ready ES modules of the runtime libraries from node_modules
 * into vendor/, so the game runs as plain static files (no bundler) on
 * GitHub Pages / itch.io. index.html's import map points the bare names
 * ("planck", "polygon-clipping", ...) at these files.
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
await copyFile(nm('polygon-clipping/dist/polygon-clipping.esm.js'), vendor('polygon-clipping.mjs'));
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

console.log('Vendored planck, polygon-clipping (+splaytree, robust-predicates), poly-decomp into vendor/');
