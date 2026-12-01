import { randomBytes } from 'node:crypto';

export interface Envelope<T = unknown> {
  ok: boolean;
  command: string;
  runId: string;
  generatedAt: string;
  asOf: string | null;
  strategy?: string;
  summary?: string;
  data: T;
  warnings: string[];
  errors: string[];
  /** 失败时透传 CliError 的退出码（0 成功 / 1 运行时 / 2 不合规 / 3 数据不足 / 4 用法） */
  code?: number;
}

export class CliError extends Error {
  constructor(
    message: string,
    public code = 1,
  ) {
    super(message);
  }
}

/** 退出码约定：0 成功、1 运行时错误、2 产物不合规、3 数据不足 */
export const EXIT = {
  OK: 0,
  RUNTIME: 1,
  INVALID: 2,
  DATA: 3,
  USAGE: 4,
} as const;

export function newRunId(): string {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return `${stamp}-${randomBytes(3).toString('hex')}`;
}

interface Result<T> {
  data: T;
  asOf?: string | null;
  strategy?: string;
  warnings?: string[];
  /** 自定义人类可读摘要，不传则打印 data */
  summary?: string;
}

export async function runCommand<T>(
  command: string,
  fn: () => Promise<Result<T>> | Result<T>,
): Promise<Envelope<T>> {
  const runId = newRunId();
  const started = new Date();
  const base = {
    command,
    runId,
    generatedAt: started.toISOString(),
    asOf: null as string | null,
    strategy: undefined as string | undefined,
    summary: undefined as string | undefined,
    data: null as T,
    warnings: [] as string[],
    errors: [] as string[],
  };
  try {
    const r = await fn();
    base.asOf = r.asOf ?? null;
    base.data = r.data;
    base.warnings = r.warnings ?? [];
    if (r.strategy) base.strategy = r.strategy;
    if (r.summary) base.summary = r.summary;
    return { ok: true, ...base };
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err));
    base.errors = [e.message];
    if (process.env.HOLDWELL_DEBUG ?? process.env.FIN_DEBUG) base.errors.push(e.stack ?? '');
    base.data = null as unknown as T;
    const code = e instanceof CliError ? e.code : EXIT.RUNTIME;
    return { ok: false, ...base, code };
  }
}

export function exitCodeFor(env: Envelope): number {
  if (env.ok) return EXIT.OK;
  // CliError 自带退出码优先：未知命令/子命令退 4，不合规/数据不足由抛出方明确声明
  if (env.code) return env.code;
  const msg = env.errors.join(' ');
  if (/不合规|校验|schema|禁用词/.test(msg)) return EXIT.INVALID;
  if (/无快照|数据不足|历史不足|没有交易日/.test(msg)) return EXIT.DATA;
  return EXIT.RUNTIME;
}

export function print(env: Envelope, json: boolean): void {
  if (json) {
    process.stdout.write(JSON.stringify(env, null, 2) + '\n');
    return;
  }
  if (env.ok) {
    process.stdout.write(`✓ ${env.command}  ${env.runId}\n`);
    if (env.asOf) process.stdout.write(`  as-of: ${env.asOf}\n`);
    if (env.summary) process.stdout.write(`  ${env.summary}\n`);
    else process.stdout.write(JSON.stringify(env.data, null, 2) + '\n');
  } else {
    process.stderr.write(`✗ ${env.command}  ${env.runId}\n`);
    for (const e of env.errors) process.stderr.write(`  ${e}\n`);
  }
  for (const w of env.warnings) process.stderr.write(`  ! ${w}\n`);
}
