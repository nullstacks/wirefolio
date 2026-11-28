import type { CapturedRequest } from './types';
import type { CodegenOptions } from './codegen';
import { replayHeaders } from './codegen';
import { bodyBytes, hasBodyContent } from './body';
import { bytesToBase64 } from './util';

/** `fetch()` snippet (browser console or Node 18+). */
export function toFetch(req: CapturedRequest, opts: CodegenOptions = {}): string {
  const headers = replayHeaders(req, opts.includeAllHeaders);
  const merged = new Map<string, { name: string; values: string[] }>();
  for (const [n, v] of headers) {
    const e = merged.get(n.toLowerCase()) ?? { name: n, values: [] };
    e.values.push(v);
    merged.set(n.toLowerCase(), e);
  }

  const out: string[] = [];
  if (merged.has('cookie')) {
    out.push('// Cookie is a forbidden header in browsers (it is ignored there). Run this in Node 18+,');
    out.push('// or drop the header and use credentials: "include" on the same origin.');
  }
  const body = req.requestBody;
  const withBody = hasBodyContent(body);
  if (withBody && body!.truncated) {
    out.push(`// NOTE: the body was truncated at capture time (${body!.byteLength} bytes originally).`);
  }

  const props: string[] = [`  method: ${JSON.stringify(req.method)}`];
  if (merged.size) {
    const lines = [...merged.entries()].map(
      ([k, e]) => `    ${JSON.stringify(e.name)}: ${JSON.stringify(e.values.join(k === 'cookie' ? '; ' : ', '))}`,
    );
    props.push(`  headers: {\n${lines.join(',\n')}\n  }`);
  }
  if (withBody) {
    props.push(
      body!.isBinary
        ? `  body: Uint8Array.from(atob(${JSON.stringify(bytesToBase64(bodyBytes(body)!))}), (c) => c.charCodeAt(0))`
        : `  body: ${JSON.stringify(body!.text)}`,
    );
  }
  out.push(`fetch(${JSON.stringify(req.url)}, {\n${props.join(',\n')}\n});`);
  return out.join('\n');
}
