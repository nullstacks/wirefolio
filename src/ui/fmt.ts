import type { CapturedRequest } from '../core/types';

export function splitUrl(url: string): { origin: string; path: string } {
  try {
    const u = new URL(url);
    return { origin: u.origin, path: u.pathname + u.search + u.hash };
  } catch {
    return { origin: '', path: url };
  }
}

export function statusLabel(r: CapturedRequest): string {
  if (r.state === 'pending-request' || r.state === 'pending-response') return 'held';
  if (r.state === 'blocked') return 'blocked';
  if (r.state === 'failed' && !r.response) return 'failed';
  return r.response ? String(r.response.status) : '…';
}

export function statusClass(r: CapturedRequest): string {
  if (r.state === 'pending-request' || r.state === 'pending-response') return 's-held';
  if (r.state === 'blocked' || (r.state === 'failed' && !r.response)) return 's-err';
  const s = r.response?.status;
  if (!s) return 's-wait';
  if (s >= 500) return 's-5';
  if (s >= 400) return 's-4';
  if (s >= 300) return 's-3';
  return 's-2';
}

export function fmtSize(n: number | undefined): string {
  if (n === undefined) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} kB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function fmtTime(r: CapturedRequest): string {
  if (!r.endedAt) return '';
  const ms = Math.max(0, r.endedAt - r.startedAt);
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
}

export function isJson(text: string): boolean {
  const t = text.trimStart();
  if (!t || (t[0] !== '{' && t[0] !== '[')) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export function tryPretty(text: string): string | undefined {
  try {
    const out = JSON.stringify(JSON.parse(text), null, 2);
    return out === text ? undefined : out;
  } catch {
    return undefined;
  }
}

export function hexPreview(base64: string, max = 192): string {
  const bin = atob(base64.slice(0, Math.ceil((max * 4) / 3) + 4));
  const lines: string[] = [];
  for (let i = 0; i < Math.min(bin.length, max); i += 16) {
    const chunk = bin.slice(i, i + 16);
    const hex = [...chunk].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join(' ');
    const ascii = [...chunk].map((c) => (c >= ' ' && c <= '~' ? c : '.')).join('');
    lines.push(`${i.toString(16).padStart(4, '0')}  ${hex.padEnd(47)}  ${ascii}`);
  }
  return lines.join('\n');
}

export function headersToText(rec: Record<string, string> | undefined): string {
  return Object.entries(rec ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

export function textToHeaders(text: string): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return Object.keys(out).length ? out : undefined;
}

export function linesToList(text: string): string[] | undefined {
  const l = text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  return l.length ? l : undefined;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
