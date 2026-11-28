import type { CapturedRequest, Hdr } from './types';
import { toCurl } from './curl';
import { toPython } from './python';
import { toFetch } from './fetchgen';
import { isPseudo } from './headers';

export type Shell = 'bash' | 'powershell' | 'cmd';
export type PythonLibrary = 'requests' | 'httpx' | 'aiohttp';
export interface CodegenOptions {
  shell?: Shell;
  pythonLibrary?: PythonLibrary;
  includeAllHeaders?: boolean;
}

const DROPPED = new Set(['content-length', 'host', 'connection']);

/** Headers worth replaying: drops content-length/host/connection and pseudo-headers by default. */
export function replayHeaders(req: CapturedRequest, includeAll = false): Hdr[] {
  if (includeAll) return req.requestHeaders;
  return req.requestHeaders.filter(([n]) => !DROPPED.has(n.toLowerCase()) && !isPseudo(n));
}

export type CodeKind = 'curl' | 'python' | 'fetch';

export function generate(kind: CodeKind, req: CapturedRequest, opts: CodegenOptions = {}): string {
  return kind === 'curl' ? toCurl(req, opts) : kind === 'python' ? toPython(req, opts) : toFetch(req, opts);
}

export { toCurl, toPython, toFetch };
