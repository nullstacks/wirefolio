import type { Hdr } from './types';

/*
 * Header handling for edit + forward. This is the most bug-prone part of the
 * extension, so every rule lives here and is covered by tests/unit/headers.test.ts.
 */

const lc = (s: string) => s.toLowerCase();

export const isPseudo = (name: string) => name.startsWith(':');

export function stripPseudo(h: Hdr[]): Hdr[] {
  return h.filter(([n]) => !isPseudo(n));
}

/** CDP `Network.Headers` object → pairs. Duplicate values are newline-joined by CDP. */
export function fromCdpHeaders(obj: Record<string, string> | undefined): Hdr[] {
  const out: Hdr[] = [];
  for (const [name, value] of Object.entries(obj ?? {})) {
    for (const part of String(value).split('\n')) out.push([name, part]);
  }
  return out;
}

export function fromEntries(entries: { name: string; value: string }[] | undefined): Hdr[] {
  return (entries ?? []).map((e) => [e.name, e.value]);
}

export function toEntries(h: Hdr[]): { name: string; value: string }[] {
  return h.map(([name, value]) => ({ name, value }));
}

export function getHeader(h: Hdr[], name: string): string | undefined {
  const n = lc(name);
  return h.find(([k]) => lc(k) === n)?.[1];
}

export function hasHeader(h: Hdr[], name: string): boolean {
  return getHeader(h, name) !== undefined;
}

export function removeHeader(h: Hdr[], ...names: string[]): Hdr[] {
  const set = new Set(names.map(lc));
  return h.filter(([k]) => !set.has(lc(k)));
}

/** Replace the first occurrence (keeping its original casing), drop duplicates, or append. */
export function setHeader(h: Hdr[], name: string, value: string): Hdr[] {
  const n = lc(name);
  const out: Hdr[] = [];
  let done = false;
  for (const [k, v] of h) {
    if (lc(k) === n) {
      if (!done) {
        out.push([k, value]);
        done = true;
      }
    } else out.push([k, v]);
  }
  if (!done) out.push([name, value]);
  return out;
}

export function sameHeaders(a: Hdr[], b: Hdr[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(([k, v], i) => k === b[i][0] && v === b[i][1]);
}

export function isIdentityEncoding(h: Hdr[]): boolean {
  const enc = getHeader(h, 'content-encoding');
  return !enc || lc(enc.trim()) === 'identity';
}

/**
 * Request-stage header list to submit with Fetch.continueRequest (a COMPLETE replacement list).
 *  - pseudo-headers (":authority" …) are dropped: CDP shows them, re-sending corrupts the request
 *  - Host is dropped: the network stack does not let it be overridden
 *  - if the body changed: Content-Length (Chrome recomputes) and Content-Encoding are dropped
 */
export function prepareRequestHeaders(
  headers: Hdr[],
  opts: { bodyChanged: boolean },
): { headers: Hdr[]; warnings: string[] } {
  const warnings: string[] = [];
  let out = removeHeader(stripPseudo(headers), 'host');
  if (opts.bodyChanged) {
    if (!isIdentityEncoding(out)) {
      warnings.push(
        `The original body was "${getHeader(out, 'content-encoding')}"-encoded; the edited body is sent unencoded and Content-Encoding was removed.`,
      );
    }
    out = removeHeader(out, 'content-length', 'content-encoding');
  }
  return { headers: out, warnings };
}

/**
 * Response headers for Fetch.fulfillRequest.
 * CRITICAL: Fetch.getResponseBody returns DECODED bytes. If Content-Encoding / Transfer-Encoding
 * stayed in the header list, Chrome would decode our already-plain body a second time and the
 * page would see garbage. So both are removed and Content-Length is recomputed.
 */
export function prepareFulfillHeaders(headers: Hdr[], bodyByteLength: number): Hdr[] {
  const cleaned = removeHeader(
    stripPseudo(headers),
    'content-encoding',
    'transfer-encoding',
    'content-length',
  );
  return [...cleaned, ['Content-Length', String(bodyByteLength)]];
}
