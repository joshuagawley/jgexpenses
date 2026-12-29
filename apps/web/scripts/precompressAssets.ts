// Writes .br and .gz copies next to the compressible files in dist/assets for the backend's
// precompressed ServeDir. Runs after `vite build`, so sw.js is already written without them.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const COMPRESSIBLE = /\.(?:css|js|json|svg|wasm)$/;
const assetsDir = path.resolve(import.meta.dirname, "../dist/assets");

for (const name of readdirSync(assetsDir).filter((file) => COMPRESSIBLE.test(file))) {
  const file = path.join(assetsDir, name);
  const content = readFileSync(file);
  writeFileSync(
    `${file}.br`,
    brotliCompressSync(content, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
        [constants.BROTLI_PARAM_SIZE_HINT]: content.length,
      },
    }),
  );
  writeFileSync(`${file}.gz`, gzipSync(content, { level: constants.Z_BEST_COMPRESSION }));
}
