import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { HarMode } from '../core/har';
import type { CapturedRequest, Rule, Settings } from '../core/types';
import { DEFAULT_SETTINGS } from '../core/types';
import { PORT_NAME, type BgMsg, type Notice, type TabStatus, type UiMsg } from '../core/protocol';

export interface UiState {
  connected: boolean;
  rows: Map<string, CapturedRequest>;
  pins: Map<string, CapturedRequest>;
  settings: Settings;
  rules: Rule[];
  tabs: TabStatus[];
  targetTabId?: number;
  targetHostname?: string;
  heldCount: number;
  detail?: CapturedRequest;
  pinnedDetail?: CapturedRequest;
  /** Full row fetched for a context-menu copy (does not change the selection). */
  peeked?: CapturedRequest;
  pinnedPeeked?: CapturedRequest;
  notices: (Notice & { key: number })[];
  har?: { key: number; json: string; count: number; tabId: number; mode: HarMode };
}

type Action = { type: 'msg'; m: BgMsg } | { type: 'connected'; v: boolean } | { type: 'dismiss'; key: number };

const initial: UiState = {
  connected: false,
  rows: new Map(),
  pins: new Map(),
  settings: DEFAULT_SETTINGS,
  rules: [],
  tabs: [],
  heldCount: 0,
  notices: [],
};

let noticeKey = 0;

function reduce(s: UiState, a: Action): UiState {
  if (a.type === 'connected') return { ...s, connected: a.v };
  if (a.type === 'dismiss') return { ...s, notices: s.notices.filter((n) => n.key !== a.key) };
  const m = a.m;
  switch (m.t) {
    case 'snapshot':
      return {
        ...s,
        connected: true,
        rows: new Map(m.requests.map((r) => [r.id, r])),
        pins: new Map(m.pins.map((r) => [r.id, r])),
        settings: m.settings,
        rules: m.rules,
        tabs: m.tabs,
        targetTabId: m.targetTabId,
        targetHostname: m.targetHostname,
        heldCount: m.heldCount,
        detail: undefined,
        peeked: undefined,
        pinnedDetail: undefined,
        pinnedPeeked: undefined,
      };
    case 'upserts': {
      const rows = new Map(s.rows);
      for (const r of m.reqs) rows.set(r.id, r);
      return { ...s, rows, heldCount: m.heldCount };
    }
    case 'removed': {
      const rows = new Map(s.rows);
      for (const id of m.ids) rows.delete(id);
      return { ...s, rows };
    }
    case 'tabs':
      return {
        ...s,
        tabs: m.tabs,
        targetTabId: m.targetTabId,
        targetHostname: m.targetHostname,
        heldCount: m.heldCount,
        detail: m.targetTabId === s.targetTabId ? s.detail : undefined,
        peeked: m.targetTabId === s.targetTabId ? s.peeked : undefined,
      };
    case 'settings':
      return { ...s, settings: m.settings };
    case 'rules':
      return { ...s, rules: m.rules };
    case 'pins':
      return { ...s, pins: new Map(m.pins.map((r) => [r.id, r])), pinnedDetail: undefined, pinnedPeeked: undefined };
    case 'detail':
      if (m.pinned) return s.pins.has(m.req.id) ? { ...s, pinnedDetail: m.req } : s;
      return m.req.tabId === s.targetTabId ? { ...s, detail: m.req } : s;
    case 'peeked':
      if (m.pinned) return s.pins.has(m.req.id) ? { ...s, pinnedPeeked: m.req } : s;
      return m.req.tabId === s.targetTabId ? { ...s, peeked: m.req } : s;
    case 'har':
      return { ...s, har: { key: ++noticeKey, json: m.json, count: m.count, tabId: m.tabId, mode: m.mode } };
    case 'notice': {
      // one notice per (text, tab): a repeat replaces the old one
      const rest = s.notices.filter((n) => !(n.text === m.notice.text && n.tabId === m.notice.tabId));
      return { ...s, notices: [...rest, { ...m.notice, key: ++noticeKey }].slice(-4) };
    }
  }
}

/** Port to the service worker: reconnects after worker restarts and heartbeats every 20 s to keep it alive. */
export function useBackground() {
  const [state, dispatch] = useReducer(reduce, initial);
  const portRef = useRef<chrome.runtime.Port | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const port = chrome.runtime.connect({ name: PORT_NAME });
      portRef.current = port;
      port.onMessage.addListener((m: BgMsg) => dispatch({ type: 'msg', m }));
      port.onDisconnect.addListener(() => {
        dispatch({ type: 'connected', v: false });
        if (alive) retry = setTimeout(connect, 500);
      });
      port.postMessage({ t: 'hello' } satisfies UiMsg);
      const wanted = new URLSearchParams(location.search).get('tab');
      if (wanted) port.postMessage({ t: 'target', tabId: Number(wanted) } satisfies UiMsg);
    };
    connect();
    const hb = setInterval(() => {
      try {
        portRef.current?.postMessage({ t: 'ping' } satisfies UiMsg);
      } catch {
        /* reconnecting */
      }
    }, 20_000);
    return () => {
      alive = false;
      clearTimeout(retry);
      clearInterval(hb);
      portRef.current?.disconnect();
    };
  }, []);

  const send = useCallback((m: UiMsg) => {
    try {
      portRef.current?.postMessage(m);
    } catch {
      /* worker restarting; the reconnect re-syncs */
    }
  }, []);
  const dismiss = useCallback((key: number) => dispatch({ type: 'dismiss', key }), []);
  return { state, send, dismiss };
}
