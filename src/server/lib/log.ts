/**
 * Minimal logger that redacts secrets. Never pass whole provider responses here.
 * Anything that looks like an access token, secret or long account number is masked.
 */
const REDACTIONS: ReadonlyArray<[RegExp, string]> = [
  [/access-(sandbox|development|production)-[0-9a-f-]+/giu, 'access-[redacted]'],
  [/public-(sandbox|development|production)-[0-9a-f-]+/giu, 'public-[redacted]'],
  [/link-(sandbox|development|production)-[0-9a-f-]+/giu, 'link-[redacted]'],
  [/("?(secret|access_token|accessToken|client_id|token)"?\s*[:=]\s*)"[^"]*"/giu, '$1"[redacted]"'],
  [/\b\d{9,17}\b/gu, '[number]'],
];

export function redact(message: string): string {
  return REDACTIONS.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), message);
}

export const log = {
  info(message: string): void {
    process.stdout.write(`${new Date().toISOString()} ${redact(message)}\n`);
  },
  warn(message: string): void {
    console.warn(`${new Date().toISOString()} WARN ${redact(message)}`);
  },
  error(message: string, error?: unknown): void {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : error === undefined ? '' : typeof error === 'string' ? error : JSON.stringify(error);
    console.error(`${new Date().toISOString()} ERROR ${redact(message)} ${redact(detail)}`);
  },
};
