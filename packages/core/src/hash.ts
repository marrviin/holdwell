import { createHash } from 'node:crypto';

/** 稳定序列化：对象键排序、忽略 undefined，保证同一产物哈希一致 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

export function sha256(value: unknown): string {
  const body = typeof value === 'string' ? value : stableStringify(value);
  return 'sha256:' + createHash('sha256').update(body).digest('hex');
}

export function digestOf(value: unknown): string {
  return sha256(value);
}
