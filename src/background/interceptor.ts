import type { Protocol } from 'devtools-protocol';
import type { CapturedRequest, EditPayload, Hdr, Rule, Settings } from '../core/types';
import type { Ctx } from './context';
import type { Recorder } from './recorder';
import { bodyFromCdp, hasBodyContent } from '../core/body';
import { fromEntries, getHeader, stripPseudo } from '../core/headers';
import { mimeFromContentType } from '../core/util';
import {
  buildContinueRequest,
  buildResponseAction,
  type RequestOriginal,
  type ResponseOriginal,
} from '../core/forward';
import {
  applyRequestRules,
  applyResponseRules,
  matchesUrlFilter,
  selectRules,
  stagesNeeded,
  type Stage,
} from '../core/rules';

const DEFAULT_TYPES: Protocol.Network.ResourceType[] = ['XHR', 'Fetch', 'Document'];

interface Pending {
  rowId: string;
  tabId: number;
  fetchId: string;
  stage: Stage;
  reqOrig: RequestOriginal;
  resOrig?: ResponseOriginal;
  timer?: ReturnType<typeof setTimeout>;
}

/** Fetch.enable patterns for the current mode + enabled rules. One pattern per type (CDP takes a single type). */
export function buildPatterns(settings: Settings, rules: Rule[]): Protocol.Fetch.RequestPattern[] {
  const manual = {
    request: settings.mode === 'requests' || settings.mode === 'both',
    response: settings.mode === 'responses' || settings.mode === 'both',
  };
  const ruled = stagesNeeded(rules);
  const out: Protocol.Fetch.RequestPattern[] = [];
  for (const stage of ['request', 'response'] as const) {
    const requestStage = stage === 'request' ? 'Request' : 'Response';
    if (ruled[stage] || (manual[stage] && settings.captureAll)) {
      out.push({ urlPattern: '*', requestStage }); // all resource types
    } else if (manual[stage]) {
      for (const resourceType of DEFAULT_TYPES) out.push({ urlPattern: '*', requestStage, resourceType });
    }
  }
  return out;
}

export function manualWants(settings: Settings, stage: Stage, resourceType: string, url: string): boolean {
  const modeHasStage =
    settings.mode === 'both' || settings.mode === (stage === 'request' ? 'requests' : 'responses');
  return (
    modeHasStage &&
    (settings.captureAll || (DEFAULT_TYPES as string[]).includes(resourceType)) &&
    matchesUrlFilter(settings.urlFilter, url)
  );
}

/**
 * Pause engineering: Fetch.requestPaused → hold in a queue → Forward / Edit & Forward / Block.
 *
 * A held request blocks the page, so there are safety valves: optional auto-forward timeout,
 * forward-everything on suspend/detach, and Fetch.disable when interception is switched off.
 */
export class Interceptor {
  private pending = new Map<string, Pending>(); // by row id
  private armed = new Map<number, string>(); // tab → pattern signature

  constructor(
    private ctx: Ctx,
    private rec: Recorder,
  ) {}

  pendingCount(tabId?: number): number {
    if (tabId === undefined) return this.pending.size;
    let count = 0;
    for (const request of this.pending.values()) {
      if (request.tabId === tabId) count++;
    }
    return count;
  }

  /** Reconcile Fetch.enable/disable with settings + rules for one tab. */
  async refresh(tabId: number): Promise<void> {
    if (!this.ctx.session.has(tabId)) return;
    const patterns = buildPatterns(this.ctx.settings(), this.ctx.rules());
    const sig = JSON.stringify(patterns);
    if (this.armed.get(tabId) === sig || (!this.armed.has(tabId) && patterns.length === 0)) return;
    try {
      if (patterns.length === 0) {
        await this.ctx.session.send(tabId, 'Fetch.disable');
        this.armed.delete(tabId);
        this.release(tabId); // Chrome continues anything still held when Fetch is disabled
      } else {
        await this.ctx.session.send(tabId, 'Fetch.enable', { patterns });
        this.armed.set(tabId, sig);
      }
    } catch (e) {
      this.ctx.notice({ level: 'error', text: `Could not change interception: ${msg(e)}`, tabId });
    }
  }

  async refreshAll(): Promise<void> {
    await Promise.all(this.ctx.session.active().map((t) => this.refresh(t)));
  }

  /** The session ended (detach / tab closed): held requests are gone or already continued by Chrome. */
  dropTab(tabId: number): void {
    this.armed.delete(tabId);
    this.release(tabId);
  }

  private release(tabId: number) {
    for (const [rowId, p] of this.pending) {
      if (p.tabId !== tabId) continue;
      clearTimeout(p.timer);
      this.pending.delete(rowId);
      const row = this.ctx.store.get(rowId);
      if (row) {
        row.fetchId = undefined;
        row.prefill = undefined;
        row.state = 'in-flight';
        this.ctx.touch(row);
      }
    }
  }

  async handle(tabId: number, method: string, params: unknown): Promise<void> {
    if (method === 'Fetch.requestPaused') await this.onPaused(tabId, params as Protocol.Fetch.RequestPausedEvent);
  }

  private async onPaused(tabId: number, ev: Protocol.Fetch.RequestPausedEvent): Promise<void> {
    try {
      // Response stage is detected by the presence of a status code / error reason (per the protocol spec).
      const stage: Stage =
        ev.responseStatusCode !== undefined || ev.responseErrorReason !== undefined ? 'response' : 'request';

      if (ev.responseErrorReason !== undefined) {
        // The request already failed on the network; nothing to edit.
        await this.ctx.session.send(tabId, 'Fetch.continueRequest', { requestId: ev.requestId });
        return;
      }

      const row = this.rec.rowForPaused(tabId, ev, stage);
      row.fetchId = ev.requestId;
      const reqOrig = this.requestOriginal(row);
      let resOrig: ResponseOriginal | undefined;

      if (stage === 'response') {
        row.response = {
          ...row.response,
          status: ev.responseStatusCode!,
          statusText: ev.responseStatusText ?? '',
          headers: fromEntries(ev.responseHeaders),
          mimeType: mimeFromContentType(getHeader(fromEntries(ev.responseHeaders), 'content-type')),
        };
        // Fetch the body NOW so the user can read it before deciding. If it fails (redirects,
        // streams) fall back to headers-only and disable body editing for this row.
        try {
          const r = await this.ctx.session.send(tabId, 'Fetch.getResponseBody', { requestId: ev.requestId });
          this.ctx.store.setBody(row.id, 'response', bodyFromCdp(r, row.response.mimeType ?? '', this.ctx.store.limits.bodyCap));
        } catch {
          row.response.body = { mimeType: row.response.mimeType ?? '', isBinary: false, truncated: false, evicted: true, byteLength: 0 };
        }
        resOrig = this.responseOriginal(row);
      }

      // Rules: auto rules apply silently; pause rules force a pause and prefill the editor.
      const ctxInfo = { url: row.url, method: row.method, resourceType: row.resourceType };
      const { auto, pause } = selectRules(this.ctx.rules(), ctxInfo, stage);
      const ruleSet = [...auto, ...pause];
      let prefill: EditPayload | undefined;
      let applied: string[] = [];
      if (ruleSet.length) {
        if (stage === 'request') {
          const r = applyRequestRules(this.toRequestEdit(reqOrig), ruleSet);
          prefill = { request: r.edit };
          applied = r.applied;
        } else {
          const r = applyResponseRules(this.toResponseEdit(resOrig!), ruleSet);
          prefill = { response: r.edit };
          applied = r.applied;
        }
        row.appliedRuleIds = [...new Set([...row.appliedRuleIds, ...applied])];
      }

      const shouldPause = pause.length > 0 || manualWants(this.ctx.settings(), stage, row.resourceType, row.url);
      const entry: Pending = { rowId: row.id, tabId, fetchId: ev.requestId, stage, reqOrig, resOrig };

      if (!shouldPause) {
        this.pending.set(row.id, entry);
        await this.forward(row.id, prefill); // auto: apply rule edits (or plain continue) and release
        return;
      }

      row.state = stage === 'request' ? 'pending-request' : 'pending-response';
      row.prefill = ruleSet.length ? prefill : undefined;
      const ms = this.ctx.settings().autoForwardMs;
      if (ms > 0) entry.timer = setTimeout(() => void this.forward(row.id, undefined), ms);
      this.pending.set(row.id, entry);
      this.ctx.touch(row);
    } catch (e) {
      // Never leave a request stuck because of our own bug.
      try {
        await this.ctx.session.send(tabId, 'Fetch.continueRequest', { requestId: ev.requestId });
      } catch {
        /* already gone */
      }
      this.ctx.notice({ level: 'error', text: `Interception error (request released): ${msg(e)}`, tabId });
    }
  }

  /** Release a held request, optionally with edits. */
  async forward(rowId: string, edit?: EditPayload): Promise<void> {
    const p = this.pending.get(rowId);
    const row = this.ctx.store.get(rowId);
    if (!p) return;
    this.pending.delete(rowId);
    clearTimeout(p.timer);
    try {
      if (p.stage === 'request') {
        const b = buildContinueRequest(p.fetchId, p.reqOrig, edit?.request);
        await this.ctx.session.send(p.tabId, 'Fetch.continueRequest', b.params as Protocol.Fetch.ContinueRequestRequest);
        if (b.changed && row) {
          row.edited = true;
          // reflect what is actually being sent
          if (b.params.url) row.url = b.params.url;
          if (b.params.method) row.method = b.params.method;
          if (edit?.request && b.params.headers) row.requestHeaders = edit.request.headers;
        }
        b.warnings.forEach((w) => this.ctx.notice({ level: 'warn', text: w, tabId: p.tabId }));
      } else {
        const a = buildResponseAction(p.fetchId, p.resOrig!, edit?.response);
        if (a.kind === 'fulfill') await this.ctx.session.send(p.tabId, 'Fetch.fulfillRequest', a.params);
        else if (a.kind === 'continueResponse') await this.ctx.session.send(p.tabId, 'Fetch.continueResponse', a.params);
        else await this.ctx.session.send(p.tabId, 'Fetch.continueRequest', a.params);
        if (a.changed && edit?.response && row) {
          row.edited = true;
          row.response = {
            ...row.response!,
            status: edit.response.status,
            statusText: edit.response.statusText,
            headers: edit.response.headers,
          };
          if (a.kind === 'fulfill' && edit.response.body !== undefined) {
            this.ctx.store.setBody(row.id, 'response', bodyFromCdp({ body: edit.response.body }, row.response.mimeType ?? '', this.ctx.store.limits.bodyCap));
          }
        }
      }
    } catch (e) {
      this.ctx.notice({ level: 'error', text: `Forward failed: ${msg(e)}`, tabId: p.tabId });
    }
    if (row) {
      row.fetchId = undefined;
      row.prefill = undefined;
      row.state = 'in-flight';
      this.ctx.touch(row);
    }
  }

  async block(rowId: string): Promise<void> {
    const p = this.pending.get(rowId);
    const row = this.ctx.store.get(rowId);
    if (!p || !row) return;
    this.pending.delete(rowId);
    clearTimeout(p.timer);
    try {
      await this.ctx.session.send(p.tabId, 'Fetch.failRequest', { requestId: p.fetchId, errorReason: 'BlockedByClient' });
    } catch (e) {
      this.ctx.notice({ level: 'error', text: `Block failed: ${msg(e)}`, tabId: p.tabId });
    }
    row.fetchId = undefined;
    row.prefill = undefined;
    row.state = 'blocked';
    row.endedAt = Date.now();
    this.ctx.touch(row);
  }

  async forwardAll(tabId?: number): Promise<void> {
    const held = [...this.pending].filter(([, request]) => tabId === undefined || request.tabId === tabId);
    await Promise.all(held.map(([id]) => this.forward(id)));
  }

  // ---- helpers ------------------------------------------------------------------------------

  private requestOriginal(row: CapturedRequest): RequestOriginal {
    const b = row.requestBody;
    return {
      method: row.method,
      url: row.url,
      headers: stripPseudo(row.requestHeaders),
      bodyText: b?.text,
      bodyIsBinary: !!b?.isBinary,
    };
  }

  private responseOriginal(row: CapturedRequest): ResponseOriginal {
    const r = row.response!;
    return {
      status: r.status,
      statusText: r.statusText,
      headers: r.headers,
      bodyText: r.body?.text,
      bodyIsBinary: !!r.body?.isBinary || !hasBodyContent(r.body) && !!r.body?.evicted,
    };
  }

  private toRequestEdit(o: RequestOriginal) {
    return { method: o.method, url: o.url, headers: o.headers as Hdr[], body: o.bodyText };
  }
  private toResponseEdit(o: ResponseOriginal) {
    return { status: o.status, statusText: o.statusText, headers: o.headers as Hdr[], body: o.bodyText };
  }
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
