import type { Protocol } from 'devtools-protocol';
import type { Body, CapturedRequest, Hdr } from '../core/types';
import type { Ctx } from './context';
import { bodyFromCdp, bodyFromText, buildBody, hasBodyContent } from '../core/body';
import { base64ToBytes, isTextualMime, mimeFromContentType, uid } from '../core/util';
import { fromCdpHeaders, fromEntries, getHeader } from '../core/headers';
import type { ContinueRequestParams, ResponseAction } from '../core/forward';
import { computeTiming, type ResourceTimingLike } from '../core/timing';

const key = (tabId: number, networkId: string) => `${tabId}:${networkId}`;
const stripFrag = (u: string) => u.split('#')[0];

type ForwardedField = 'url' | 'method' | 'requestHeaders' | 'requestBody' | 'responseStatus' | 'responseHeaders' | 'responseBody';

/**
 * Observation layer: Network.* events → CapturedRequest rows. Works with interception off.
 * Rows may also be born from Fetch.requestPaused (event order between the two domains is not
 * guaranteed), so `rowForPaused` and `onWillBeSent` reconcile.
 */
export class Recorder {
  private byNet = new Map<string, string>(); // tab:networkId → row id (current hop)
  private mono = new Map<string, number>(); // row id → monotonic start (s)
  private prevHop = new Map<string, string>(); // paused-born hop row → previous hop row
  private rawTiming = new Map<string, ResourceTimingLike>(); // row id → timing until the download ends
  private extraReq = new Map<string, Hdr[]>();
  private extraRes = new Map<string, Hdr[]>();
  // Late Network events may still describe the original data. Protect only fields Chrome accepted as edits.
  private forwarded = new WeakMap<CapturedRequest, Set<ForwardedField>>();

  constructor(private ctx: Ctx) {}

  /** Forget the network-id mappings of rows that were removed from the store. */
  forget(ids: string[]) {
    const gone = new Set(ids);
    for (const [k, v] of this.byNet) if (gone.has(v)) this.byNet.delete(k);
    for (const id of ids) {
      this.mono.delete(id);
      this.prevHop.delete(id);
      this.rawTiming.delete(id);
    }
  }

  rowByNetworkId(tabId: number, networkId: string | undefined): CapturedRequest | undefined {
    if (!networkId) return undefined;
    const id = this.byNet.get(key(tabId, networkId));
    return id ? this.ctx.store.get(id) : undefined;
  }

  handle(tabId: number, method: string, p: any): void {
    switch (method) {
      case 'Network.requestWillBeSent':
        return this.onWillBeSent(tabId, p as Protocol.Network.RequestWillBeSentEvent);
      case 'Network.requestWillBeSentExtraInfo':
        return this.onRequestExtra(tabId, p as Protocol.Network.RequestWillBeSentExtraInfoEvent);
      case 'Network.responseReceived':
        return this.onResponse(tabId, p as Protocol.Network.ResponseReceivedEvent);
      case 'Network.responseReceivedExtraInfo':
        return this.onResponseExtra(tabId, p as Protocol.Network.ResponseReceivedExtraInfoEvent);
      case 'Network.loadingFinished':
        return void this.onFinished(tabId, p as Protocol.Network.LoadingFinishedEvent);
      case 'Network.loadingFailed':
        return this.onFailed(tabId, p as Protocol.Network.LoadingFailedEvent);
      case 'Page.frameNavigated':
        return this.onNavigated(tabId, p as Protocol.Page.FrameNavigatedEvent);
    }
  }

  /** Optional "clear on navigation": keeps the new document's own request and anything held. */
  private onNavigated(tabId: number, e: Protocol.Page.FrameNavigatedEvent) {
    if (e.frame.parentId || !this.ctx.settings().clearOnNavigate) return;
    const keep = new Set<string>();
    const rows = this.ctx.store.listTab(tabId);
    const doc = [...rows].reverse().find((r) => r.resourceType === 'Document' && stripFrag(r.url) === stripFrag(e.frame.url));
    if (doc) keep.add(doc.id);
    this.ctx.clearRows(tabId, keep);
  }

  // ---- row creation -------------------------------------------------------------------------

  private create(tabId: number, networkId: string | undefined, init: Partial<CapturedRequest>): CapturedRequest {
    const row: CapturedRequest = {
      id: uid(),
      tabId,
      networkId,
      startedAt: Date.now(),
      method: 'GET',
      url: '',
      requestHeaders: [],
      resourceType: 'Other',
      state: 'in-flight',
      appliedRuleIds: [],
      edited: false,
      ...init,
    };
    const dropped = this.ctx.store.add(row);
    for (const id of dropped) for (const [k, v] of this.byNet) if (v === id) this.byNet.delete(k);
    if (dropped.length) this.ctx.removed(dropped);
    if (networkId) this.byNet.set(key(tabId, networkId), row.id);
    return row;
  }

  /** Row for a Fetch.requestPaused event (either creates it or attaches to the Network row). */
  rowForPaused(
    tabId: number,
    ev: Protocol.Fetch.RequestPausedEvent,
    stage: 'request' | 'response',
  ): CapturedRequest {
    const existing = this.rowByNetworkId(tabId, ev.networkId);
    const url = ev.request.url + (ev.request.urlFragment ?? '');
    if (existing) {
      if (stage === 'response') return existing;
      if (!existing.response && stripFrag(existing.url) === stripFrag(url)) return existing;
      // A redirect hop whose Network.requestWillBeSent has not arrived yet.
      const row = this.create(tabId, ev.networkId, this.fromPaused(ev));
      if (!existing.response) this.prevHop.set(row.id, existing.id);
      return row;
    }
    return this.create(tabId, ev.networkId, this.fromPaused(ev));
  }

  private fromPaused(ev: Protocol.Fetch.RequestPausedEvent): Partial<CapturedRequest> {
    const r = ev.request;
    const headers = fromCdpHeaders(r.headers as Record<string, string>);
    const init: Partial<CapturedRequest> = {
      method: r.method,
      url: r.url + (r.urlFragment ?? ''),
      requestHeaders: headers,
      resourceType: ev.resourceType,
    };
    const body = this.postDataFromPaused(r, getHeader(headers, 'content-type'));
    if (body) init.requestBody = body;
    return init;
  }

  postDataFromPaused(r: Protocol.Network.Request, contentType?: string) {
    const mime = mimeFromContentType(contentType);
    const entries = r.postDataEntries?.filter((e) => e.bytes);
    if (entries?.length) {
      const parts = entries.map((e) => base64ToBytes(e.bytes!));
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let o = 0;
      for (const p of parts) (all.set(p, o), (o += p.length));
      return buildBody(all, mime, { cap: this.ctx.store.limits.bodyCap });
    }
    if (r.postData !== undefined) {
      return bodyFromCdp({ body: r.postData }, mime, this.ctx.store.limits.bodyCap);
    }
    return undefined;
  }

  recordForwardedRequest(row: CapturedRequest, params: ContinueRequestParams, body?: string) {
    const fields = this.forwardedFields(row);
    if (params.url !== undefined) {
      row.url = params.url;
      fields.add('url');
    }
    if (params.method !== undefined) {
      row.method = params.method;
      fields.add('method');
    }
    if (params.headers !== undefined) {
      row.requestHeaders = fromEntries(params.headers);
      fields.add('requestHeaders');
    }
    const mimeType = mimeFromContentType(getHeader(row.requestHeaders, 'content-type'));
    if (params.postData !== undefined && body !== undefined) {
      this.recordBody(row, 'request', bodyFromText(body, mimeType, this.ctx.store.limits.bodyCap));
      fields.add('requestBody');
    } else if (row.requestBody && params.headers !== undefined) {
      row.requestBody = { ...row.requestBody, mimeType };
    }
    row.edited = true;
  }

  recordForwardedResponse(row: CapturedRequest, action: Extract<ResponseAction, { changed: true }>, statusText: string, body?: string) {
    const response = row.response;
    if (!response) return;
    const fields = this.forwardedFields(row);
    const { responseCode, responsePhrase, responseHeaders } = action.params;
    response.status = responseCode;
    response.statusText = responsePhrase ?? statusText;
    response.headers = fromEntries(responseHeaders);
    response.mimeType = mimeFromContentType(getHeader(response.headers, 'content-type'));
    if (response.body) response.body = { ...response.body, mimeType: response.mimeType };
    fields.add('responseStatus');
    fields.add('responseHeaders');
    if (action.kind === 'fulfill' && body !== undefined) {
      this.recordBody(row, 'response', bodyFromText(body, response.mimeType ?? '', this.ctx.store.limits.bodyCap));
      fields.add('responseBody');
    }
    row.edited = true;
  }

  private forwardedFields(row: CapturedRequest): Set<ForwardedField> {
    const fields = this.forwarded.get(row) ?? new Set<ForwardedField>();
    this.forwarded.set(row, fields);
    return fields;
  }

  private recordBody(row: CapturedRequest, side: 'request' | 'response', body: Body) {
    for (const id of this.ctx.store.setBody(row.id, side, body)) {
      const evicted = this.ctx.store.get(id);
      if (evicted) this.ctx.touch(evicted);
    }
  }

  // ---- Network.* ----------------------------------------------------------------------------

  private onWillBeSent(tabId: number, e: Protocol.Network.RequestWillBeSentEvent) {
    const k = key(tabId, e.requestId);
    const headers = this.extraReq.get(k) ?? fromCdpHeaders(e.request.headers as Record<string, string>);
    this.extraReq.delete(k);
    const startedAt = e.wallTime ? e.wallTime * 1000 : Date.now();
    const url = e.request.url + (e.request.urlFragment ?? '');
    const existing = this.rowByNetworkId(tabId, e.requestId);
    const init: Partial<CapturedRequest> = {
      method: e.request.method,
      url,
      requestHeaders: headers,
      resourceType: e.type ?? 'Other',
      startedAt,
    };
    let row: CapturedRequest;
    if (e.redirectResponse && existing) {
      const born = this.prevHop.get(existing.id);
      if (born !== undefined && (this.forwarded.get(existing)?.has('url') || stripFrag(existing.url) === stripFrag(url))) {
        // The new hop already exists (born from a pause): just close out the previous one.
        this.prevHop.delete(existing.id);
        const prev = this.ctx.store.get(born);
        if (prev) this.finishRedirect(prev, e.redirectResponse, startedAt);
        row = existing;
      } else {
        this.finishRedirect(existing, e.redirectResponse, startedAt);
        row = this.create(tabId, e.requestId, init);
      }
    } else if (existing && !this.mono.has(existing.id) && !existing.response) {
      row = existing;
    } else {
      row = this.create(tabId, e.requestId, init);
    }
    const forwarded = this.forwarded.get(row);
    if (row === existing) {
      for (const field of ['method', 'url', 'requestHeaders'] as const) {
        if (forwarded?.has(field)) delete init[field];
      }
      Object.assign(row, init);
    }
    this.mono.set(row.id, e.timestamp);

    if (!forwarded?.has('requestBody')) {
      const ct = getHeader(row.requestHeaders, 'content-type');
      if (e.request.postData !== undefined) {
        this.recordBody(row, 'request', bodyFromCdp({ body: e.request.postData }, mimeFromContentType(ct), this.ctx.store.limits.bodyCap));
      } else if (e.request.hasPostData && !row.requestBody) {
        void this.fetchPostData(row, ct);
      }
    }
    this.ctx.touch(row);
  }

  private finishRedirect(row: CapturedRequest, res: Protocol.Network.Response, nextStartMs: number) {
    this.recordObservedResponse(row, res, fromCdpHeaders(res.headers));
    if (row.state === 'in-flight') row.state = 'complete';
    row.endedAt = nextStartMs;
    this.ctx.touch(row);
  }

  private async fetchPostData(row: CapturedRequest, contentType?: string) {
    try {
      const r = await this.ctx.session.send(row.tabId, 'Network.getRequestPostData', { requestId: row.networkId! });
      const pd = r as unknown as { postData: string; base64Encoded?: boolean };
      const body = bodyFromCdp({ body: pd.postData, base64Encoded: pd.base64Encoded }, mimeFromContentType(contentType), this.ctx.store.limits.bodyCap);
      if (this.forwarded.get(row)?.has('requestBody')) return;
      this.recordBody(row, 'request', body);
      this.ctx.touch(row);
    } catch {
      /* body no longer available */
    }
  }

  private onRequestExtra(tabId: number, e: Protocol.Network.RequestWillBeSentExtraInfoEvent) {
    const headers = fromCdpHeaders(e.headers as Record<string, string>);
    const row = this.rowByNetworkId(tabId, e.requestId);
    if (row && !row.response && !this.forwarded.get(row)?.has('requestHeaders')) {
      row.requestHeaders = headers; // the extra-info list is the one with Cookie etc.
      this.ctx.touch(row);
    } else if (!row) this.extraReq.set(key(tabId, e.requestId), headers);
  }

  private onResponse(tabId: number, e: Protocol.Network.ResponseReceivedEvent) {
    const row = this.rowByNetworkId(tabId, e.requestId);
    if (!row) return;
    const extra = this.extraRes.get(key(tabId, e.requestId));
    this.extraRes.delete(key(tabId, e.requestId));
    this.recordObservedResponse(row, e.response, extra ?? fromCdpHeaders(e.response.headers));
    if (e.type) row.resourceType = e.type;
    if (e.response.timing) {
      this.rawTiming.set(row.id, e.response.timing);
      row.timing = computeTiming(e.response.timing);
    }
    this.ctx.touch(row);
  }

  private recordObservedResponse(row: CapturedRequest, response: Protocol.Network.Response, headers: Hdr[]) {
    const forwarded = this.forwarded.get(row);
    const previous = row.response;
    const keepStatus = forwarded?.has('responseStatus') && previous;
    const keepHeaders = forwarded?.has('responseHeaders') && previous;
    row.response = {
      ...previous,
      status: keepStatus ? previous.status : response.status,
      statusText: keepStatus ? previous.statusText : response.statusText,
      headers: keepHeaders ? previous.headers : headers,
      mimeType: keepHeaders ? previous.mimeType : response.mimeType,
      protocol: response.protocol,
    };
  }

  private onResponseExtra(tabId: number, e: Protocol.Network.ResponseReceivedExtraInfoEvent) {
    const headers = fromCdpHeaders(e.headers as Record<string, string>);
    const row = this.rowByNetworkId(tabId, e.requestId);
    if (row?.response) {
      if (this.forwarded.get(row)?.has('responseHeaders')) return;
      row.response.headers = headers;
      this.ctx.touch(row);
    } else this.extraRes.set(key(tabId, e.requestId), headers);
  }

  private async onFinished(tabId: number, e: Protocol.Network.LoadingFinishedEvent) {
    const row = this.rowByNetworkId(tabId, e.requestId);
    if (!row) return;
    const t0 = this.mono.get(row.id);
    row.endedAt = t0 !== undefined ? row.startedAt + (e.timestamp - t0) * 1000 : Date.now();
    row.transferSize = e.encodedDataLength;
    const raw = this.rawTiming.get(row.id);
    if (raw) {
      row.timing = computeTiming(raw, row.endedAt - row.startedAt);
      this.rawTiming.delete(row.id);
    }
    if (row.state === 'in-flight') row.state = 'complete';
    this.ctx.touch(row);

    // Never fetch bodies eagerly for every asset: only small, textual ones. Others are fetched on demand.
    const mime = row.response?.mimeType ?? mimeFromContentType(getHeader(row.response?.headers ?? [], 'content-type'));
    const small = e.encodedDataLength <= this.ctx.store.limits.bodyCap;
    if (!row.response?.body && small && isTextualMime(mime)) await this.fetchBody(row.id);
    else if (!row.response?.body && this.ctx.wantsBody(row.id)) await this.fetchBody(row.id);
  }

  private onFailed(tabId: number, e: Protocol.Network.LoadingFailedEvent) {
    const row = this.rowByNetworkId(tabId, e.requestId);
    if (!row) return;
    row.endedAt = Date.now();
    row.error = { reason: e.blockedReason ?? e.errorText };
    if (row.state !== 'blocked') row.state = 'failed';
    this.ctx.touch(row);
  }

  /** Fetch a completed response's body from Chrome's buffer (on demand or for small text). */
  async fetchBody(rowId: string): Promise<void> {
    const row = this.ctx.store.get(rowId);
    if (!row || !row.response || !row.networkId) return;
    if (hasBodyContent(row.response.body) || this.forwarded.get(row)?.has('responseBody')) return;
    const mime = row.response.mimeType ?? mimeFromContentType(getHeader(row.response.headers, 'content-type'));
    try {
      const r = await this.ctx.session.send(row.tabId, 'Network.getResponseBody', { requestId: row.networkId });
      if (this.forwarded.get(row)?.has('responseBody')) return;
      this.recordBody(row, 'response', bodyFromCdp(r, row.response.mimeType ?? mime, this.ctx.store.limits.bodyCap));
    } catch {
      if (this.forwarded.get(row)?.has('responseBody')) return;
      // Chrome dropped it from its buffer (or the session is gone).
      row.response.body = { mimeType: mime, isBinary: false, truncated: false, evicted: true, byteLength: 0 };
    }
    this.ctx.touch(row);
  }
}
