import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

import { createIgnoreMatcher, isHiddenEntry } from "./ignore";
import { toProjectRelative } from "./path";

const EXT_LANGUAGE: Record<string, string> = {
  ".ts": "TypeScript",
  ".tsx": "TypeScript",
  ".js": "JavaScript",
  ".jsx": "JavaScript",
  ".mjs": "JavaScript",
  ".cjs": "JavaScript",
  ".py": "Python",
  ".go": "Go",
  ".rs": "Rust",
  ".java": "Java",
  ".kt": "Kotlin",
  ".rb": "Ruby",
  ".php": "PHP",
  ".cs": "C#",
  ".cpp": "C++",
  ".c": "C",
  ".swift": "Swift",
  ".vue": "Vue",
  ".svelte": "Svelte",
  ".md": "Markdown",
  ".json": "JSON",
  ".yml": "YAML",
  ".yaml": "YAML",
  ".toml": "TOML",
  ".sql": "SQL",
};

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function detectPackageManager(cwd: string): Promise<string | null> {
  if (await exists(join(cwd, "bun.lock"))) return "bun";
  if (await exists(join(cwd, "bun.lockb"))) return "bun";
  if (await exists(join(cwd, "pnpm-lock.yaml"))) return "pnpm";
  if (await exists(join(cwd, "yarn.lock"))) return "yarn";
  if (await exists(join(cwd, "package-lock.json"))) return "npm";
  if (await exists(join(cwd, "Cargo.toml"))) return "cargo";
  if (await exists(join(cwd, "go.mod"))) return "go";
  if (await exists(join(cwd, "pyproject.toml"))) return "python";
  if (await exists(join(cwd, "requirements.txt"))) return "pip";
  return null;
}

async function countLanguages(
  cwd: string,
  root: string,
  ignore: Awaited<ReturnType<typeof createIgnoreMatcher>>,
  budget = 2_000,
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const queue: string[] = [root];
  let seen = 0;

  while (queue.length > 0 && seen < budget) {
    const dir = queue.shift()!;
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (isHiddenEntry(entry) || entry === "node_modules") continue;
      const absolute = join(dir, entry);
      const rel = toProjectRelative(cwd, absolute);
      let info;
      try {
        info = await stat(absolute);
      } catch {
        continue;
      }

      if (info.isDirectory()) {
        if (ignore.isIgnored(rel, true)) continue;
        queue.push(absolute);
        continue;
      }

      if (ignore.isIgnored(rel, false)) continue;
      seen += 1;
      const dot = entry.lastIndexOf(".");
      if (dot === -1) continue;
      const ext = entry.slice(dot).toLowerCase();
      const lang = EXT_LANGUAGE[ext];
      if (!lang) continue;
      counts[lang] = (counts[lang] ?? 0) + 1;
    }
  }

  return counts;
}

export async function inspectProject(params: {
  cwd: string;
  path?: string;
}): Promise<{
  root: string;
  packageManager: string | null;
  languages: Array<{ name: string; files: number }>;
  topLevel: Array<{ name: string; type: "file" | "directory" }>;
  scripts: string[];
  configFiles: string[];
  truncatedScan: boolean;
}> {
  const cwd = params.cwd;
  const targetRel = params.path ?? ".";
  const root = join(cwd, targetRel === "." ? "" : targetRel);
  const ignore = await createIgnoreMatcher(cwd);

  const topLevel: Array<{ name: string; type: "file" | "directory" }> = [];
  try {
    const entries = await readdir(root);
    for (const entry of entries) {
      if (isHiddenEntry(entry) || entry === "node_modules") continue;
      const absolute = join(root, entry);
      const rel = toProjectRelative(cwd, absolute);
      try {
        const info = await stat(absolute);
        if (ignore.isIgnored(rel, info.isDirectory())) continue;
        topLevel.push({
          name: entry,
          type: info.isDirectory() ? "directory" : "file",
        });
      } catch {
        
      }
    }
  } catch {
    
  }

  topLevel.sort((a, b) => {
    if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const languageCounts = await countLanguages(cwd, root, ignore);
  const languages = Object.entries(languageCounts)
    .map(([name, files]) => ({ name, files }))
    .sort((a, b) => b.files - a.files)
    .slice(0, 12);

  let scripts: string[] = [];
  try {
    const pkg = JSON.parse(await Bun.file(join(cwd, "package.json")).text()) as {
      scripts?: Record<string, string>;
    };
    scripts = Object.keys(pkg.scripts ?? {}).sort();
  } catch {
    scripts = [];
  }

  const configCandidates = [
    "package.json",
    "tsconfig.json",
    "bunfig.toml",
    "Cargo.toml",
    "go.mod",
    "pyproject.toml",
    "requirements.txt",
    "Dockerfile",
    ".gitignore",
    "README.md",
  ];
  const configFiles: string[] = [];
  for (const name of configCandidates) {
    if (await exists(join(cwd, name))) configFiles.push(name);
  }

  const packageManager = await detectPackageManager(cwd);
  const scanned = Object.values(languageCounts).reduce((a, b) => a + b, 0);

  return {
    root: targetRel,
    packageManager,
    languages,
    topLevel: topLevel.slice(0, 40),
    scripts,
    configFiles,
    truncatedScan: scanned >= 2_000,
  };
}
