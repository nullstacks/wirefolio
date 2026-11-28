import { describe, expect, it } from 'vitest';
import { toCurl, bashQuote } from '../../src/core/curl';
import { binBody, jsonBody, makeReq } from './helpers';

describe('toCurl (bash)', () => {
  it('formats method, url, headers and --data-raw', () => {
    const out = toCurl(makeReq({ requestBody: jsonBody('{"name":"x"}') }));
    expect(out).toBe(
      [
        "curl --request POST 'https://api.example.com/v1/items?q=1' \\",
        "  --header 'accept: application/json' \\",
        "  --header 'content-type: application/json' \\",
        `  --data-raw '{"name":"x"}'`,
      ].join('\n'),
    );
  });

  it('escapes single quotes POSIX-style', () => {
    expect(bashQuote("it's")).toBe(`'it'\\''s'`);
    const out = toCurl(makeReq({ requestBody: jsonBody(`{"a":"it's"}`) }));
    expect(out).toContain(`--data-raw '{"a":"it'\\''s"}'`);
  });

  it('uses --data-raw so a body starting with @ is not a file', () => {
    const out = toCurl(makeReq({ requestBody: jsonBody('@secrets.txt') }));
    expect(out).toContain("--data-raw '@secrets.txt'");
    expect(out).not.toContain('--data ');
  });

  it('emits non-ASCII literally', () => {
    expect(toCurl(makeReq({ requestBody: jsonBody('{"n":"héllo ✓"}') }))).toContain('héllo ✓');
  });

  it('drops content-length, host, connection and pseudo-headers by default', () => {
    const req = makeReq({
      requestHeaders: [
        [':authority', 'api.example.com'],
        ['Host', 'api.example.com'],
        ['Connection', 'keep-alive'],
        ['Content-Length', '12'],
        ['X-Keep', '1'],
      ],
    });
    const out = toCurl(req);
    expect(out).toContain("'X-Keep: 1'");
    for (const gone of [':authority', 'Host:', 'Connection', 'Content-Length']) expect(out).not.toContain(gone);
    expect(toCurl(req, { includeAllHeaders: true })).toContain('Content-Length: 12');
  });

  it('handles an empty body and duplicate headers', () => {
    const out = toCurl(
      makeReq({ method: 'GET', requestHeaders: [['Accept', 'a'], ['Accept', 'b']] }),
    );
    expect(out).not.toContain('--data');
    expect(out.match(/--header/g)).toHaveLength(2);
    expect(out.endsWith("'Accept: b'")).toBe(true);
  });

  it('pipes binary bodies through base64 -d', () => {
    const out = toCurl(makeReq({ requestBody: binBody([0, 255, 1, 2]) }));
    expect(out).toContain("printf '%s' 'AP8BAg==' | base64 -d | \\");
    expect(out).toContain('--data-binary @-');
  });

  it('notes truncated bodies', () => {
    const body = { ...jsonBody('{}'), truncated: true, byteLength: 9_000_000 };
    expect(toCurl(makeReq({ requestBody: body }))).toMatch(/^# NOTE: the body was truncated/);
  });
});

describe('toCurl (PowerShell / cmd)', () => {
  const req = makeReq({ requestBody: jsonBody('{"a":"$x","b":"q`t"}') });

  it('PowerShell: curl.exe, double quotes, backtick continuation, escapes ` " $', () => {
    const out = toCurl(req, { shell: 'powershell' });
    expect(out.startsWith('curl.exe --request POST "https://api.example.com/v1/items?q=1" `')).toBe(true);
    expect(out).toContain('--header "accept: application/json" `');
    expect(out).toContain('--data-raw "{\\`"a\\`":\\`"`$x\\`",\\`"b\\`":\\`"q``t\\`"}"');
  });

  it('cmd: ^ continuation and \\" escaping', () => {
    const out = toCurl(req, { shell: 'cmd' });
    expect(out.split('\n')[0]).toBe('curl.exe --request POST "https://api.example.com/v1/items?q=1" ^');
    expect(out).toContain('--data-raw "{\\"a\\":\\"$x\\",\\"b\\":\\"q`t\\"}"');
  });

  it('cmd: bodies with newlines fall back to --data-binary @body.txt', () => {
    const out = toCurl(makeReq({ requestBody: jsonBody('{\n"a":1\n}') }), { shell: 'cmd' });
    expect(out).toContain('--data-binary @body.txt');
    expect(out).toContain('REM   "a":1');
  });
});
