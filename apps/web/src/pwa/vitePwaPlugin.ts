import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { buildServiceWorkerSource } from "#/pwa/swSource.ts";

export interface PrecacheEntry {
  readonly url: string;
  readonly content: Uint8Array | string;
}

const EXCLUDED_FILES = new Set(["sw.js", ".DS_Store"]);
const EXCLUDED_EXTENSIONS = new Set([".map", ".br", ".gz"]);

const walkDirectory = (
  rootDir: string,
  currentDir: string,
  entries: Array<{ readonly url: string; readonly content: Uint8Array }>,
): void => {
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const { name } = entry;
    if (EXCLUDED_FILES.has(name) || EXCLUDED_EXTENSIONS.has(path.extname(name))) {
      continue;
    }
    const fullPath = path.join(currentDir, name);
    if (entry.isDirectory()) {
      walkDirectory(rootDir, fullPath, entries);
    } else if (entry.isFile()) {
      const relative = path.relative(rootDir, fullPath).split(path.sep).join("/");
      entries.push({ url: `/${relative}`, content: readFileSync(fullPath) });
    }
  }
};

export const collectDirectoryFiles = (
  dir: string,
): readonly { readonly url: string; readonly content: Uint8Array }[] => {
  const entries: Array<{ readonly url: string; readonly content: Uint8Array }> = [];
  if (!dir) {
    return entries;
  }
  try {
    if (!statSync(dir).isDirectory()) {
      return entries;
    }
  } catch {
    return entries;
  }
  walkDirectory(dir, dir, entries);
  return entries;
};

export const collectPublicFiles = collectDirectoryFiles;

export const computeCacheVersion = (entries: readonly PrecacheEntry[]): string => {
  const hash = createHash("sha256");
  const sorted = [...entries].sort((a, b) => a.url.localeCompare(b.url));
  for (const entry of sorted) {
    hash.update(entry.url);
    hash.update("\0");
    hash.update(entry.content);
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 12);
};

export const writeServiceWorkerForOutDir = (outDir: string): string | null => {
  const indexPath = path.join(outDir, "index.html");
  if (!existsSync(indexPath)) {
    return null;
  }
  const entries = collectDirectoryFiles(outDir);
  const version = computeCacheVersion(entries);
  const precacheUrls = entries.map((e) => e.url);
  const source = buildServiceWorkerSource({ version, precacheUrls });
  writeFileSync(path.join(outDir, "sw.js"), source, "utf8");
  return source;
};

export const pwaServiceWorkerPlugin = (): Plugin => {
  let outDir = "";
  let isSsr = false;

  return {
    name: "jgexpenses-pwa-sw",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      isSsr = Boolean(config.build.ssr);
    },
    closeBundle() {
      if (isSsr || process.env.STORYBOOK === "true") {
        return;
      }
      writeServiceWorkerForOutDir(outDir);
    },
  };
};
