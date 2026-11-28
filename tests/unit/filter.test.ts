import { describe, expect, it } from 'vitest';
import { compareBy, matchesFilter, typeGroup } from '../../src/ui/filter';
import { makeReq } from './helpers';

const fetchRow = makeReq({ id: 'a', resourceType: 'Fetch', response: { status: 200, statusText: 'OK', headers: [] } });
const xhr404 = makeReq({ id: 'b', method: 'GET', url: 'https://cdn.test/x.json', resourceType: 'XHR', response: { status: 404, statusText: '', headers: [] } });
const img = makeReq({ id: 'c', method: 'GET', url: 'https://cdn.test/a.png', resourceType: 'Image', response: { status: 200, statusText: '', headers: [] } });
const held = makeReq({ id: 'd', resourceType: 'Fetch', state: 'pending-request' });
const failed = makeReq({ id: 'e', resourceType: 'Script', state: 'failed' });
const none = new Set<never>();

describe('type groups', () => {
  it('maps CDP resource types to DevTools groups', () => {
    expect([fetchRow, xhr404, img, failed, makeReq({ resourceType: 'Manifest' })].map(typeGroup)).toEqual(['fetch', 'fetch', 'img', 'js', 'other']);
  });
});

describe('matchesFilter', () => {
  it('type chips are OR-ed; status chips narrow further', () => {
    const rows = [fetchRow, xhr404, img, held, failed];
    expect(rows.filter((r) => matchesFilter(r, '', new Set(), new Set(['fetch']))).map((r) => r.id)).toEqual(['a', 'b', 'd']);
    expect(rows.filter((r) => matchesFilter(r, '', new Set(), new Set(['fetch', 'img']))).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(rows.filter((r) => matchesFilter(r, '', new Set(['errors']), none)).map((r) => r.id)).toEqual(['b', 'e']);
    expect(rows.filter((r) => matchesFilter(r, '', new Set(['held']), none)).map((r) => r.id)).toEqual(['d']);
    expect(rows.filter((r) => matchesFilter(r, '', new Set(['errors']), new Set(['fetch']))).map((r) => r.id)).toEqual(['b']);
  });
  it('text terms: keys, negation, substring', () => {
    expect(matchesFilter(xhr404, 'status:404')).toBe(true);
    expect(matchesFilter(xhr404, 'status:4')).toBe(true);
    expect(matchesFilter(xhr404, 'method:post')).toBe(false);
    expect(matchesFilter(xhr404, 'domain:cdn -type:img')).toBe(true);
    expect(matchesFilter(img, 'type:img')).toBe(true);
    expect(matchesFilter(xhr404, '-cdn')).toBe(false);
    expect(matchesFilter(xhr404, 'x.json')).toBe(true);
  });
});

describe('compareBy', () => {
  const rows = [
    makeReq({ id: 'a', startedAt: 3, transferSize: 10, endedAt: 13 }),
    makeReq({ id: 'b', startedAt: 1, transferSize: 300, endedAt: 2 }),
    makeReq({ id: 'c', startedAt: 2, transferSize: undefined }),
  ];
  const ids = (s: Parameters<typeof compareBy>[0]) => [...rows].sort(compareBy(s)).map((r) => r.id);
  it('sorts numerically and reverses', () => {
    expect(ids({ key: 'time', dir: 1 })).toEqual(['b', 'c', 'a']);
    expect(ids({ key: 'time', dir: -1 })).toEqual(['a', 'c', 'b']);
    expect(ids({ key: 'size', dir: -1 })).toEqual(['b', 'a', 'c']);
    expect(ids({ key: 'dur', dir: -1 })).toEqual(['a', 'b', 'c']);
  });
});
