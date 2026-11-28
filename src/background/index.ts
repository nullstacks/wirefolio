import { hasBodyContent } from '../core/body';
import { DEFAULT_SETTINGS, type CapturedRequest, type Rule, type Settings } from '../core/types';
import { PORT_NAME, type BgMsg, type Notice, type TabStatus, type UiMsg } from '../core/protocol';
import { RequestStore, toMeta } from '../core/store';
import { toHar } from '../core/har';
import { SessionManager, type DetachReason } from './session';
import { Recorder } from './recorder';
import { Interceptor } from './interceptor';
import type { Ctx } from './context';

/*
 * Service worker. ALL listeners are registered synchronously at top level (MV3 requirement) and
 * await `ready` before touching state, because Chrome may have restarted the worker.
 */

const store = new RequestStore();
const session = new SessionManager();
let settings: Settings = { ...DEFAULT_SETTINGS };
let rules: Rule[] = [];
let targetTabId: number | undefined;
let targetHostname: string | undefined;
let targetRevision = 0;
const selectedByPort = new Map<chrome.runtime.Port, string>();
const recording = new Set<number>();
let pins = new Map<string, CapturedRequest>();
const pinning = new Set<string>();
let pinWrites = Promise.resolve();
const ports = new Set<chrome.runtime.Port>();
const dirty = new Map<string, CapturedRequest>();
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let mirrorTimer: ReturnType<typeof setTimeout> | undefined;

const ctx: Ctx = {
  store,
  session,
  settings: () => settings,
  rules: () => rules,
  touch,
  clearRows,
  removed: (ids) => broadcast({ t: 'removed', ids }),
  notice: (notice) => broadcast({ t: 'notice', notice }),
  wantsBody: (id) => pins.has(id) || pinning.has(id) || [...selectedByPort.values()].includes(id),
};
const recorder = new Recorder(ctx);
const interceptor = new Interceptor(ctx, recorder);

// ---- UI plumbing ------------------------------------------------------------------------------

function post(port: chrome.runtime.Port, msg: BgMsg) {
  try {
    port.postMessage(msg);
  } catch {
    ports.delete(port);
    selectedByPort.delete(port);
  }
}
function broadcast(msg: BgMsg) {
  for (const p of ports) post(p, msg);
}

function tabStatuses(): TabStatus[] {
  const ids = new Set<number>([...recording]);
  if (targetTabId !== undefined) ids.add(targetTabId);
  return [...ids].map((tabId) => ({ tabId, recording: recording.has(tabId) }));
}
const targetHeldCount = () => targetTabId === undefined ? 0 : interceptor.pendingCount(targetTabId);
const broadcastTabs = () => broadcast({ t: 'tabs', tabs: tabStatuses(), targetTabId, targetHostname, heldCount: targetHeldCount() });

function hostnameOf(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname || undefined;
  } catch {
    return undefined;
  }
}

function setTarget(tab?: chrome.tabs.Tab) {
  if (targetTabId !== tab?.id) selectedByPort.clear();
  targetTabId = tab?.id;
  targetHostname = hostnameOf(tab?.url);
  broadcastTabs();
}

async function chooseTarget(tabId: number) {
  const revision = ++targetRevision;
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (revision === targetRevision && tab && !ownPage(tab.url)) setTarget(tab);
}

function touch(row: CapturedRequest) {
  dirty.set(row.id, row);
  flushTimer ??= setTimeout(flush, 50); // coalesce bursts of events
  scheduleMirror();
}

function flush() {
  flushTimer = undefined;
  const rows = [...dirty.values()];
  dirty.clear();
  if (!rows.length) return;
  broadcast({ t: 'upserts', reqs: rows.map(toMeta), heldCount: targetHeldCount() });
  for (const [port, selectedId] of selectedByPort) {
    const selected = rows.find((row) => row.id === selectedId);
    if (selected) post(port, { t: 'detail', req: selected });
  }
  refreshPins(rows);
  updateBadge();
}

/** Toolbar badge: held count (amber) wins; otherwise a red dot while recording. */
function updateBadge() {
  const pending = interceptor.pendingCount();
  void chrome.action.setBadgeText({ text: pending ? String(pending) : recording.size ? '●' : '' });
  void chrome.action.setBadgeBackgroundColor({ color: pending ? '#f0b33c' : '#e5484d' });
  void chrome.action.setBadgeTextColor?.({ color: pending ? '#261a00' : '#ffffff' });
}

function scheduleMirror() {
  mirrorTimer ??= setTimeout(async () => {
    mirrorTimer = undefined;
    try {
      const meta = [...new Set(store.all().map((r) => r.tabId))].flatMap((t) => store.serializeMeta(t, 400));
      await chrome.storage.session.set({ meta: meta.slice(-1200), recording: [...recording] });
    } catch {
      /* quota or worker shutting down: the mirror is best-effort */
    }
  }, 1500);
}

function snapshot(): BgMsg {
  return {
    t: 'snapshot',
    requests: store.all().map(toMeta),
    pins: [...pins.values()].map(toMeta),
    settings,
    rules,
    tabs: tabStatuses(),
    targetTabId,
    targetHostname,
    heldCount: targetHeldCount(),
  };
}

/** Clear a tab's list. Held requests are never removed: the user still has to answer them. */
function clearRows(tabId: number, extraKeep?: Set<string>) {
  const keep = new Set(extraKeep);
  for (const r of store.listTab(tabId)) if (r.state === 'pending-request' || r.state === 'pending-response') keep.add(r.id);
  const ids = store.clear(tabId, keep);
  recorder.forget(ids);
  if (ids.length) broadcast({ t: 'removed', ids });
  scheduleMirror();
}

// ---- pinned requests ---------------------------------------------------------------------------

function pinSnapshot(row: CapturedRequest, previous?: CapturedRequest): CapturedRequest {
  const snapshot = structuredClone(row);
  delete snapshot.fetchId;
  delete snapshot.prefill;
  delete snapshot.networkId;
  if (!hasBodyContent(snapshot.requestBody) && hasBodyContent(previous?.requestBody)) snapshot.requestBody = previous?.requestBody;
  if (snapshot.response && !hasBodyContent(snapshot.response.body) && hasBodyContent(previous?.response?.body)) {
    snapshot.response.body = previous?.response?.body;
  }
  return snapshot;
}

function changePins(change: (next: Map<string, CapturedRequest>) => boolean | Promise<boolean>) {
  // A pin finishing its capture and an unpin from another panel can arrive together.
  pinWrites = pinWrites.then(async () => {
    const next = new Map(pins);
    if (!await change(next)) return;
    await chrome.storage.local.set({ pinnedRequests: [...next.values()] });
    pins = next;
    broadcast({ t: 'pins', pins: [...pins.values()].map(toMeta) });
  }).catch(() => {
    broadcast({ t: 'notice', notice: { level: 'error', text: 'Could not save pinned requests. Try unpinning an older request to free space.' } });
  });
  return pinWrites;
}

function finished(row: CapturedRequest): boolean {
  return row.state === 'complete' || row.state === 'failed' || row.state === 'blocked';
}

function refreshPins(rows: CapturedRequest[]) {
  const candidates = rows.filter((row) => (pins.has(row.id) || pinning.has(row.id)) && finished(row));
  if (!candidates.length) return;
  void changePins((next) => {
    let changed = false;
    for (const row of candidates) {
      const saved = next.get(row.id);
      if (!saved) continue;
      const newBody = !hasBodyContent(saved.response?.body) && hasBodyContent(row.response?.body);
      if (finished(saved) && !newBody && (!row.edited || saved.edited)) continue;
      next.set(row.id, pinSnapshot(row, saved));
      changed = true;
    }
    return changed;
  });
}

// ---- recording --------------------------------------------------------------------------------

async function startRecording(tabId: number) {
  if (recording.has(tabId)) return;
  try {
    await session.attach(tabId);
    recording.add(tabId);
    await interceptor.refresh(tabId);
    syncKeepAlive();
    scheduleMirror();
    updateBadge();
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    broadcast({
      t: 'notice',
      notice: {
        level: 'error',
        tabId,
        text: /another debugger/i.test(m)
          ? 'Another debugger is attached to this tab (usually DevTools). Close DevTools and click Record again.'
          : /cannot attach|not allowed/i.test(m)
            ? 'Chrome does not allow debugging this kind of page (chrome:// pages, the Web Store, other extensions).'
            : `Could not start recording: ${m}`,
      },
    });
  }
  broadcastTabs();
}

async function stopRecording(tabId: number) {
  if (!recording.has(tabId)) return;
  try {
    await session.send(tabId, 'Fetch.disable'); // releases anything still held
  } catch {
    /* ignore */
  }
  await session.detach(tabId);
  recording.delete(tabId);
  interceptor.dropTab(tabId);
  syncKeepAlive();
  scheduleMirror();
  updateBadge();
  broadcastTabs();
}

function syncKeepAlive() {
  if (recording.size) void chrome.alarms.create('netforge-keepalive', { periodInMinutes: 0.5 });
  else void chrome.alarms.clear('netforge-keepalive');
}

function onDetached(tabId: number, reason: DetachReason) {
  recording.delete(tabId);
  interceptor.dropTab(tabId);
  syncKeepAlive();
  updateBadge();
  const devtools = reason === 'canceled_by_user' || reason === 'replaced_with_devtools';
  if (devtools) {
    const notice: Notice = {
      level: 'warn',
      tabId,
      action: 'resume',
      text: 'Capture stopped — DevTools was opened for this tab (or the debugging banner was dismissed). Held requests were released.',
    };
    broadcast({ t: 'notice', notice });
  }
  broadcastTabs();
  scheduleMirror();
}

// ---- messages ---------------------------------------------------------------------------------

async function handleMessage(port: chrome.runtime.Port, m: UiMsg) {
  switch (m.t) {
    case 'hello':
      return post(port, snapshot());
    case 'ping':
      return;
    case 'target':
      return chooseTarget(m.tabId);
    case 'record':
      return startRecording(m.tabId);
    case 'stop':
      return stopRecording(m.tabId);
    case 'settings': {
      settings = { ...settings, ...m.patch };
      await chrome.storage.local.set({ settings });
      await interceptor.refreshAll();
      return broadcast({ t: 'settings', settings });
    }
    case 'forward':
      return interceptor.forward(m.id, m.edit);
    case 'block':
      return interceptor.block(m.id);
    case 'forwardAll':
      await interceptor.forwardAll(m.tabId);
      updateBadge();
      return broadcastTabs();
    case 'pin': {
      const row = store.get(m.id);
      if (!row) {
        return post(port, { t: 'notice', notice: { level: 'warn', text: 'This request is no longer in the capture log.' } });
      }
      pinning.add(m.id);
      try {
        return await changePins(async (next) => {
          if (next.has(m.id)) return false;
          if (row.state === 'complete' && row.response && !row.response.body && session.has(row.tabId)) {
            await recorder.fetchBody(row.id);
          }
          next.set(m.id, pinSnapshot(row));
          return true;
        });
      } finally {
        pinning.delete(m.id);
      }
    }
    case 'unpin':
      return changePins((next) => next.delete(m.id));
    case 'select': {
      if (m.pinned) {
        const row = m.id ? pins.get(m.id) : undefined;
        if (row) post(port, { t: 'detail', req: row, pinned: true });
        return;
      }
      const row = m.id ? store.get(m.id) : undefined;
      if (!row) {
        selectedByPort.delete(port);
        return;
      }
      selectedByPort.set(port, row.id);
      store.touch(row.id);
      if (row.state === 'complete' && row.response && !row.response.body && session.has(row.tabId)) {
        await recorder.fetchBody(row.id);
      }
      if (selectedByPort.get(port) === row.id) post(port, { t: 'detail', req: row });
      return;
    }
    case 'peek': {
      const row = m.pinned ? pins.get(m.id) : store.get(m.id);
      if (row) post(port, { t: 'peeked', req: row, pinned: m.pinned });
      return;
    }
    case 'reload': {
      if (m.record) await startRecording(m.tabId);
      try {
        await chrome.tabs.reload(m.tabId);
      } catch {
        /* tab went away */
      }
      return;
    }
    case 'fetchBody': {
      await recorder.fetchBody(m.id);
      const row = store.get(m.id);
      if (row) post(port, { t: 'detail', req: row });
      return;
    }
    case 'clear':
      return clearRows(m.tabId);
    case 'exportHar': {
      const rows = store.listTab(m.tabId);
      return post(port, { t: 'har', json: JSON.stringify(toHar(rows, m.mode), null, 2), count: rows.length, tabId: m.tabId, mode: m.mode });
    }
    case 'rules': {
      rules = m.rules;
      await chrome.storage.local.set({ rules });
      await interceptor.refreshAll();
      return broadcast({ t: 'rules', rules });
    }
  }
}

// ---- top-level listeners ----------------------------------------------------------------------

const ready: Promise<void> = (async () => {
  const local = await chrome.storage.local.get(['settings', 'rules', 'pinnedRequests']);
  settings = { ...DEFAULT_SETTINGS, ...(local.settings as Partial<Settings> | undefined) };
  rules = (local.rules as Rule[] | undefined) ?? [];
  if (Array.isArray(local.pinnedRequests)) {
    pins = new Map((local.pinnedRequests as CapturedRequest[]).map((row) => [row.id, row]));
  }
  const sess = await chrome.storage.session.get(['meta', 'recording']);
  if (Array.isArray(sess.meta)) store.restore(sess.meta as CapturedRequest[]); // bodies show as evicted
  for (const tabId of (sess.recording as number[] | undefined) ?? []) {
    if (await session.adopt(tabId)) {
      // A previous worker may have left Fetch enabled with nobody to answer pauses: reset it.
      try {
        await session.send(tabId, 'Fetch.disable');
      } catch {
        /* ignore */
      }
      recording.add(tabId);
      await interceptor.refresh(tabId);
    }
  }
  setTarget(await findTarget());
  syncKeepAlive();
})();

session.onEvent((tabId, method, params) => {
  void ready.then(() => {
    if (method.startsWith('Fetch.')) void interceptor.handle(tabId, method, params);
    else recorder.handle(tabId, method, params);
  });
});
session.onDetach((tabId, reason) => void ready.then(() => onDetached(tabId, reason)));

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT_NAME) return;
  ports.add(port);
  port.onMessage.addListener((m: UiMsg) => void ready.then(() => handleMessage(port, m)));
  port.onDisconnect.addListener(() => {
    ports.delete(port);
    selectedByPort.delete(port);
  });
});

const ownPage = (url?: string) => !!url && url.startsWith(chrome.runtime.getURL(''));

async function findTarget(): Promise<chrome.tabs.Tab | undefined> {
  const tabs = await chrome.tabs.query({ active: true });
  const candidates = tabs.filter((t) => !ownPage(t.url) && t.id !== undefined);
  const w = await chrome.windows.getLastFocused().catch(() => undefined);
  return candidates.find((t) => t.windowId === w?.id) ?? candidates[0];
}

chrome.tabs.onActivated.addListener(({ tabId }) => void ready.then(() => chooseTarget(tabId)));
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url === undefined) return;
  void ready.then(() => {
    if (tabId === targetTabId) setTarget(tab);
  });
});
chrome.tabs.onRemoved.addListener((tabId) =>
  void ready.then(() => {
    if (recording.delete(tabId)) {
      interceptor.dropTab(tabId);
      syncKeepAlive();
      updateBadge();
    }
    if (targetTabId === tabId) setTarget();
    else broadcastTabs();
  }),
);

// A held request blocks its page: release everything if the worker is going away.
chrome.runtime.onSuspend.addListener(() => void interceptor.forwardAll());

// Alarm wake-ups are the secondary keep-alive while capture is armed (the panel heartbeat is primary).
chrome.alarms.onAlarm.addListener(() => void ready);

// Side panel opens from the toolbar button; a detachable window is one menu click away.
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

function openWindow() {
  void chrome.windows.create({ url: 'sidepanel.html?window=1', type: 'popup', width: 1280, height: 860 });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'nf-window', title: 'Open Wirefolio in a window', contexts: ['action'] });
    chrome.contextMenus.create({ id: 'nf-record', title: 'Record this tab', contexts: ['action'] });
  });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'nf-window') openWindow();
  if (info.menuItemId === 'nf-record' && tab?.id !== undefined) {
    const id = tab.id;
    void ready.then(() => startRecording(id));
  }
});
