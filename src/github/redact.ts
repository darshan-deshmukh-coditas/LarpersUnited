/**
 * Strip GitHub tokens and URL credentials from text before it leaves this module (error messages,
 * logs). Every error string returned by `src/github` goes through `redact`.
 */

const MASK = "***";

const PATTERNS: ReadonlyArray<[RegExp, string]> = [
  // https://user:pass@host, https://x-access-token:TOKEN@host
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, `$1${MASK}@`],
  // x-access-token:TOKEN@ outside a URL
  [/x-access-token:[^\s@]+@/gi, `x-access-token:${MASK}@`],
  // fine-grained personal access tokens
  [/\bgithub_pat_[A-Za-z0-9_]{10,}/g, MASK],
  // classic and app tokens: ghp_ gho_ ghu_ ghs_ ghr_
  [/\bgh[pousr]_[A-Za-z0-9]{10,}/g, MASK],
  // https://TOKEN@host (token as user name, no password)
  [/\b(https?:\/\/)[A-Za-z0-9_-]{30,}@/gi, `$1${MASK}@`],
  // Authorization headers
  [/\b(authorization:\s*(?:bearer|token|basic)\s+)\S+/gi, `$1${MASK}`],
  [/\b(bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, `$1${MASK}`],
];

const TOKEN_ENV = ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"];

export function redact(text: string | undefined | null): string {
  if (text == null) return "";
  let out = String(text);
  // literal token values from the environment, whatever shape they have
  for (const name of TOKEN_ENV) {
    const value = process.env[name];
    if (value && value.length >= 8) out = out.split(value).join(MASK);
  }
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  return out;
}
