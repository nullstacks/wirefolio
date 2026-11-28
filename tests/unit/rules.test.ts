import { describe, expect, it } from 'vitest';
import {
  applyRequestRules,
  applyResponseRules,
  matchesRule,
  mergeHeaders,
  newRule,
  parseRules,
  selectRules,
  stagesNeeded,
} from '../../src/core/rules';

const ctx = { url: 'https://api.test/v1/users/42?x=1', method: 'GET', resourceType: 'Fetch' };

describe('matching', () => {
  it('glob with * wildcard', () => {
    expect(matchesRule(newRule({ match: { urlGlob: 'https://api.test/*' } }), ctx)).toBe(true);
    expect(matchesRule(newRule({ match: { urlGlob: '*/users/*?x=1' } }), ctx)).toBe(true);
    expect(matchesRule(newRule({ match: { urlGlob: 'https://api.test/v2/*' } }), ctx)).toBe(false);
  });
  it('treats regex metacharacters in globs literally', () => {
    expect(matchesRule(newRule({ match: { urlGlob: 'https://api.test/v1/users/42?x=1' } }), ctx)).toBe(true);
    expect(matchesRule(newRule({ match: { urlGlob: 'https://apiXtest/*' } }), ctx)).toBe(false);
  });
  it('re: prefix is a regex', () => {
    expect(matchesRule(newRule({ match: { urlGlob: 're:/users/\\d+' } }), ctx)).toBe(true);
    expect(matchesRule(newRule({ match: { urlGlob: 're:/orders/\\d+' } }), ctx)).toBe(false);
    expect(matchesRule(newRule({ match: { urlGlob: 're:([' } }), ctx)).toBe(false); // invalid → no match
  });
  it('method / resourceType filters and enabled flag', () => {
    const m = { urlGlob: '*' };
    expect(matchesRule(newRule({ match: { ...m, methods: ['post'] } }), ctx)).toBe(false);
    expect(matchesRule(newRule({ match: { ...m, methods: ['get'] } }), ctx)).toBe(true);
    expect(matchesRule(newRule({ match: { ...m, resourceTypes: ['xhr'] } }), ctx)).toBe(false);
    expect(matchesRule(newRule({ match: { ...m, resourceTypes: ['fetch'] } }), ctx)).toBe(true);
    expect(matchesRule(newRule({ enabled: false }), ctx)).toBe(false);
  });
});

describe('stage selection', () => {
  const auto = newRule({ id: 'a', timing: 'auto', request: { setHeaders: { X: '1' } } });
  const autoRes = newRule({ id: 'b', timing: 'auto', response: { status: 500 } });
  const pReq = newRule({ id: 'c', timing: 'pause-request' });
  const pRes = newRule({ id: 'd', timing: 'pause-response', response: { body: 'x' } });
  const all = [auto, autoRes, pReq, pRes];

  it('splits auto vs pause per stage', () => {
    const rq = selectRules(all, ctx, 'request');
    expect(rq.auto.map((r) => r.id)).toEqual(['a']);
    expect(rq.pause.map((r) => r.id)).toEqual(['c']);
    const rs = selectRules(all, ctx, 'response');
    expect(rs.auto.map((r) => r.id)).toEqual(['b']);
    expect(rs.pause.map((r) => r.id)).toEqual(['d']);
  });
  it('an auto rule without a part for the stage is ignored there', () => {
    expect(selectRules([auto], ctx, 'response').auto).toEqual([]);
  });
  it('reports which stages need interception', () => {
    expect(stagesNeeded([auto])).toEqual({ request: true, response: false });
    expect(stagesNeeded([autoRes, pRes])).toEqual({ request: false, response: true });
    expect(stagesNeeded([{ ...pReq, enabled: false }])).toEqual({ request: false, response: false });
  });
});

describe('apply', () => {
  it('mergeHeaders: remove first, then set (case-insensitive)', () => {
    expect(mergeHeaders([['Accept', 'a'], ['X-Del', '1']], { accept: 'b', New: 'n' }, ['x-del'])).toEqual([
      ['Accept', 'b'],
      ['New', 'n'],
    ]);
  });
  it('applyRequestRules in order', () => {
    const base = { method: 'GET', url: 'https://a/', headers: [['A', '1']] as [string, string][], body: undefined };
    const r1 = newRule({ id: '1', request: { setHeaders: { B: '2' }, method: 'POST' } });
    const r2 = newRule({ id: '2', request: { url: 'https://b/', body: '{}', removeHeaders: ['a'] } });
    const { edit, applied } = applyRequestRules(base, [r1, r2]);
    expect(edit).toEqual({ method: 'POST', url: 'https://b/', headers: [['B', '2']], body: '{}' });
    expect(applied).toEqual(['1', '2']);
  });
  it('applyResponseRules sets status (clearing stale statusText) and body', () => {
    const base = { status: 200, statusText: 'OK', headers: [['A', '1']] as [string, string][], body: 'old' };
    const { edit } = applyResponseRules(base, [newRule({ response: { status: 503, body: 'new', setHeaders: { 'Retry-After': '1' } } })]);
    expect(edit).toEqual({ status: 503, statusText: '', headers: [['A', '1'], ['Retry-After', '1']], body: 'new' });
  });
});

describe('parseRules', () => {
  it('accepts arrays and {rules}', () => {
    const r = { match: { urlGlob: '*' }, timing: 'auto' };
    expect(parseRules([r])).toHaveLength(1);
    expect(parseRules({ rules: [r] })[0].enabled).toBe(true);
  });
  it('rejects bad input with readable messages', () => {
    expect(() => parseRules('x')).toThrow(/array/);
    expect(() => parseRules([{ timing: 'auto' }])).toThrow(/urlGlob/);
    expect(() => parseRules([{ match: { urlGlob: '*' }, timing: 'later' }])).toThrow(/timing/);
    expect(() => parseRules([{ match: { urlGlob: 're:([' }, timing: 'auto' }])).toThrow(/regular expression/);
  });
});
