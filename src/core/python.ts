import type { CapturedRequest, Hdr } from './types';
import type { CodegenOptions } from './codegen';
import { replayHeaders } from './codegen';
import { bodyBytes, hasBodyContent } from './body';
import { bytesToBase64, utf8 } from './util';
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

function headerPairs(headers: Hdr[], library: 'httpx' | 'aiohttp'): string {
  // HTTPX's string header API expects ASCII. Pass UTF-8 bytes for non-ASCII values.
  const items = headers.map(([name, value]) => {
    const literal = library === 'httpx' && /[^\x00-\x7f]/.test(value)
      ? pyBytes(utf8(value))
      : pyStr(value);
    return `(${pyStr(name)}, ${literal})`;
  });
  const oneLine = `[${items.join(', ')}]`;
  if (oneLine.length <= 80) return oneLine;
  return `[\n${items.map((item) => `    ${item},`).join('\n')}\n]`;
}

const SHORTHAND = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);

export function toPython(req: CapturedRequest, opts: CodegenOptions = {}): string {
  const library = opts.pythonLibrary === 'httpx' || opts.pythonLibrary === 'aiohttp' ? opts.pythonLibrary : 'requests';
  const headers = replayHeaders(req, opts.includeAllHeaders);
  const body = req.requestBody;
  const withBody = hasBodyContent(body);
  const needsBase64 = withBody && body!.isBinary;

  const out: string[] = [];
  if (library === 'aiohttp') out.push('import asyncio');
  out.push(`import ${library}`);
  if (needsBase64) out.push('import base64');
  if (library === 'aiohttp') out.push('from yarl import URL');
  out.push('');
  out.push(`url = ${pyStr(req.url)}`);
  if (headers.length) {
    const rendered = library === 'requests' ? headerDict(headers) : headerPairs(headers, library);
    out.push(`headers = ${rendered}`);
  }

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

  const method = pyStr(req.method);
  const args = [library === 'aiohttp' ? 'URL(url, encoded=True)' : 'url'];
  if (headers.length) args.push('headers=headers');
  if (withBody) args.push(library === 'httpx' ? 'content=data' : 'data=data');
  out.push('');

  if (library === 'aiohttp') {
    args.push('allow_redirects=False');
    out.push(
      'async def main():',
      '    async with aiohttp.ClientSession() as session:',
      `        async with session.request(${method}, ${args.join(', ')}) as response:`,
      '            print(response.status)',
      '            print(await response.text(errors="replace"))',
      '',
      'if __name__ == "__main__":',
      '    asyncio.run(main())',
    );
  } else {
    const shorthand = req.method.toLowerCase();
    out.push(
      library === 'requests' && SHORTHAND.has(shorthand)
        ? `response = requests.${shorthand}(${args.join(', ')})`
        : `response = ${library}.request(${method}, ${args.join(', ')})`,
      'print(response.status_code)',
      'print(response.text)',
    );
  }
  return out.join('\n');
}
