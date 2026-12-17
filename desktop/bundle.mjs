import { build } from 'esbuild';
import { cpSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'build');
const web = path.join(here, '../web/dist');
if (!existsSync(path.join(web, 'index.html'))) throw new Error('Build the website first: npm run build');

rmSync(out, { recursive: true, force: true });
await build({
  entryPoints: [path.join(here, '../server/src/serve.ts')],
  outfile: path.join(out, 'server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: true,
  legalComments: 'none',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
cpSync(path.join(here, '../server/migrations'), path.join(out, 'migrations'), { recursive: true });
cpSync(web, path.join(out, 'web'), { recursive: true });
console.log('bundled');
