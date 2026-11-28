import { describe, expect, it } from 'vitest';
import { buildContinueRequest, buildResponseAction } from '../../src/core/forward';
import { base64ToBytes } from '../../src/core/util';

const reqOrig = {
  method: 'POST',
  url: 'https://x.test/a',
  headers: [['Content-Type', 'application/json'], ['Content-Length', '7'], ['X-A', '1']] as [string, string][],
  bodyText: '{"a":1}',
  bodyIsBinary: false,
};

describe('buildContinueRequest', () => {
  it('plain forward sends only requestId', () => {
    expect(buildContinueRequest('f1', reqOrig)).toEqual({ params: { requestId: 'f1' }, changed: false, warnings: [] });
    expect(buildContinueRequest('f1', reqOrig, { ...reqOrig }).changed).toBe(false);
  });

  it('body edit → postData base64, headers without Content-Length', () => {
    const { params, changed } = buildContinueRequest('f1', reqOrig, { ...reqOrig, body: '{"a":2}' });
    expect(changed).toBe(true);
    expect(new TextDecoder().decode(base64ToBytes(params.postData!))).toBe('{"a":2}');
    expect(params.headers).toEqual([
      { name: 'Content-Type', value: 'application/json' },
      { name: 'X-A', value: '1' },
    ]);
  });

  it('url/method edits leave headers untouched', () => {
    const { params } = buildContinueRequest('f1', reqOrig, { ...reqOrig, url: 'https://x.test/b', method: 'PUT' });
    expect(params).toEqual({ requestId: 'f1', url: 'https://x.test/b', method: 'PUT' });
  });

  it('header-only edit sends the complete list', () => {
    const { params } = buildContinueRequest('f1', reqOrig, {
      ...reqOrig,
      headers: [...reqOrig.headers, ['X-New', 'y']],
    });
    expect(params.headers).toHaveLength(4);
    expect(params.postData).toBeUndefined();
  });

  it('never edits a binary body', () => {
    const { params } = buildContinueRequest('f1', { ...reqOrig, bodyIsBinary: true }, { ...reqOrig, body: 'zzz' });
    expect(params.postData).toBeUndefined();
  });
});

describe('buildResponseAction', () => {
  const orig = {
    status: 200,
    statusText: 'OK',
    headers: [['Content-Type', 'application/json'], ['Content-Encoding', 'gzip'], ['Content-Length', '40']] as [string, string][],
    bodyText: '{"ok":true}',
    bodyIsBinary: false,
  };

  it('no edit → continue', () => {
    expect(buildResponseAction('f', orig).kind).toBe('continue');
    expect(buildResponseAction('f', orig, { ...orig }).kind).toBe('continue');
  });

  it('status/header edit → continueResponse keeps the original encoding headers', () => {
    const a = buildResponseAction('f', orig, { ...orig, status: 404, statusText: 'Not Found' });
    expect(a.kind).toBe('continueResponse');
    if (a.kind === 'continueResponse') {
      expect(a.params.responseCode).toBe(404);
      expect(a.params.responseHeaders).toEqual(orig.headers.map(([name, value]) => ({ name, value })));
    }
  });

  it('body edit → fulfill with decoded-body-safe headers', () => {
    const a = buildResponseAction('f', orig, { ...orig, body: '{"ok":false}' });
    expect(a.kind).toBe('fulfill');
    if (a.kind === 'fulfill') {
      const names = a.params.responseHeaders.map((h) => h.name.toLowerCase());
      expect(names).not.toContain('content-encoding');
      expect(a.params.responseHeaders.at(-1)).toEqual({ name: 'Content-Length', value: '12' });
      expect(new TextDecoder().decode(base64ToBytes(a.params.body))).toBe('{"ok":false}');
    }
  });
});
