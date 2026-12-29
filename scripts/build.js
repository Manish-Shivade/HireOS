'use strict';

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const publicDir = path.join(root, 'public');
const distDir = path.join(publicDir, 'dist');

async function build() {
  fs.mkdirSync(distDir, { recursive: true });

  const jsIn = path.join(publicDir, 'app.js');
  const jsOut = path.join(distDir, 'app.min.js');
  const cssIn = path.join(publicDir, 'styles.css');
  const cssOut = path.join(distDir, 'styles.min.css');

  await Promise.all([
    esbuild.build({
      entryPoints: [jsIn],
      outfile: jsOut,
      bundle: true,
      format: 'iife',
      minify: true,
      sourcemap: true,
      target: ['es2022'],
      legalComments: 'none',
    }),
    esbuild.build({
      entryPoints: [cssIn],
      outfile: cssOut,
      bundle: false,
      minify: true,
      sourcemap: true,
      legalComments: 'none',
    }),
  ]);

  const kb = (p) => (fs.statSync(p).size / 1024).toFixed(1);
  console.log(
    `Built public/dist: app.js ${kb(jsIn)}KB -> app.min.js ${kb(jsOut)}KB | styles.css ${kb(cssIn)}KB -> styles.min.css ${kb(cssOut)}KB`
  );
}

build().catch((err) => {
  console.error('Build failed:', err);
  process.exit(1);
});
