import { describe, expect, it } from 'vitest';
import {
  fromCdpHeaders,
  prepareFulfillHeaders,
  prepareRequestHeaders,
  removeHeader,
  setHeader,
  stripPseudo,
} from '../../src/core/headers';
import type { Hdr } from '../../src/core/types';

describe('headers', () => {
  it('splits newline-joined CDP duplicates and keeps case', () => {
    expect(fromCdpHeaders({ 'Set-Cookie': 'a=1\nb=2', 'X-Foo': 'Bar' })).toEqual([
      ['Set-Cookie', 'a=1'],
      ['Set-Cookie', 'b=2'],
      ['X-Foo', 'Bar'],
    ]);
  });

  it('filters pseudo-headers', () => {
    expect(stripPseudo([[':authority', 'x'], ['A', '1']])).toEqual([['A', '1']]);
  });

  it('setHeader replaces case-insensitively, preserves original casing, drops duplicates', () => {
    const h: Hdr[] = [['Accept', 'a'], ['accept', 'b'], ['X', '1']];
    expect(setHeader(h, 'ACCEPT', 'z')).toEqual([['Accept', 'z'], ['X', '1']]);
    expect(setHeader(h, 'New', 'v').at(-1)).toEqual(['New', 'v']);
  });

  it('removeHeader is case-insensitive', () => {
    expect(removeHeader([['A', '1'], ['b', '2']], 'a')).toEqual([['b', '2']]);
  });

  describe('prepareRequestHeaders', () => {
    const base: Hdr[] = [
      [':method', 'POST'],
      ['Host', 'x.test'],
      ['Content-Length', '5'],
      ['Content-Encoding', 'gzip'],
      ['X-A', '1'],
    ];
    it('always drops pseudo + Host', () => {
      expect(prepareRequestHeaders(base, { bodyChanged: false }).headers).toEqual([
        ['Content-Length', '5'],
        ['Content-Encoding', 'gzip'],
        ['X-A', '1'],
      ]);
    });
    it('drops Content-Length and Content-Encoding when the body changed, and warns', () => {
      const r = prepareRequestHeaders(base, { bodyChanged: true });
      expect(r.headers).toEqual([['X-A', '1']]);
      expect(r.warnings[0]).toMatch(/gzip/);
    });
    it('does not warn for identity encoding', () => {
      expect(prepareRequestHeaders([['content-encoding', 'identity']], { bodyChanged: true }).warnings).toEqual([]);
    });
  });

  describe('prepareFulfillHeaders (decoded body → no second decode)', () => {
    it('drops Content-Encoding/Transfer-Encoding and recomputes Content-Length', () => {
      const out = prepareFulfillHeaders(
        [
          ['Content-Type', 'application/json'],
          ['content-encoding', 'gzip'],
          ['Transfer-Encoding', 'chunked'],
          ['Content-Length', '999'],
          ['Set-Cookie', 'a=1'],
          ['Set-Cookie', 'b=2'],
        ],
        17,
      );
      expect(out).toEqual([
        ['Content-Type', 'application/json'],
        ['Set-Cookie', 'a=1'],
        ['Set-Cookie', 'b=2'],
        ['Content-Length', '17'],
      ]);
    });
  });
});
