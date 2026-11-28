import { action, version } from '../../public/manifest.json';
import type { CapturedRequest, Hdr } from './types';
import { stripPseudo, getHeader } from './headers';
import { hasBodyContent } from './body';

const entries = (h: Hdr[]) => stripPseudo(h).map(([name, value]) => ({ name, value }));

function httpVersion(protocol?: string): string {
  const p = (protocol ?? '').toLowerCase();
  return p === 'h2' ? 'HTTP/2.0' : p.startsWith('h3') ? 'HTTP/3.0' : 'HTTP/1.1';
}

function timingsFor(r: CapturedRequest, time: number) {
  const ph = (n: string) => r.timing?.find((p) => p.name === n)?.ms;
  if (!r.timing) return { send: 0, wait: time, receive: 0 };
  const tls = ph('TLS');
  const connect = ph('Connect');
  return {
    blocked: ph('Stalled') ?? -1,
    dns: ph('DNS') ?? -1,
    connect: connect === undefined && tls === undefined ? -1 : (connect ?? 0) + (tls ?? 0), // HAR: connect includes TLS
    ssl: tls ?? -1,
    send: ph('Send') ?? 0,
    wait: ph('Waiting (TTFB)') ?? 0,
    receive: ph('Download') ?? 0,
  };
}

export type HarMode = 'metadata' | 'full';

function originOnly(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.origin + '/';
  } catch {
    // A HAR request URL must be absolute even when the original has no HTTP origin.
  }
  return 'http://redacted.invalid/';
}

/** HAR 1.2. Metadata mode leaves required sensitive fields empty. */
export function toHar(rows: CapturedRequest[], mode: HarMode = 'metadata') {
  const full = mode === 'full';
  return {
    log: {
      version: '1.2',
      creator: { name: action.default_title, version },
      pages: [],
      entries: rows.map((r) => {
        const time = r.endedAt ? Math.max(0, r.endedAt - r.startedAt) : 0;
        let queryString: { name: string; value: string }[] = [];
        try {
          if (full) queryString = [...new URL(r.url).searchParams].map(([name, value]) => ({ name, value }));
        } catch {
          /* not a parseable URL */
        }
        const rb = r.requestBody;
        const postData = full && hasBodyContent(rb)
          ? {
              mimeType: rb!.mimeType || getHeader(r.requestHeaders, 'content-type') || '',
              text: rb!.isBinary ? (rb!.base64 ?? '') : (rb!.text ?? ''),
              ...(rb!.isBinary ? { comment: 'base64-encoded binary body' } : {}),
            }
          : undefined;
        const res = r.response;
        const body = res?.body;
        const haveText = full && hasBodyContent(body);
        return {
          startedDateTime: new Date(r.startedAt).toISOString(),
          time,
          request: {
            method: r.method,
            url: full ? r.url : originOnly(r.url),
            httpVersion: httpVersion(res?.protocol),
            cookies: [],
            headers: full ? entries(r.requestHeaders) : [],
            queryString,
            headersSize: -1,
            bodySize: rb?.byteLength ?? 0,
            ...(postData ? { postData } : {}),
          },
          response: {
            status: res?.status ?? 0,
            statusText: full ? res?.statusText ?? '' : '',
            httpVersion: httpVersion(res?.protocol),
            cookies: [],
            headers: full ? entries(res?.headers ?? []) : [],
            content: {
              size: body?.byteLength ?? 0,
              mimeType: full ? res?.mimeType ?? body?.mimeType ?? '' : '',
              ...(haveText
                ? body!.isBinary
                  ? { text: body!.base64, encoding: 'base64' }
                  : { text: body!.text }
                : {}),
            },
            redirectURL: full ? getHeader(res?.headers ?? [], 'location') ?? '' : '',
            headersSize: -1,
            bodySize: r.transferSize ?? -1,
          },
          cache: {},
          timings: timingsFor(r, time),
          ...(full ? {
            _resourceType: r.resourceType,
            ...(r.error ? { _error: r.error.reason } : {}),
            ...(r.edited ? { _netforgeEdited: true } : {}),
          } : {}),
        };
      }),
    },
  };
}
