

import { requestUserConfirmation } from "./user-confirm";

const DANGEROUS_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bgit\s+reset\s+--hard\b/i, label: "git reset --hard" },
  { re: /\bgit\s+clean\s+-[a-z]*f/i, label: "git clean -f" },
  { re: /\bgit\s+push\s+[^\n]*--force\b/i, label: "git push --force" },
  { re: /\bgit\s+push\s+[^\n]*-f\b/i, label: "git push -f" },
  { re: /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)\s+(\/|\~|\$HOME|\%USERPROFILE\%)/i, label: "rm -rf on root/home" },
  { re: /\brm\s+-rf\s+\/\s*$/i, label: "rm -rf /" },
  { re: /\bdel\s+\/s\s+\/q\s+[A-Za-z]:\\/i, label: "del /s /q drive root" },
  { re: /\bformat\s+[A-Za-z]:/i, label: "format drive" },
  { re: /\b(rd|rmdir)\s+\/s\s+\/q\s+[A-Za-z]:\\/i, label: "rd /s /q drive root" },
];

export function findDangerousShellPattern(command: string): string | null {
  const normalized = command.replace(/\s+/g, " ").trim();
  for (const pattern of DANGEROUS_PATTERNS) {
    if (pattern.re.test(normalized)) {
      return pattern.label;
    }
  }
  return null;
}


export function assertShellAllowed(params: {
  command: string;
  allowDangerous?: boolean;
}): void {
  const hit = findDangerousShellPattern(params.command);
  if (!hit) return;
  if (params.allowDangerous === true) return;
  throw new Error(
    `Blocked dangerous shell command (${hit}). Ask the user for confirmation, then retry with allowDangerous: true only if they explicitly approved.`,
  );
}


export async function ensureShellAllowed(params: {
  command: string;
  allowDangerous?: boolean;
}): Promise<void> {
  const hit = findDangerousShellPattern(params.command);
  if (!hit) return;
  if (params.allowDangerous === true) return;

  const approved = await requestUserConfirmation({
    title: "Dangerous command",
    message: `Allow ${hit}?`,
    detail: params.command,
  });

  if (!approved) {
    throw new Error(
      `User denied dangerous shell command (${hit}). Do not retry with allowDangerous unless the user explicitly approved.`,
    );
  }
}
