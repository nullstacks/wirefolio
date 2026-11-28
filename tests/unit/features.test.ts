import { version } from '../../public/manifest.json';
import { describe, expect, it } from 'vitest';
import { computeTiming } from '../../src/core/timing';
import { generate } from '../../src/core/codegen';
import { toFetch } from '../../src/core/fetchgen';
import { toHar } from '../../src/core/har';
import { matchesUrlFilter } from '../../src/core/rules';
import { RequestStore, toMeta } from '../../src/core/store';
import { buildPatterns, manualWants } from '../../src/background/interceptor';
import { DEFAULT_SETTINGS } from '../../src/core/types';
import { binBody, jsonBody, makeReq } from './helpers';

describe('computeTiming', () => {
  const t = { dnsStart: 0, dnsEnd: 10, connectStart: 10, connectEnd: 50, sslStart: 30, sslEnd: 50, sendStart: 50, sendEnd: 51, receiveHeadersEnd: 120 };
  it('splits phases, treating connect as excluding TLS', () => {
    expect(computeTiming(t, 150)).toEqual([
      { name: 'DNS', ms: 10 },
      { name: 'Connect', ms: 20 },
      { name: 'TLS', ms: 20 },
      { name: 'Send', ms: 1 },
      { name: 'Waiting (TTFB)', ms: 69 },
      { name: 'Download', ms: 30 },
    ]);
  });
  it('reused connections have only send/wait; stalled is the queue delay', () => {
    const p = computeTiming({ ...t, dnsStart: -1, dnsEnd: -1, connectStart: -1, connectEnd: -1, sslStart: -1, sslEnd: -1, sendStart: 4, sendEnd: 5, receiveHeadersEnd: 25 })!;
    expect(p.map((x) => x.name)).toEqual(['Stalled', 'Send', 'Waiting (TTFB)']);
  });
  it('returns undefined without usable timing', () => {
    expect(computeTiming(undefined)).toBeUndefined();
    expect(computeTiming({ ...t, receiveHeadersEnd: -1 })).toBeUndefined();
  });
});

describe('toFetch', () => {
  it('emits method, headers and a JSON-escaped body', () => {
    const out = toFetch(makeReq({ requestBody: jsonBody('{"a":"it\'s"}') }));
    expect(out).toBe(['fetch("https://api.example.com/v1/items?q=1", {', '  method: "POST",', '  headers: {', '    "accept": "application/json",', '    "content-type": "application/json"', '  },', '  body: "{\\"a\\":\\"it\'s\\"}"', '});'].join('\n'));
  });
  it('binary bodies decode from base64; cookies get a note', () => {
    const out = toFetch(makeReq({ requestBody: binBody([0, 255]), requestHeaders: [['Cookie', 'a=1']] }));
    expect(out).toContain('Uint8Array.from(atob("AP8="');
    expect(out).toContain('forbidden header');
  });
  it('omits headers/body when absent', () => {
    expect(toFetch(makeReq({ method: 'GET', requestHeaders: [] }))).toBe('fetch("https://api.example.com/v1/items?q=1", {\n  method: "GET"\n});');
  });
});

it('generates code for a request whose payload has not reached the UI yet', () => {
  const req = makeReq({ requestBody: jsonBody('{"payload":"test"}') });
  const meta = toMeta(req);
  for (const kind of ['curl', 'python', 'fetch'] as const) {
    expect(generate(kind, meta)).toBe(generate(kind, { ...req, requestBody: undefined }));
    expect(generate(kind, req)).toContain('payload');
  }
});

describe('toHar', () => {
  const row = makeReq({
    startedAt: 1_700_000_000_000, endedAt: 1_700_000_000_150, transferSize: 321,
    requestHeaders: [[':authority', 'x'], ['Accept', 'a']],
    requestBody: jsonBody('{"n":1}'),
    response: { status: 200, statusText: 'OK', protocol: 'h2', mimeType: 'application/json', headers: [['Location', '/next']], body: jsonBody('{"ok":true}') },
    timing: [{ name: 'DNS', ms: 10 }, { name: 'Connect', ms: 20 }, { name: 'TLS', ms: 20 }, { name: 'Send', ms: 1 }, { name: 'Waiting (TTFB)', ms: 69 }, { name: 'Download', ms: 30 }],
  });
  const e = toHar([row], 'full').log.entries[0] as any;
  it('defaults to metadata and omits potentially sensitive free-text fields', () => {
    const captured = {
      ...row,
      url: 'https://secret-user:secret-password@example.test:8443/secret-path?secret-query=secret-value#secret-fragment',
      requestHeaders: [['Authorization', 'secret-auth'], ['Cookie', 'secret-cookie']] as [string, string][],
      requestBody: jsonBody('{"secret":"secret-request-body"}'),
      response: {
        ...row.response!,
        statusText: 'secret-status',
        mimeType: 'secret-mime',
        headers: [['Location', 'https://secret-location.test'], ['Set-Cookie', 'secret-set-cookie']] as [string, string][],
        body: jsonBody('{"secret":"secret-response-body"}'),
      },
      resourceType: 'secret-type',
      error: { reason: 'secret-error' },
    };
    const har = toHar([captured, makeReq({ url: 'data:text/plain,secret-payload' })]);
    expect(JSON.stringify(har)).not.toContain('secret');
    expect(har.log.creator).toEqual({ name: 'Wirefolio', version });
    expect(har.log.entries[0]).toMatchObject({
      request: { url: 'https://example.test:8443/', method: captured.method, bodySize: captured.requestBody.byteLength },
      response: { status: 200, bodySize: 321, content: { size: captured.response.body.byteLength } },
      time: 150,
      timings: { dns: 10, wait: 69 },
    });
    expect(har.log.entries[1].request.url).toBe('http://redacted.invalid/');
  });

  it('maps request, query string and body', () => {
    expect(e.startedDateTime).toBe('2023-11-14T22:13:20.000Z');
    expect(e.request.queryString).toEqual([{ name: 'q', value: '1' }]);
    expect(e.request.headers).toEqual([{ name: 'Accept', value: 'a' }]);
    expect(e.request.postData.text).toBe('{"n":1}');
    expect(e.request.httpVersion).toBe('HTTP/2.0');
  });
  it('maps response content, redirect and timings (HAR connect includes TLS)', () => {
    expect(e.response.content.text).toBe('{"ok":true}');
    expect(e.response.redirectURL).toBe('/next');
    expect(e.timings).toEqual({ blocked: -1, dns: 10, connect: 40, ssl: 20, send: 1, wait: 69, receive: 30 });
    expect(e.time).toBe(150);
  });
  it('base64-encodes binary and survives failed rows', () => {
    const b = toHar([makeReq({ response: { status: 200, statusText: '', headers: [], body: binBody([1, 2]) } }), makeReq({ state: 'failed', error: { reason: 'net::ERR_X' } })], 'full').log.entries as any[];
    expect(b[0].response.content).toMatchObject({ encoding: 'base64', text: 'AQI=' });
    expect(b[1].response.status).toBe(0);
    expect(b[1]._error).toBe('net::ERR_X');
  });
});

describe('interception URL filter', () => {
  it('matches substring, glob and regex; empty matches all', () => {
    const u = 'https://shop.test/api/cart/items?x=1';
    expect(matchesUrlFilter('', u)).toBe(true);
    expect(matchesUrlFilter('API/CART', u)).toBe(true);
    expect(matchesUrlFilter('/api/cart*', u)).toBe(true);
    expect(matchesUrlFilter('/api/orders*', u)).toBe(false);
    expect(matchesUrlFilter('re:/cart/\\w+', u)).toBe(true);
    expect(matchesUrlFilter('nope', u)).toBe(false);
  });
  it('manualWants respects mode, type, captureAll and the filter', () => {
    const s = { ...DEFAULT_SETTINGS, mode: 'requests' as const };
    expect(manualWants(s, 'request', 'Fetch', 'https://a/')).toBe(true);
    expect(manualWants(s, 'response', 'Fetch', 'https://a/')).toBe(false);
    expect(manualWants(s, 'request', 'Image', 'https://a/')).toBe(false);
    expect(manualWants({ ...s, captureAll: true }, 'request', 'Image', 'https://a/')).toBe(true);
    expect(manualWants({ ...s, urlFilter: '/cart' }, 'request', 'Fetch', 'https://a/api')).toBe(false);
  });
  it('buildPatterns: one pattern per type, wide stage when rules need it', () => {
    expect(buildPatterns({ ...DEFAULT_SETTINGS, mode: 'requests' }, [])).toHaveLength(3);
    expect(buildPatterns(DEFAULT_SETTINGS, [])).toEqual([]);
    expect(buildPatterns({ ...DEFAULT_SETTINGS, mode: 'both', captureAll: true }, [])).toEqual([
      { urlPattern: '*', requestStage: 'Request' },
      { urlPattern: '*', requestStage: 'Response' },
    ]);
  });
});

describe('store.clear keep-set', () => {
  it('never removes kept rows (e.g. held requests)', () => {
    const s = new RequestStore();
    s.add(makeReq({ id: 'a' }));
    s.add(makeReq({ id: 'b' }));
    expect(s.clear(1, new Set(['b']))).toEqual(['a']);
    expect(s.listTab(1).map((r) => r.id)).toEqual(['b']);
  });
});
