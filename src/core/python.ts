import type { CapturedRequest, Hdr } from './types';
import type { CodegenOptions } from './codegen';
import { replayHeaders } from './codegen';
import { bodyBytes, hasBodyContent } from './body';
import { bytesToBase64 } from './util';
import { getHeader } from './headers';

/** Python str literal. JSON string escaping is a valid subset of Python's, and never yields true/false/null. */
export function pyStr(s: string): string {
  return JSON.stringify(s);
}

/** ASCII-only Python bytes literal: printable ASCII verbatim, everything else \xNN (UTF-8 bytes). */
export function pyBytes(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) {
    if (b === 0x5c) out += '\\\\';
    else if (b === 0x27) out += "\\'";
    else if (b === 0x0a) out += '\\n';
    else if (b === 0x0d) out += '\\r';
    else if (b === 0x09) out += '\\t';
    else if (b >= 0x20 && b < 0x7f) out += String.fromCharCode(b);
    else out += '\\x' + b.toString(16).padStart(2, '0');
  }
  return `b'${out}'`;
}

function headerDict(headers: Hdr[]): string {
  // A dict cannot hold duplicates: join them the way HTTP does (cookies with "; ").
  const merged = new Map<string, { name: string; values: string[] }>();
  for (const [n, v] of headers) {
    const k = n.toLowerCase();
    const e = merged.get(k) ?? { name: n, values: [] };
    e.values.push(v);
    merged.set(k, e);
  }
  const items = [...merged.entries()].map(
    ([k, e]) => `${pyStr(e.name)}: ${pyStr(e.values.join(k === 'cookie' ? '; ' : ', '))}`,
  );
  const oneLine = `{${items.join(', ')}}`;
  if (oneLine.length <= 80) return oneLine;
  return `{\n${items.map((i) => `    ${i},`).join('\n')}\n}`;
}

const SHORTHAND = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);

export function toPython(req: CapturedRequest, opts: CodegenOptions = {}): string {
  const headers = replayHeaders(req, opts.includeAllHeaders);
  const body = req.requestBody;
  const withBody = hasBodyContent(body);
  const needsBase64 = withBody && body!.isBinary;

  const out: string[] = [];
  out.push('import requests');
  if (needsBase64) out.push('import base64');
  out.push('');
  out.push(`url = ${pyStr(req.url)}`);
  if (headers.length) out.push(`headers = ${headerDict(headers)}`);

  if (withBody) {
    const ct = getHeader(req.requestHeaders, 'content-type') ?? '';
    if (body!.truncated) {
      out.push(`# NOTE: the body was truncated at capture time (${body!.byteLength} bytes originally).`);
    }
    if (/^multipart\//i.test(ct)) {
      out.push(
        '# Multipart body sent verbatim: the boundary below is literal and the original',
        '# Content-Type header (with that boundary) must stay in `headers`.',
      );
    }
    const bytes = bodyBytes(body)!;
    out.push(
      body!.isBinary
        ? `data = base64.b64decode(${pyStr(bytesToBase64(bytes))})`
        : `data = ${pyBytes(bytes)}`,
    );
  }

  const m = req.method.toLowerCase();
  const args = ['url'];
  if (headers.length) args.push('headers=headers');
  if (withBody) args.push('data=data');
  out.push('');
  out.push(
    SHORTHAND.has(m)
      ? `response = requests.${m}(${args.join(', ')})`
      : `response = requests.request(${pyStr(req.method)}, ${args.join(', ')})`,
  );
  out.push('print(response.status_code)');
  out.push('print(response.text)');
  return out.join('\n');
}
