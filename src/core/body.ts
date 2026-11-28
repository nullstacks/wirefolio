import type { Body } from './types';
import { base64ToBytes, bytesToBase64, isTextualMime, tryDecodeUtf8, utf8 } from './util';

export const BODY_CAP = 2 * 1024 * 1024; // 2 MiB per body

/** Build a Body from raw bytes. Textual + valid UTF-8 → `text`, otherwise `base64`. */
export function buildBody(
  bytes: Uint8Array,
  mimeType: string,
  opts: { cap?: number; forceText?: boolean } = {},
): Body {
  const cap = opts.cap ?? Infinity;
  const byteLength = bytes.length;
  const truncated = byteLength > cap;
  const kept = truncated ? bytes.subarray(0, cap) : bytes;
  const looksText = opts.forceText || isTextualMime(mimeType) || mimeType === '';
  if (looksText) {
    const text = tryDecodeUtf8(bytes) ?? (truncated ? tryDecodeLossy(kept) : null);
    if (text !== null) {
      return {
        text: truncated ? tryDecodeLossy(kept) : text,
        mimeType,
        isBinary: false,
        truncated,
        byteLength,
      };
    }
  }
  return { base64: bytesToBase64(kept), mimeType, isBinary: true, truncated, byteLength };
}

function tryDecodeLossy(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export function bodyFromText(text: string, mimeType: string, cap?: number): Body {
  return buildBody(utf8(text), mimeType, { cap, forceText: true });
}

/** CDP getResponseBody / getRequestPostData → Body. */
export function bodyFromCdp(
  res: { body: string; base64Encoded?: boolean },
  mimeType: string,
  cap?: number,
): Body {
  const bytes = res.base64Encoded ? base64ToBytes(res.body) : utf8(res.body);
  return buildBody(bytes, mimeType, { cap, forceText: !res.base64Encoded });
}

/** The raw bytes a Body represents (as stored; truncated bodies yield the kept prefix). */
export function bodyBytes(body: Body | undefined): Uint8Array | undefined {
  if (!body || body.evicted) return undefined;
  if (body.text !== undefined) return utf8(body.text);
  if (body.base64 !== undefined) return base64ToBytes(body.base64);
  return undefined;
}

export function hasBodyContent(body: Body | undefined): boolean {
  return !!body && !body.evicted && body.byteLength > 0 &&
    (body.text !== undefined || body.base64 !== undefined);
}

/** Approximate bytes held in memory for the body payload. */
export function storedSize(body: Body | undefined): number {
  if (!body) return 0;
  if (body.text !== undefined) return utf8(body.text).length;
  if (body.base64 !== undefined) return Math.floor(body.base64.length * 0.75);
  return 0;
}

/** Re-apply a cap to an already-built Body (defensive, used by the store). */
export function capBody(body: Body, cap: number): Body {
  if (storedSize(body) <= cap) return body;
  if (body.text !== undefined) {
    const kept = utf8(body.text).subarray(0, cap);
    return { ...body, text: tryDecodeLossy(kept), truncated: true };
  }
  const keepChars = Math.floor((cap * 4) / 3 / 4) * 4;
  return { ...body, base64: body.base64!.slice(0, keepChars), truncated: true };
}

export function stripBody(body: Body | undefined): Body | undefined {
  if (!body) return body;
  const { text: _t, base64: _b, ...meta } = body;
  return meta;
}
