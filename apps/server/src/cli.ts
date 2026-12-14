/**
 * Minimal `--flag value` parser. Deliberately tiny: the server and the bot
 * script take a handful of options and should not pull a CLI framework in.
 */

export interface ParsedArgv {
  flags: Map<string, string | true>;
  positionals: string[];
}

export function parseArgv(argv: readonly string[]): ParsedArgv {
  const flags = new Map<string, string | true>();
  const positionals: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined) continue;

    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }

    const body = token.slice(2);
    if (body.length === 0) {
      positionals.push(token);
      continue;
    }

    const equals = body.indexOf("=");
    if (equals !== -1) {
      flags.set(body.slice(0, equals), body.slice(equals + 1));
      continue;
    }

    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags.set(body, next);
      index += 1;
      continue;
    }
    flags.set(body, true);
  }

  return { flags, positionals };
}

export function readFlag(args: ParsedArgv, name: string): string | undefined {
  const value = args.flags.get(name);
  return typeof value === "string" ? value : undefined;
}

export function readBoolFlag(args: ParsedArgv, name: string): boolean {
  const value = args.flags.get(name);
  if (value === undefined) return false;
  if (value === true) return true;
  return value !== "false" && value !== "0";
}

export function readNumberFlag(args: ParsedArgv, name: string, fallback: number): number {
  const raw = readFlag(args, name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`--${name} must be a number, got "${raw}"`);
  }
  return value;
}
