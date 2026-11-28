import { describe, expect, it } from 'vitest';
import { pyBytes, pyStr, toPython } from '../../src/core/python';
import { binBody, jsonBody, makeReq, utf8 } from './helpers';

describe('python helpers', () => {
  it('pyBytes escapes quotes, backslashes, control and non-ASCII bytes', () => {
    expect(pyBytes(utf8(`a'b\\c\n"é`))).toBe(`b'a\\'b\\\\c\\n"\\xc3\\xa9'`);
  });
  it('pyStr never emits JSON literals', () => {
    expect(pyStr('true')).toBe('"true"');
  });
});

describe('toPython', () => {
  it('emits the documented shape', () => {
    const out = toPython(makeReq({ requestBody: jsonBody('{"name":"x"}') }));
    expect(out).toBe(
      [
        'import requests',
        '',
        'url = "https://api.example.com/v1/items?q=1"',
        'headers = {"accept": "application/json", "content-type": "application/json"}',
        `data = b'{"name":"x"}'`,
        '',
        'response = requests.post(url, headers=headers, data=data)',
        'print(response.status_code)',
        'print(response.text)',
      ].join('\n'),
    );
  });

  it('keeps non-ASCII safe by emitting bytes', () => {
    expect(toPython(makeReq({ requestBody: jsonBody('{"n":"é"}') }))).toContain(`data = b'{"n":"\\xc3\\xa9"}'`);
  });

  it('binary bodies become base64.b64decode with the import added', () => {
    const out = toPython(makeReq({ requestBody: binBody([0, 255, 1, 2]) }));
    expect(out).toContain('import base64');
    expect(out).toContain('data = base64.b64decode("AP8BAg==")');
  });

  it('labels multipart bodies honestly', () => {
    const req = makeReq({
      requestHeaders: [['Content-Type', 'multipart/form-data; boundary=XyZ']],
      requestBody: { ...jsonBody('--XyZ\r\n\r\n--XyZ--'), mimeType: 'multipart/form-data' },
    });
    expect(toPython(req)).toContain('# Multipart body sent verbatim');
  });

  it('uses requests.request for unusual methods and omits empty parts', () => {
    const out = toPython(makeReq({ method: 'PROPFIND', requestHeaders: [] }));
    expect(out).toContain('response = requests.request("PROPFIND", url)');
    expect(out).not.toContain('headers =');
  });

  it('merges duplicate headers and wraps long dicts', () => {
    const out = toPython(
      makeReq({
        requestHeaders: [['Cookie', 'a=1'], ['Cookie', 'b=2'], ['X-Long', 'x'.repeat(80)]],
      }),
    );
    expect(out).toContain('"Cookie": "a=1; b=2"');
    expect(out).toMatch(/headers = \{\n    "Cookie"/);
  });
});
