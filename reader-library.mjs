import { promises as fs } from "node:fs";

export const pageOrder = (a, b) => typeof a === "number" && typeof b === "number" ? a - b : typeof a === "number" ? 1 : typeof b === "number" ? -1 : 0;

async function exists(target) {
  try { await fs.access(target); return true; } catch { return false; }
}

async function scanPageFiles(pageDir, pattern, explicitPages = []) {
  const pageFiles = new Map();
  if (pageDir.kind === "file" && await exists(pageDir.path)) {
    const entries = await fs.readdir(pageDir.path, { withFileTypes: true });
    for (const entry of entries) {
      const page = pageFromName(entry.name, pattern);
      if (!entry.isDirectory() && page != null && (!explicitPages.length || explicitPages.includes(page))) {
        pageFiles.set(page, entry.name);
      }
    }
  } else if (pageDir.kind === "url") {
    for (const page of explicitPages) pageFiles.set(page, null);
  }
  return explicitPages.length ? new Map(explicitPages.filter(page => pageFiles.has(page)).map(page => [page, pageFiles.get(page)])) : pageFiles;
}

function normalizePage(value) {
  if (value == null || String(value).trim() === "") return null;
  const text = String(value).trim(), number = Number(text);
  return Number.isSafeInteger(number) ? number : text;
}

function pageFromName(name, pattern) {
  const match = new RegExp(pattern, "i").exec(name);
  return normalizePage(match?.groups?.page ?? match?.[1]);
}

function normalizedVolumes(config, { requirePdf = true } = {}) {
  const volumes = Array.isArray(config.volumes) && config.volumes.length ? config.volumes : [config];
  return volumes.map((volume, index) => {
    const pages = volume.pages && !Array.isArray(volume.pages) ? volume.pages : {};
    const id = String(volume.id ?? config.id ?? index + 1);
    const pattern = pages.pattern ?? volume.pagePattern ?? config.pagePattern;
    const pdf = volume.pdf?.file ?? volume.pdf ?? config.pdf?.file ?? config.pdf;
    const explicitPages = Array.isArray(pages.list) ? pages.list : Array.isArray(volume.pages) ? volume.pages : [];
    if (!pattern) throw new Error(`卷册 ${id} 缺少 pages.pattern/pagePattern`);
    if (requirePdf && !pdf) throw new Error(`卷册 ${id} 缺少 pdf`);
    return {
      id,
      title: String(volume.title ?? config.title ?? `PDF ${id}`),
      shortTitle: String(volume.shortTitle ?? volume.title ?? config.shortTitle ?? config.title ?? id),
      directory: String(pages.directory ?? volume.htmlRoot ?? config.htmlRoot ?? "."),
      pattern: String(pattern), pdf: String(pdf ?? ""),
      pageLabel: String(volume.pageLabel ?? config.pageLabel ?? "{page}"),
      toc: Array.isArray(volume.toc) ? volume.toc : [],
      explicitPages: [...new Set(explicitPages.map(normalizePage).filter(page => page != null))].sort(pageOrder)
    };
  });
}

export { exists, scanPageFiles, normalizePage, normalizedVolumes };
