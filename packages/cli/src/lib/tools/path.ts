import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

export type ResolvedPath = {
  cwd: string;
  resolved: string;
  relativePath: string;
};

function assertInside(cwd: string, candidate: string): void {
  const rel = relative(cwd, candidate);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error("Path is outside the project directory");
  }
}

export function resolveInsideCwd(
  inputPath: string,
  cwd: string = process.cwd(),
): ResolvedPath {
  const cwdReal = (() => {
    try {
      return realpathSync(cwd);
    } catch {
      return resolve(cwd);
    }
  })();

  const resolved = resolve(cwdReal, inputPath);
  assertInside(cwdReal, resolved);

  try {
    const st = lstatSync(resolved);
    if (st.isSymbolicLink()) {
      const real = realpathSync(resolved);
      assertInside(cwdReal, real);
      return {
        cwd: cwdReal,
        resolved: real,
        relativePath: relative(cwdReal, real) || ".",
      };
    }
  } catch {
    
    let parent = resolve(resolved, "..");
    while (parent.startsWith(cwdReal)) {
      try {
        const parentReal = realpathSync(parent);
        assertInside(cwdReal, parentReal);
        const leaf = relative(parent, resolved);
        const rewritten = resolve(parentReal, leaf);
        assertInside(cwdReal, rewritten);
        return {
          cwd: cwdReal,
          resolved: rewritten,
          relativePath: relative(cwdReal, rewritten) || ".",
        };
      } catch {
        const next = resolve(parent, "..");
        if (next === parent) break;
        parent = next;
      }
    }
  }

  return {
    cwd: cwdReal,
    resolved,
    relativePath: relative(cwdReal, resolved) || ".",
  };
}

export function toProjectRelative(cwd: string, absolutePath: string): string {
  return relative(cwd, absolutePath) || ".";
}
