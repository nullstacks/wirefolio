import type { Body, CapturedRequest } from './types';
import { BODY_CAP, capBody, storedSize, stripBody } from './body';

export interface StoreLimits {
  perTab: number; // ring buffer length
  bodyCap: number; // bytes per body
  budget: number; // global body bytes before LRU eviction
}

export const DEFAULT_LIMITS: StoreLimits = {
  perTab: 2000,
  bodyCap: BODY_CAP,
  budget: 100 * 1024 * 1024,
};

/** Per-tab ring buffer of requests + a global LRU budget for bodies. */
export class RequestStore {
  private rows = new Map<string, CapturedRequest>();
  private order = new Map<number, string[]>();
  private lru = new Map<string, true>(); // insertion order = least-recently-used first
  private bytes = new Map<string, number>();
  private used = 0;

  constructor(public limits: StoreLimits = DEFAULT_LIMITS) {}

  /** Adds a row; returns ids dropped by the ring buffer. */
  add(req: CapturedRequest): string[] {
    this.rows.set(req.id, req);
    const ids = this.order.get(req.tabId) ?? [];
    ids.push(req.id);
    this.order.set(req.tabId, ids);
    const dropped: string[] = [];
    while (ids.length > this.limits.perTab) dropped.push(this.remove(ids.shift()!));
    return dropped;
  }

  get(id: string): CapturedRequest | undefined {
    return this.rows.get(id);
  }

  listTab(tabId: number): CapturedRequest[] {
    return (this.order.get(tabId) ?? []).map((id) => this.rows.get(id)!).filter(Boolean);
  }

  all(): CapturedRequest[] {
    return [...this.order.values()].flat().map((id) => this.rows.get(id)!);
  }

  /** Clears a tab's rows, except those in `keep` (e.g. requests that are currently held). Returns removed ids. */
  clear(tabId: number, keep?: Set<string>): string[] {
    const ids = this.order.get(tabId) ?? [];
    const kept = ids.filter((id) => keep?.has(id));
    if (kept.length) this.order.set(tabId, kept);
    else this.order.delete(tabId);
    return ids.filter((id) => !keep?.has(id)).map((id) => this.remove(id));
  }

  size(): number {
    return this.rows.size;
  }

  bodyBytesUsed(): number {
    return this.used;
  }

  /** Marks a row as recently used so LRU eviction spares it. */
  touch(id: string): void {
    if (this.lru.has(id)) {
      this.lru.delete(id);
      this.lru.set(id, true);
    }
  }

  /** Stores a body (capped), then evicts LRU bodies over budget. Returns evicted row ids. */
  setBody(id: string, which: 'request' | 'response', body: Body): string[] {
    const row = this.rows.get(id);
    if (!row) return [];
    const capped = capBody(body, this.limits.bodyCap);
    if (which === 'request') row.requestBody = capped;
    else if (row.response) row.response.body = capped;
    else return [];
    this.account(row);
    this.lru.delete(id);
    this.lru.set(id, true);
    return this.evict(id);
  }

  private account(row: CapturedRequest) {
    const now = storedSize(row.requestBody) + storedSize(row.response?.body);
    this.used += now - (this.bytes.get(row.id) ?? 0);
    this.bytes.set(row.id, now);
  }

  private evict(protectId: string): string[] {
    const evicted: string[] = [];
    for (const id of this.lru.keys()) {
      if (this.used <= this.limits.budget) break;
      if (id === protectId) continue;
      const row = this.rows.get(id);
      this.lru.delete(id);
      if (!row) continue;
      this.dropBodies(row);
      evicted.push(id);
    }
    return evicted;
  }

  private dropBodies(row: CapturedRequest) {
    const mark = (b: Body | undefined) =>
      b && { ...stripBody(b)!, evicted: true as const };
    row.requestBody = mark(row.requestBody);
    if (row.response) row.response.body = mark(row.response.body);
    this.account(row);
  }

  private remove(id: string): string {
    const row = this.rows.get(id);
    if (row) {
      this.used -= this.bytes.get(id) ?? 0;
      this.bytes.delete(id);
      this.lru.delete(id);
      this.rows.delete(id);
    }
    return id;
  }

  /** Metadata-only copy of a tab's rows (no bodies) for chrome.storage.session. */
  serializeMeta(tabId: number, limit = 500): CapturedRequest[] {
    return this.listTab(tabId)
      .slice(-limit)
      .map((r) => toMeta(r));
  }

  /** Re-load rows from a metadata mirror; bodies show as evicted instead of silently wrong. */
  restore(rows: CapturedRequest[]): void {
    for (const r of rows) {
      if (this.rows.has(r.id)) continue;
      const mark = (b: Body | undefined) => b && { ...stripBody(b)!, evicted: true as const };
      this.add({
        ...r,
        fetchId: undefined,
        prefill: undefined,
        state: r.state.startsWith('pending') || r.state === 'in-flight' ? 'failed' : r.state,
        requestBody: mark(r.requestBody),
        response: r.response && { ...r.response, body: mark(r.response.body) },
      });
    }
  }
}

export function toMeta(r: CapturedRequest): CapturedRequest {
  return {
    ...r,
    requestBody: stripBody(r.requestBody),
    response: r.response && { ...r.response, body: stripBody(r.response.body) },
  };
}
