import type { CapturedRequest } from '../core/types';

/** DevTools-style resource groups. */
export type TypeChip = 'fetch' | 'doc' | 'js' | 'css' | 'img' | 'media' | 'font' | 'ws' | 'other';
export const TYPE_CHIPS: { id: TypeChip; label: string }[] = [
  { id: 'fetch', label: 'Fetch/XHR' },
  { id: 'doc', label: 'Doc' },
  { id: 'js', label: 'JS' },
  { id: 'css', label: 'CSS' },
  { id: 'img', label: 'Img' },
  { id: 'media', label: 'Media' },
  { id: 'font', label: 'Font' },
  { id: 'ws', label: 'WS' },
  { id: 'other', label: 'Other' },
];

const GROUPS: Record<string, TypeChip> = {
  fetch: 'fetch', xhr: 'fetch', preflight: 'fetch', ping: 'fetch',
  document: 'doc',
  script: 'js',
  stylesheet: 'css',
  image: 'img',
  media: 'media',
  font: 'font',
  websocket: 'ws', eventsource: 'ws',
};

export const typeGroup = (r: CapturedRequest): TypeChip => GROUPS[r.resourceType.toLowerCase()] ?? 'other';

/** Status shortcuts: requests that went wrong, and requests currently held. */
export type Chip = 'errors' | 'held';
export const CHIPS: { id: Chip; label: string }[] = [
  { id: 'errors', label: 'Errors' },
  { id: 'held', label: 'Held' },
];

const isHeld = (r: CapturedRequest) => r.state === 'pending-request' || r.state === 'pending-response';
const isError = (r: CapturedRequest) =>
  r.state === 'failed' || r.state === 'blocked' || (r.response?.status ?? 0) >= 400;

/**
 * Filter syntax: space-separated terms, all must match. `-term` negates.
 * `method:post` `status:404` (or `status:4`) `type:xhr` `domain:example.com`, or a plain URL substring.
 * Chips narrow further: type chips are OR-ed, status chips are OR-ed, and the two groups are AND-ed.
 */
export function matchesFilter(
  r: CapturedRequest,
  text: string,
  chips: Set<Chip> = new Set(),
  types: Set<TypeChip> = new Set(),
): boolean {
  if (types.size && !types.has(typeGroup(r))) return false;
  if (chips.size) {
    const ok = (chips.has('errors') && isError(r)) || (chips.has('held') && isHeld(r));
    if (!ok) return false;
  }
  for (const raw of text.toLowerCase().split(/\s+/).filter(Boolean)) {
    const neg = raw.startsWith('-') && raw.length > 1;
    const term = neg ? raw.slice(1) : raw;
    const ok = matchTerm(r, term);
    if (neg ? ok : !ok) return false;
  }
  return true;
}

function matchTerm(r: CapturedRequest, term: string): boolean {
  const i = term.indexOf(':');
  if (i > 0) {
    const k = term.slice(0, i);
    const v = term.slice(i + 1);
    if (!v) return true;
    if (k === 'method') return r.method.toLowerCase() === v;
    if (k === 'status') return String(r.response?.status ?? '').startsWith(v);
    if (k === 'type') return r.resourceType.toLowerCase() === v || typeGroup(r) === v;
    if (k === 'domain') {
      try {
        return new URL(r.url).hostname.toLowerCase().includes(v);
      } catch {
        return false;
      }
    }
  }
  return r.url.toLowerCase().includes(term) || r.method.toLowerCase() === term;
}

export type SortKey = 'time' | 'method' | 'url' | 'status' | 'type' | 'size' | 'dur';
export interface Sort {
  key: SortKey;
  dir: 1 | -1;
}

export function compareBy(sort: Sort): (a: CapturedRequest, b: CapturedRequest) => number {
  const val = (r: CapturedRequest): string | number => {
    switch (sort.key) {
      case 'time': return r.startedAt;
      case 'method': return r.method;
      case 'url': return r.url;
      case 'status': return r.response?.status ?? (isHeld(r) ? 1000 : 0);
      case 'type': return r.resourceType;
      case 'size': return r.transferSize ?? -1;
      case 'dur': return r.endedAt ? r.endedAt - r.startedAt : -1;
    }
  };
  return (a, b) => {
    const x = val(a);
    const y = val(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return (c || a.startedAt - b.startedAt) * sort.dir;
  };
}
