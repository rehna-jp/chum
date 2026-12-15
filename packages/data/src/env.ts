import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Repo root, resolved the same from `src/` and `dist/` (both two levels below it). */
export const REPO_ROOT = `${resolve(dirname(fileURLToPath(import.meta.url)), "../../..")}${sep}`;

/**
 * Loads `<repo>/.env` into process.env without overriding variables that are
 * already set. Values are never logged. Returns the names of the keys loaded.
 */
export function loadEnvFile(path = `${REPO_ROOT}.env`): string[] {
  if (!existsSync(path)) return [];
  const loaded: string[] = [];
  const contents = readFileSync(path, "utf8");

  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator <= 0) continue;

    const key = line.slice(0, separator).trim().replace(/^export\s+/, "");
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
      loaded.push(key);
    }
  }

  return loaded;
}

/** Reads the key without ever echoing it. */
export function requireApiKey(): string {
  const key = process.env["COINGECKO_API_KEY"];
  if (!key || key.trim().length === 0) {
    throw new Error(
      "COINGECKO_API_KEY is not set. Copy .env.example to .env and add your Coingecko Pro key.",
    );
  }
  return key.trim();
}
