import { describe, expect, it } from 'vitest';
import { RequestStore } from '../../src/core/store';
import { bodyFromText, buildBody } from '../../src/core/body';
import { makeReq } from './helpers';

const row = (id: string, tabId = 1) => makeReq({ id, tabId, response: { status: 200, statusText: 'OK', headers: [] } });

describe('RequestStore', () => {
  it('ring buffer evicts the oldest rows per tab', () => {
    const s = new RequestStore({ perTab: 3, bodyCap: 1000, budget: 1e9 });
    const dropped: string[] = [];
    for (let i = 1; i <= 5; i++) dropped.push(...s.add(row('r' + i)));
    expect(dropped).toEqual(['r1', 'r2']);
    expect(s.listTab(1).map((r) => r.id)).toEqual(['r3', 'r4', 'r5']);
    expect(s.get('r1')).toBeUndefined();
  });

  it('rings are per tab', () => {
    const s = new RequestStore({ perTab: 1, bodyCap: 1000, budget: 1e9 });
    s.add(row('a', 1));
    s.add(row('b', 2));
    expect(s.size()).toBe(2);
  });

  it('truncates bodies over the cap and flags them', () => {
    const s = new RequestStore({ perTab: 10, bodyCap: 100, budget: 1e9 });
    s.add(row('a'));
    s.setBody('a', 'response', bodyFromText('x'.repeat(250), 'text/plain'));
    const b = s.get('a')!.response!.body!;
    expect(b.truncated).toBe(true);
    expect(b.byteLength).toBe(250);
    expect(b.text!.length).toBe(100);
  });

  it('truncates binary bodies on a base64 quantum boundary', () => {
    const s = new RequestStore({ perTab: 10, bodyCap: 99, budget: 1e9 });
    s.add(row('a'));
    s.setBody('a', 'response', buildBody(new Uint8Array(300).fill(7), 'application/octet-stream'));
    const b = s.get('a')!.response!.body!;
    expect(b.truncated).toBe(true);
    expect(b.base64!.length % 4).toBe(0);
  });

  it('LRU-evicts bodies to headers-only when the global budget is exceeded', () => {
    const s = new RequestStore({ perTab: 10, bodyCap: 1000, budget: 250 });
    for (const id of ['a', 'b', 'c']) s.add(row(id));
    s.setBody('a', 'response', bodyFromText('a'.repeat(100), 'text/plain'));
    s.setBody('b', 'response', bodyFromText('b'.repeat(100), 'text/plain'));
    s.touch('a'); // b is now least recently used
    const evicted = s.setBody('c', 'response', bodyFromText('c'.repeat(100), 'text/plain'));
    expect(evicted).toEqual(['b']);
    const b = s.get('b')!.response!.body!;
    expect(b.evicted).toBe(true);
    expect(b.text).toBeUndefined();
    expect(s.get('a')!.response!.body!.text).toBeDefined();
    expect(s.bodyBytesUsed()).toBeLessThanOrEqual(250);
  });

  it('never evicts the body that was just set', () => {
    const s = new RequestStore({ perTab: 10, bodyCap: 1000, budget: 10 });
    s.add(row('a'));
    expect(s.setBody('a', 'response', bodyFromText('a'.repeat(100), 'text/plain'))).toEqual([]);
    expect(s.get('a')!.response!.body!.evicted).toBeUndefined();
  });

  it('metadata mirror carries no bodies; restore marks them evicted', () => {
    const s = new RequestStore();
    s.add(row('a'));
    s.setBody('a', 'response', bodyFromText('secret', 'text/plain'));
    const meta = s.serializeMeta(1);
    expect(JSON.stringify(meta)).not.toContain('secret');
    const s2 = new RequestStore();
    s2.restore(meta);
    expect(s2.get('a')!.response!.body!.evicted).toBe(true);
  });

  it('clear(tab) releases body accounting', () => {
    const s = new RequestStore();
    s.add(row('a'));
    s.setBody('a', 'response', bodyFromText('abc', 'text/plain'));
    s.clear(1);
    expect(s.size()).toBe(0);
    expect(s.bodyBytesUsed()).toBe(0);
  });
});
