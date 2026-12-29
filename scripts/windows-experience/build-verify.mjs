import { buildSync } from 'esbuild';
export function buildBrowserTool(outfile) {
  return buildSync({
    entryPoints: ['scripts/windows-experience/browser-tool.mjs'],
    outfile,
    nodePaths: ['render-service/node_modules'],
    platform: 'node',
    format: 'esm',
    target: 'node22',
    bundle: true,
    metafile: true,
    minify: true,
    legalComments: 'eof',
    define: { 'process.env.NODE_ENV': '"production"' },
    banner: {
      js: "import {createRequire as nodeRequire} from 'node:module'; const require=nodeRequire(import.meta.url);",
    },
  });
}

export function buildVerifier(outfile) {
  return buildSync({
    entryPoints: ['scripts/windows-experience/verify.mjs'],
    outfile,
    nodePaths: ['render-service/node_modules'],
    platform: 'node',
    format: 'esm',
    target: 'node22',
    bundle: true,
    metafile: true,
    minify: true,
    legalComments: 'eof',
    define: { 'process.env.NODE_ENV': '"production"' },
    banner: {
      js: "import {createRequire as nodeRequire} from 'node:module'; const require=nodeRequire(import.meta.url);",
    },
  });
}
