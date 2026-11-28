import type { Phase } from './types';

/** The ResourceTiming fields we use (ms offsets from requestTime; -1 = not applicable). */
export interface ResourceTimingLike {
  dnsStart: number;
  dnsEnd: number;
  connectStart: number;
  connectEnd: number;
  sslStart: number;
  sslEnd: number;
  sendStart: number;
  sendEnd: number;
  receiveHeadersEnd: number;
}

const ok = (n: number | undefined): n is number => n !== undefined && n >= 0;
const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Break a request into phases. `totalMs` (start → finished) is optional; when given a Download
 * phase is added. Zero-length phases are omitted, except Waiting which is always shown.
 */
export function computeTiming(t: ResourceTimingLike | undefined, totalMs?: number): Phase[] | undefined {
  if (!t || !ok(t.sendStart) || !ok(t.sendEnd) || !ok(t.receiveHeadersEnd)) return undefined;
  const starts = [t.dnsStart, t.connectStart, t.sendStart].filter(ok);
  const stalled = starts.length ? Math.min(...starts) : 0;
  const dns = ok(t.dnsStart) && ok(t.dnsEnd) ? t.dnsEnd - t.dnsStart : 0;
  const tls = ok(t.sslStart) && ok(t.sslEnd) ? t.sslEnd - t.sslStart : 0;
  const connect = ok(t.connectStart) && ok(t.connectEnd) ? Math.max(0, t.connectEnd - t.connectStart - tls) : 0;
  const send = t.sendEnd - t.sendStart;
  const wait = Math.max(0, t.receiveHeadersEnd - t.sendEnd);
  const download = totalMs === undefined ? 0 : Math.max(0, totalMs - t.receiveHeadersEnd);

  const all: [string, number][] = [
    ['Stalled', stalled],
    ['DNS', dns],
    ['Connect', connect],
    ['TLS', tls],
    ['Send', send],
    ['Waiting (TTFB)', wait],
    ['Download', download],
  ];
  return all.filter(([name, ms]) => ms > 0 || name === 'Waiting (TTFB)').map(([name, ms]) => ({ name, ms: r1(ms) }));
}
