import type { EditPayload, Hdr, RequestEdit, ResponseEdit, Rule } from './types';
import { removeHeader, setHeader } from './headers';

export type Stage = 'request' | 'response';
export interface RuleContext {
  url: string;
  method: string;
  resourceType: string;
}

const cache = new Map<string, RegExp | null>();

/** '*' wildcard (matches anything incl. '/'); a 're:' prefix means a regular expression. */
export function globToRegExp(glob: string): RegExp | null {
  if (cache.has(glob)) return cache.get(glob)!;
  let re: RegExp | null;
  try {
    re = glob.startsWith('re:')
      ? new RegExp(glob.slice(3))
      : new RegExp('^' + glob.split('*').map(escapeRe).join('.*') + '$');
  } catch {
    re = null;
  }
  cache.set(glob, re);
  return re;
}
const escapeRe = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

export function urlMatches(pattern: string, url: string): boolean {
  const re = globToRegExp(pattern);
  return !!re && re.test(url);
}

/** Interception URL filter: plain text = substring, `*` = glob, `re:` = regex. Empty matches everything. */
export function matchesUrlFilter(filter: string, url: string): boolean {
  const f = filter.trim();
  if (!f) return true;
  if (f.startsWith('re:')) return urlMatches(f, url);
  if (f.includes('*')) return urlMatches(`*${f}*`, url);
  return url.toLowerCase().includes(f.toLowerCase());
}

export function matchesRule(rule: Rule, ctx: RuleContext): boolean {
  if (!rule.enabled) return false;
  if (!urlMatches(rule.match.urlGlob, ctx.url)) return false;
  const { methods, resourceTypes } = rule.match;
  if (methods?.length && !methods.some((m) => m.toUpperCase() === ctx.method.toUpperCase())) return false;
  if (resourceTypes?.length && !resourceTypes.some((t) => t.toLowerCase() === ctx.resourceType.toLowerCase())) {
    return false;
  }
  return true;
}

/**
 * Rules relevant at a stage, split by timing. A rule is relevant at the request stage when it is
 * `pause-request`, or `auto` with a `request` part; same for response.
 */
export function selectRules(
  rules: Rule[],
  ctx: RuleContext,
  stage: Stage,
): { auto: Rule[]; pause: Rule[] } {
  const auto: Rule[] = [];
  const pause: Rule[] = [];
  for (const r of rules) {
    if (!matchesRule(r, ctx)) continue;
    if (r.timing === (stage === 'request' ? 'pause-request' : 'pause-response')) pause.push(r);
    else if (r.timing === 'auto' && (stage === 'request' ? r.request : r.response)) auto.push(r);
  }
  return { auto, pause };
}

/** Which Fetch stages the enabled rules need interception for. */
export function stagesNeeded(rules: Rule[]): { request: boolean; response: boolean } {
  let request = false;
  let response = false;
  for (const r of rules) {
    if (!r.enabled) continue;
    if (r.timing === 'pause-request' || (r.timing === 'auto' && r.request)) request = true;
    if (r.timing === 'pause-response' || (r.timing === 'auto' && r.response)) response = true;
  }
  return { request, response };
}

export function mergeHeaders(
  headers: Hdr[],
  set?: Record<string, string>,
  remove?: string[],
): Hdr[] {
  let out = remove?.length ? removeHeader(headers, ...remove) : headers;
  for (const [k, v] of Object.entries(set ?? {})) out = setHeader(out, k, v);
  return out;
}

export function applyRequestRules(
  base: RequestEdit,
  rules: Rule[],
): { edit: RequestEdit; applied: string[] } {
  let edit: RequestEdit = { ...base, headers: [...base.headers] };
  const applied: string[] = [];
  for (const r of rules) {
    applied.push(r.id);
    const p = r.request;
    if (!p) continue;
    edit = {
      method: p.method ?? edit.method,
      url: p.url ?? edit.url,
      headers: mergeHeaders(edit.headers, p.setHeaders, p.removeHeaders),
      body: p.body ?? edit.body,
    };
  }
  return { edit, applied };
}

export function applyResponseRules(
  base: ResponseEdit,
  rules: Rule[],
): { edit: ResponseEdit; applied: string[] } {
  let edit: ResponseEdit = { ...base, headers: [...base.headers] };
  const applied: string[] = [];
  for (const r of rules) {
    applied.push(r.id);
    const p = r.response;
    if (!p) continue;
    edit = {
      status: p.status ?? edit.status,
      statusText: p.status !== undefined && p.status !== edit.status ? '' : edit.statusText,
      headers: mergeHeaders(edit.headers, p.setHeaders, p.removeHeaders),
      body: p.body ?? edit.body,
    };
  }
  return { edit, applied };
}

export function newRule(partial: Partial<Rule> = {}): Rule {
  return {
    id: crypto.randomUUID().slice(0, 8),
    name: 'New rule',
    enabled: true,
    match: { urlGlob: '*' },
    timing: 'pause-request',
    ...partial,
  };
}

/** Validate imported JSON (array of rules, or {rules: [...]}). Throws with a readable message. */
export function parseRules(input: unknown): Rule[] {
  const arr = Array.isArray(input) ? input : (input as { rules?: unknown })?.rules;
  if (!Array.isArray(arr)) throw new Error('Expected a JSON array of rules (or {"rules": [...]}).');
  return arr.map((raw, i) => {
    const r = raw as Partial<Rule>;
    const where = `Rule #${i + 1}`;
    if (!r || typeof r !== 'object') throw new Error(`${where} is not an object.`);
    if (typeof r.match?.urlGlob !== 'string' || !r.match.urlGlob) throw new Error(`${where}: match.urlGlob is required.`);
    if (!['auto', 'pause-request', 'pause-response'].includes(r.timing as string)) {
      throw new Error(`${where}: timing must be auto, pause-request or pause-response.`);
    }
    if (r.match.urlGlob.startsWith('re:') && !globToRegExp(r.match.urlGlob)) {
      throw new Error(`${where}: invalid regular expression.`);
    }
    return {
      id: typeof r.id === 'string' && r.id ? r.id : crypto.randomUUID().slice(0, 8),
      name: typeof r.name === 'string' && r.name ? r.name : `Rule ${i + 1}`,
      enabled: r.enabled !== false,
      match: r.match,
      timing: r.timing as Rule['timing'],
      request: r.request,
      response: r.response,
    } satisfies Rule;
  });
}

export type { EditPayload };
