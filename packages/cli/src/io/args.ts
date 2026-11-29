/** 零依赖参数解析：--key value / --key=value / --flag */
export interface ParsedArgs {
  cmd: string;
  sub: string | null;
  flags: Record<string, string | boolean>;
  rest: string[];
}

const BOOLEAN_FLAGS = new Set(['json', 'dry', 'all', 'amend', 'force', 'verbose']);

export function parseArgs(argv: string[]): ParsedArgs {
  const cmd = argv[0] ?? 'help';
  const sub = argv[1] && !argv[1].startsWith('-') ? argv[1] : null;
  const tokens = sub ? argv.slice(2) : argv.slice(1);
  const flags: Record<string, string | boolean> = {};
  const rest: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.startsWith('--')) {
      const body = t.slice(2);
      if (body.includes('=')) {
        const [k, ...v] = body.split('=');
        flags[k!] = v.join('=');
      } else if (BOOLEAN_FLAGS.has(body)) {
        flags[body] = true;
      } else {
        const next = tokens[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[body] = next;
          i++;
        } else {
          flags[body] = true;
        }
      }
    } else {
      rest.push(t);
    }
  }
  return { cmd, sub, flags, rest };
}

export function str(flags: Record<string, string | boolean>, key: string, fallback?: string): string | undefined {
  const v = flags[key];
  if (typeof v === 'string') return v;
  return fallback;
}

export function num(flags: Record<string, string | boolean>, key: string, fallback?: number): number | undefined {
  const v = flags[key];
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isNaN(n)) throw new Error(`参数 --${key} 需要数字，收到 "${v}"`);
    return n;
  }
  return fallback;
}

export function bool(flags: Record<string, string | boolean>, key: string): boolean {
  return flags[key] === true || flags[key] === 'true';
}

export function required(flags: Record<string, string | boolean>, key: string): string {
  const v = str(flags, key);
  if (!v) throw new Error(`缺少必填参数 --${key}`);
  return v;
}
