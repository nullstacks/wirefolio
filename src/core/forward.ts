import type { Hdr, RequestEdit, ResponseEdit } from './types';
import { bytesToBase64, utf8 } from './util';
import {
  prepareFulfillHeaders,
  prepareRequestHeaders,
  sameHeaders,
  toEntries,
} from './headers';

/** Pure builders for the CDP calls that release a paused request. Unit-tested without a browser. */

export interface RequestOriginal {
  method: string;
  url: string;
  headers: Hdr[];
  bodyText?: string;
  bodyIsBinary: boolean;
}

export interface ResponseOriginal {
  status: number;
  statusText: string;
  headers: Hdr[];
  bodyText?: string;
  bodyIsBinary: boolean;
}

export interface ContinueRequestParams {
  requestId: string;
  url?: string;
  method?: string;
  postData?: string; // base64
  headers?: { name: string; value: string }[];
}

export function buildContinueRequest(
  requestId: string,
  orig: RequestOriginal,
  edit?: RequestEdit,
): { params: ContinueRequestParams; changed: boolean; warnings: string[] } {
  if (!edit) return { params: { requestId }, changed: false, warnings: [] };

  const bodyChanged =
    !orig.bodyIsBinary && edit.body !== undefined && edit.body !== (orig.bodyText ?? '');
  const prepared = prepareRequestHeaders(edit.headers, { bodyChanged });
  const baseline = prepareRequestHeaders(orig.headers, { bodyChanged: false });
  const headersChanged = bodyChanged || !sameHeaders(prepared.headers, baseline.headers);

  const params: ContinueRequestParams = { requestId };
  if (edit.url !== orig.url) params.url = edit.url;
  if (edit.method !== orig.method) params.method = edit.method;
  if (bodyChanged) params.postData = bytesToBase64(utf8(edit.body!));
  if (headersChanged) params.headers = toEntries(prepared.headers);

  const changed = Object.keys(params).length > 1;
  return { params, changed, warnings: prepared.warnings };
}

export type ResponseAction =
  | { kind: 'continue'; params: { requestId: string }; changed: false }
  | {
      kind: 'continueResponse';
      params: {
        requestId: string;
        responseCode?: number;
        responsePhrase?: string;
        responseHeaders?: { name: string; value: string }[];
      };
      changed: true;
    }
  | {
      kind: 'fulfill';
      params: {
        requestId: string;
        responseCode: number;
        responsePhrase?: string;
        responseHeaders: { name: string; value: string }[];
        body: string; // base64
      };
      changed: true;
    };

/**
 * Fetch.continueResponse accepts code / phrase / headers but NO body, so a body edit has to go
 * through Fetch.fulfillRequest (we serve the whole response ourselves).
 */
export function buildResponseAction(
  requestId: string,
  orig: ResponseOriginal,
  edit?: ResponseEdit,
): ResponseAction {
  if (!edit) return { kind: 'continue', params: { requestId }, changed: false };

  const bodyChanged =
    !orig.bodyIsBinary && edit.body !== undefined && edit.body !== (orig.bodyText ?? '');
  const statusChanged = edit.status !== orig.status || edit.statusText !== orig.statusText;
  const headersChanged = !sameHeaders(edit.headers, orig.headers);

  if (bodyChanged) {
    const bytes = utf8(edit.body!);
    return {
      kind: 'fulfill',
      changed: true,
      params: {
        requestId,
        responseCode: edit.status,
        responsePhrase: edit.statusText || undefined,
        responseHeaders: toEntries(prepareFulfillHeaders(edit.headers, bytes.length)),
        body: bytesToBase64(bytes),
      },
    };
  }
  if (statusChanged || headersChanged) {
    const params: {
      requestId: string;
      responseCode?: number;
      responsePhrase?: string;
      responseHeaders?: { name: string; value: string }[];
    } = { requestId };
    if (statusChanged) {
      params.responseCode = edit.status;
      if (edit.statusText) params.responsePhrase = edit.statusText;
    }
    if (headersChanged) params.responseHeaders = toEntries(edit.headers);
    return { kind: 'continueResponse', params, changed: true };
  }
  return { kind: 'continue', params: { requestId }, changed: false };
}
