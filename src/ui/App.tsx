import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { HarMode } from '../core/har';
import type { CapturedRequest, InterceptMode, Rule } from '../core/types';
import { generate, type CodeKind, type PythonLibrary, type Shell } from '../core/codegen';
import { newRule } from '../core/rules';
import { SavedFilters, type SavedFilter } from './SavedFilters';
import { useBackground } from './useBackground';
import { CHIPS, TYPE_CHIPS, compareBy, matchesFilter, type Chip, type Sort, type SortKey, type TypeChip } from './filter';
import { copyText, fmtSize, fmtTime, splitUrl, statusClass, statusLabel } from './fmt';
import { Detail, TABS, type Tab } from './Detail';
import { RulesPanel } from './RulesPanel';
import { Icon } from './Icons';
import { Logo } from './Logo';

function PanelDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    const trigger = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog className="dialog" aria-label={title} ref={dialog}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <h3>{title}</h3>
      {children}
    </dialog>
  );
}

function RequestMenu({ x, y, close, children }: { x: number; y: number; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current!;
    menu.style.left = Math.max(6, Math.min(x, window.innerWidth - menu.offsetWidth - 6)) + 'px';
    menu.style.top = Math.max(6, Math.min(y, window.innerHeight - menu.offsetHeight - 6)) + 'px';
    menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [x, y]);
  return (
    <div ref={ref} className="ctxmenu" role="menu" aria-label="Request actions" onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape' || event.key === 'Tab') {
          event.preventDefault();
          event.stopPropagation();
          close();
          return;
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
        const from = items.indexOf(document.activeElement as HTMLElement);
        const to = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
          (from + items.length + (event.key === 'ArrowUp' ? -1 : 1)) % items.length;
        items[to]?.focus();
      }}>
      {children}
    </div>
  );
}

const ROW_H = 28;
const isWindow = new URLSearchParams(location.search).get('window') === '1';
type Theme = 'auto' | 'light' | 'dark';

const stored = (k: string) => {
  try {
    return localStorage.getItem('netforge.' + k) !== null;
  } catch {
    return false;
  }
};
/** useState that survives closing the panel (per-extension localStorage). */
function usePref<T>(key: string, init: T): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => {
    try {
      const raw = localStorage.getItem('netforge.' + key);
      return raw === null ? init : (JSON.parse(raw) as T);
    } catch {
      return init;
    }
  });
  const update = useCallback(
    (n: T) => {
      set(n);
      try {
        localStorage.setItem('netforge.' + key, JSON.stringify(n));
      } catch {
        /* storage unavailable */
      }
    },
    [key],
  );
  return [v, update];
}

const SHORTCUTS: [string, string][] = [
  ['r', 'Start / stop recording'],
  ['x', 'Clear the list'],
  ['j / k', 'Next / previous request'],
  ['↑ / ↓', 'Move through the focused request list'],
  ['/', 'Focus the filter'],
  ['c · p · f', 'Copy as cURL · Python · fetch'],
  ['Enter', 'Open request details or forward a held request from the focused list'],
  ['Esc', 'Close details, menus, dialogs'],
  ['?', 'Show this list'],
  ['Right-click · Shift+F10', 'Open request actions'],
];

const MODES: { v: InterceptMode; label: string; hint: string }[] = [
  { v: 'off', label: 'Off', hint: 'Observe only. Nothing is ever held.' },
  { v: 'requests', label: 'Requests', hint: 'Hold requests before they are sent' },
  { v: 'responses', label: 'Responses', hint: 'Hold responses before the page receives them' },
  { v: 'both', label: 'Both', hint: 'Hold requests and responses' },
];

const COLUMNS: { key: SortKey; label: string; cls?: string }[] = [
  { key: 'method', label: 'Method' },
  { key: 'url', label: 'URL' },
  { key: 'status', label: 'Status' },
  { key: 'type', label: 'Type', cls: 'c-type' },
  { key: 'size', label: 'Size', cls: 'c-size' },
  { key: 'dur', label: 'Time', cls: 'c-time' },
];

function ruleFromRequest(r: CapturedRequest): Rule {
  let glob = r.url;
  try {
    const u = new URL(r.url);
    glob = `${u.origin}${u.pathname}*`;
  } catch {
    /* keep the full url */
  }
  return newRule({ name: `${r.method} ${splitUrl(r.url).path.split('?')[0].slice(0, 40)}`, match: { urlGlob: glob, methods: [r.method] }, timing: 'pause-request', request: {} });
}

export default function App() {
  const { state, send, dismiss } = useBackground();
  const [selectedId, setSelectedId] = useState<string>();
  const [filter, setFilter] = usePref('filter', '');
  const [chips, setChips] = useState<Set<Chip>>(new Set());
  const [types, setTypes] = useState<Set<TypeChip>>(new Set());
  const [savedFilters, setSavedFilters] = usePref<SavedFilter[]>('savedFilters', []);
  const [showSavedFilters, setShowSavedFilters] = useState(false);
  const [view, setView] = useState<'requests' | 'rules'>('requests');
  const [showPinned, setShowPinned] = useState(false);
  const pinnedView = view === 'requests' && showPinned;
  const [savedTab, setTab] = usePref<Tab>('tab', 'Headers');
  const tab = TABS.includes(savedTab) ? savedTab : 'Headers';
  const [shell, setShell] = usePref<Shell>('shell', 'bash');
  const [pythonLibrary, setPythonLibrary] = usePref<PythonLibrary>('pythonLibrary', 'requests');
  const [includeAllHeaders, setIncludeAllHeaders] = usePref('includeAllHeaders', false);
  const [previewsEnabled, setPreviewsEnabled] = usePref('responsePreviews', true);
  const [theme, setTheme] = usePref<Theme>('theme', 'auto');
  const [sort, setSort] = usePref<Sort>('sort', { key: 'time', dir: 1 });
  const [split, setSplit] = usePref<number>('split', 640);
  const [splitLive, setSplitLive] = useState<number>();
  const [seed, setSeed] = useState<Rule>();
  const [toast, setToast] = useState<string>();
  const toastTimer = useRef<number>(undefined);
  const [exportStatus, setExportStatus] = useState<string>();
  const [reviewFullHar, setReviewFullHar] = useState(false);
  const fullHarButton = useRef<HTMLButtonElement>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showNarrowDetail, setShowNarrowDetail] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; id: string }>();
  const [pendingCopy, setPendingCopy] = useState<{ id: string; kind: CodeKind }>();
  const filterRef = useRef<HTMLInputElement>(null);

  // Default shell follows the platform (PowerShell on Windows) until the user picks one.
  useEffect(() => {
    if (!stored('shell')) chrome.runtime.getPlatformInfo().then((p) => p.os === 'win' && setShell('powershell')).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = document.documentElement;
    if (theme === 'auto') el.removeAttribute('data-theme');
    else el.setAttribute('data-theme', theme);
  }, [theme]);

  const target = state.targetTabId;
  const targetLabel = state.targetHostname ?? (target === undefined ? 'No tab selected' : 'This tab');
  const recording = state.tabs.find((t) => t.tabId === target)?.recording ?? false;

  const rows = useMemo(
    () => [...state.rows.values()].filter((r) => r.tabId === target).sort((a, b) => a.startedAt - b.startedAt),
    [state.rows, target],
  );
  const displayedRows = useMemo(
    () => pinnedView ? [...state.pins.values()].sort((a, b) => a.startedAt - b.startedAt) : rows,
    [pinnedView, state.pins, rows],
  );
  const visible = useMemo(
    () => pinnedView ? displayedRows : displayedRows.filter((r) => matchesFilter(r, filter, chips, types)),
    [displayedRows, pinnedView, filter, chips, types],
  );
  const defaultSort = sort.key === 'time' && sort.dir === 1;
  const list = useMemo(() => (defaultSort ? visible : [...visible].sort(compareBy(sort))), [visible, sort, defaultSort]);
  const heldCount = state.heldCount;
  const filtersActive = !!filter.trim() || chips.size > 0 || types.size > 0;

  const selectedPin = pinnedView && selectedId ? state.pins.get(selectedId) : undefined;
  const selected: CapturedRequest | undefined = useMemo(() => {
    if (pinnedView) return state.pinnedDetail?.id === selectedPin?.id ? state.pinnedDetail : selectedPin;
    const row = selectedId ? state.rows.get(selectedId) : undefined;
    if (!row || row.tabId !== target) return undefined;
    return state.detail?.id === row.id ? state.detail : row;
  }, [pinnedView, selectedPin, selectedId, state.pinnedDetail, state.detail, state.rows, target]);

  const select = useCallback(
    (id: string | undefined) => {
      setSelectedId(id);
      if (!pinnedView) send({ t: 'select', id });
    },
    [pinnedView, send],
  );

  useEffect(() => {
    if (selectedPin) send({ t: 'select', id: selectedPin.id, pinned: true });
  }, [selectedPin, send]);

  useEffect(() => {
    setReviewFullHar(false);
    setExportStatus(undefined);
  }, [target]);

  const selectionTarget = pinnedView ? undefined : target;
  useEffect(() => {
    setSelectedId(undefined);
    setShowNarrowDetail(false);
    setPendingCopy(undefined);
    setMenu(undefined);
    send({ t: 'select' });
  }, [selectionTarget, pinnedView, send]);

  const flash = useCallback((m: string) => {
    setToast(m);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(undefined), 1500);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  useEffect(() => setUrlDraft(state.settings.urlFilter), [state.settings.urlFilter]);

  useEffect(() => {
    if (!state.har) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([state.har.json], { type: 'application/json' }));
    a.download = `wirefolio-${state.har.mode}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.har`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 0);
    setExportStatus(`Exported ${state.har.count} requests as HAR`);
  }, [state.har?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- copy helpers (also used by the context menu, which fetches the full row first)
  const doCopy = useCallback(
    async (req: CapturedRequest, kind: CodeKind) => {
      const label = kind === 'curl' ? 'cURL' : kind === 'python' ? 'Python' : 'fetch';
      if (await copyText(generate(kind, req, { shell, pythonLibrary, includeAllHeaders }))) flash(`Copied ${label}`);
    },
    [shell, pythonLibrary, includeAllHeaders, flash],
  );
  const copyDetail = pinnedView ? state.pinnedDetail : state.detail;
  const peeked = pinnedView ? state.pinnedPeeked : state.peeked;
  const copyRow = useCallback((id: string, kind: CodeKind) => {
    if (copyDetail?.id === id) void doCopy(copyDetail, kind);
    else {
      setPendingCopy({ id, kind });
      send({ t: 'peek', id, pinned: pinnedView });
    }
  }, [copyDetail, doCopy, pinnedView, send]);
  useEffect(() => {
    if (pendingCopy && peeked?.id === pendingCopy.id && (pinnedView || peeked.tabId === target)) {
      void doCopy(peeked, pendingCopy.kind);
      setPendingCopy(undefined);
    }
  }, [peeked, pendingCopy, doCopy, target, pinnedView]);

  // ---- waterfall axis + totals
  const axis = useMemo(() => {
    if (!visible.length) return { t0: 0, total: 1 };
    let t0 = Infinity;
    let t1 = 0;
    for (const r of visible) {
      t0 = Math.min(t0, r.startedAt);
      t1 = Math.max(t1, r.endedAt ?? r.startedAt);
    }
    return { t0, total: Math.max(1, t1 - t0) };
  }, [visible]);
  const transferred = useMemo(() => visible.reduce((n, r) => n + (r.transferSize ?? 0), 0), [visible]);

  // ---- virtual list; "stick to bottom unless the user scrolled up" only for the default order
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const virt = useVirtualizer({ count: list.length, getScrollElement: () => scroller.current, estimateSize: () => ROW_H, overscan: 12 });
  useEffect(() => {
    if (!pinnedView && defaultSort && stick.current && list.length) virt.scrollToIndex(list.length - 1, { align: 'end' });
  }, [list.length, defaultSort, pinnedView]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (pinnedView) scroller.current?.scrollTo({ top: 0 });
  }, [pinnedView]);
  const virtualRows = virt.getVirtualItems();
  const activeRowId = virtualRows.some(({ index }) => list[index]?.id === selected?.id) ? selected?.id : undefined;
  const onScroll = () => {
    const el = scroller.current!;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < ROW_H * 2;
  };

  const toggleRecord = useCallback(() => {
    if (target === undefined) return;
    send({ t: recording ? 'stop' : 'record', tabId: target });
  }, [target, recording, send]);
  const clearAll = useCallback(() => target !== undefined && send({ t: 'clear', tabId: target }), [target, send]);
  const reload = () => target !== undefined && send({ t: 'reload', tabId: target, record: !recording });

  const exportHar = (mode: HarMode) => {
    if (target === undefined) return;
    setExportStatus(undefined);
    send({ t: 'exportHar', tabId: target, mode });
  };

  // ---- keyboard
  const moveSelection = useCallback((step: number) => {
    const current = list.findIndex((row) => row.id === selected?.id);
    const index = current === -1 ? 0 : Math.max(0, Math.min(list.length - 1, current + step));
    const next = list[index];
    if (!next) return;
    if (!isWindow) scroller.current?.focus({ preventScroll: true });
    select(next.id);
    virt.scrollToIndex(index);
  }, [list, selected?.id, select, virt]);

  const onListKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    if (activeRowId && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
      const row = document.getElementById('request-' + activeRowId)?.getBoundingClientRect();
      if (row) {
        e.preventDefault();
        setMenu({ id: activeRowId, x: row.left + 12, y: row.bottom });
      }
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      moveSelection(e.key === 'ArrowUp' ? -1 : 1);
    } else if (e.key === 'Enter' && selected && activeRowId === selected.id) {
      e.preventDefault();
      if (e.repeat) return;
      if (!pinnedView && (selected.state === 'pending-request' || selected.state === 'pending-response')) {
        send({ t: 'forward', id: selected.id });
      } else if (!isWindow) {
        setShowNarrowDetail(true);
      }
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (showHelp || showSettings) return;
      const t = e.target as HTMLElement;
      const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable;
      if (e.key === 'Escape') {
        if (typing) return t.blur();
        if (menu) return setMenu(undefined);
        if (showSavedFilters) return setShowSavedFilters(false);
        if (!isWindow && showNarrowDetail) {
          setShowNarrowDetail(false);
          requestAnimationFrame(() => scroller.current?.focus({ preventScroll: true }));
        } else if (selectedId) {
          select(undefined);
        }
        return;
      }
      if (menu || typing || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.defaultPrevented) return;
      if (e.key === '?') return setShowHelp((v) => !v);
      if (view !== 'requests') return;
      if (e.key === 'r') toggleRecord();
      else if (e.key === 'x' && !pinnedView) clearAll();
      else if (e.key === 'j' || e.key === 'k') {
        moveSelection(e.key === 'j' ? 1 : -1);
      } else if (e.key === '/' && !pinnedView) {
        e.preventDefault();
        filterRef.current?.focus();
      } else if ((e.key === 'c' || e.key === 'p' || e.key === 'f') && selected) {
        copyRow(selected.id, e.key === 'c' ? 'curl' : e.key === 'p' ? 'python' : 'fetch');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, selected, view, pinnedView, menu, showHelp, showSettings, showSavedFilters, showNarrowDetail, select, moveSelection, toggleRecord, clearAll, copyRow]);

  // close the context menu on any outside interaction
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(undefined);
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [menu]);

  const toggleChip = (c: Chip) =>
    setChips((prev) => {
      const n = new Set(prev);
      n.has(c) ? n.delete(c) : n.add(c);
      return n;
    });
  const toggleType = (c: TypeChip) =>
    setTypes((prev) => {
      const n = new Set(prev);
      n.has(c) ? n.delete(c) : n.add(c);
      return n;
    });
  const clearFilters = () => {
    setFilter('');
    setChips(new Set());
    setTypes(new Set());
  };
  const applySavedFilter = (saved: SavedFilter) => {
    setFilter(saved.text);
    setChips(new Set(saved.chips));
    setTypes(new Set(saved.types));
    flash(`Applied filter: ${saved.name}`);
  };
  const saveCurrentFilter = (name: string) => {
    const saved: SavedFilter = { name, text: filter, chips: [...chips], types: [...types] };
    const exists = (entry: SavedFilter) => entry.name.toLowerCase() === name.toLowerCase();
    setSavedFilters(savedFilters.some(exists) ? savedFilters.map((entry) => exists(entry) ? saved : entry) : [...savedFilters, saved]);
    flash(`Saved filter: ${name}`);
  };
  const saveUrlFilter = () => {
    if (urlDraft !== state.settings.urlFilter) send({ t: 'settings', patch: { urlFilter: urlDraft } });
  };
  const closeSettings = () => {
    saveUrlFilter();
    setShowSettings(false);
    setReviewFullHar(false);
    setExportStatus(undefined);
  };
  const closeHarReview = () => {
    setReviewFullHar(false);
    requestAnimationFrame(() => fullHarButton.current?.focus({ preventScroll: true }));
  };
  const sortBy = (key: SortKey) => setSort(sort.key === key ? { key, dir: (sort.dir * -1) as 1 | -1 } : { key, dir: key === 'time' || key === 'method' || key === 'url' || key === 'type' ? 1 : -1 });

  const popOut = () => void chrome.windows.create({ url: `sidepanel.html?window=1${target ? `&tab=${target}` : ''}`, type: 'popup', width: 1280, height: 860 });

  // ---- draggable split between list and details (window layout)
  const startDrag = (e: ReactPointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setSplitLive(Math.max(360, Math.min(window.innerWidth - 340, ev.clientX)));
    const up = (ev: PointerEvent) => {
      el.releasePointerCapture(e.pointerId);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      setSplit(Math.max(360, Math.min(window.innerWidth - 340, ev.clientX)));
      setSplitLive(undefined);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const closeMenu = () => {
    setMenu(undefined);
    scroller.current?.focus({ preventScroll: true });
  };
  const closeDetail = () => {
    if (isWindow) {
      select(undefined);
    } else {
      setShowNarrowDetail(false);
      requestAnimationFrame(() => scroller.current?.focus({ preventScroll: true }));
    }
  };
  const detailOpen = view === 'requests' && !!selected && (isWindow || showNarrowDetail);
  const menuCandidate = menu ? (pinnedView ? state.pins : state.rows).get(menu.id) : undefined;
  const menuRow = pinnedView || menuCandidate?.tabId === target ? menuCandidate : undefined;
  const menuPinned = menuRow && state.pins.has(menuRow.id);
  const menuHeld = !pinnedView && menuRow && (menuRow.state === 'pending-request' || menuRow.state === 'pending-response');
  const rulesOn = state.rules.filter((r) => r.enabled).length;
  const splitW = splitLive ?? split;

  return (
    <div className={`app ${isWindow ? 'two-pane' : 'one-pane'}`}>
      <header className="toolbar" role="toolbar" aria-label="Wirefolio controls">
        <div className="row">
          <span className="brand"><Logo size={22} /> Wirefolio</span>
          <button
            className={`ibtn rec ${recording ? 'on' : ''}`}
            aria-label={recording ? 'Stop recording' : 'Record'}
            title={recording ? 'Stop recording (r)' : target === undefined ? 'Open a web page first' : 'Record this tab (r)'}
            disabled={target === undefined}
            onClick={toggleRecord}
          >
            <Icon name={recording ? 'stop' : 'record'} size={18} />
          </button>
          <button className="ibtn" aria-label={recording ? 'Reload page' : 'Record and reload'} title={recording ? 'Reload the page' : 'Record and reload the page'} disabled={target === undefined} onClick={reload}>
            <Icon name="reload" />
          </button>
          <button className="ibtn" aria-label="Clear" title="Clear the list (x). Held requests are kept." disabled={pinnedView} onClick={clearAll}>
            <Icon name="clear" />
          </button>
          <span className="vsep" aria-hidden />
          <label className="inline" title="Keep the list when the page navigates">
            <input type="checkbox" checked={!state.settings.clearOnNavigate} onChange={(e) => send({ t: 'settings', patch: { clearOnNavigate: !e.target.checked } })} /> Preserve log
          </label>
          <span className="spacer" />
          {!pinnedView && target !== undefined && heldCount > 0 && (
            <>
              <button className="held-badge" onClick={() => toggleChip('held')} aria-label={`${heldCount} held`} title="Show held requests">
                <Icon name="pause" size={12} /> {heldCount} held
              </button>
              <button onClick={() => send({ t: 'forwardAll', tabId: target })} title="Release all held requests in this tab unchanged">Forward all</button>
            </>
          )}
          <button
            className="pinned-toggle"
            aria-pressed={pinnedView}
            aria-label="Pinned requests"
            onClick={() => { setView('requests'); setShowNarrowDetail(false); setShowPinned(!pinnedView); }}
          >
            <Icon name="pin" size={14} /> Pinned{state.pins.size > 0 && ` (${state.pins.size})`}
          </button>
          <button className={`ibtn ${view === 'rules' ? 'on' : ''}`} aria-label={`Rules${rulesOn ? ` (${rulesOn})` : ''}`} title="Rules: rewrite or hold matching requests automatically" onClick={() => { setShowNarrowDetail(false); setView(view === 'rules' ? 'requests' : 'rules'); }}>
            <Icon name="rules" />
            {rulesOn > 0 && <span className="count">{rulesOn}</span>}
          </button>
          <button className={`ibtn ${showSettings ? 'on' : ''}`} aria-label="Settings" aria-expanded={showSettings} title="Settings" onClick={() => setShowSettings(!showSettings)}>
            <Icon name="sliders" />
          </button>
          {!isWindow && (
            <button className="ibtn" aria-label="Pop out" title="Open in a larger window" onClick={popOut}>
              <Icon name="popout" />
            </button>
          )}
        </div>

        {view === 'requests' && !pinnedView && (!detailOpen || isWindow) && (
          <>
            <div className="row">
              <div className="search">
                <Icon name="search" size={14} />
                <input
                  ref={filterRef}
                  aria-label="Filter requests"
                  placeholder="Filter requests"
                  title="Plain text, or: method:post  status:404  type:xhr  domain:example.com  -exclude"
                  value={filter}
                  spellCheck={false}
                  onChange={(e) => setFilter(e.target.value)}
                />
                {filter && (
                  <button className="x" aria-label="Clear filter" onClick={() => setFilter('')}>
                    <Icon name="close" size={12} />
                  </button>
                )}
              </div>
              <button aria-expanded={showSavedFilters} aria-controls={showSavedFilters ? 'saved-filter-panel' : undefined}
                onClick={() => setShowSavedFilters(!showSavedFilters)}>Saved filters</button>
            </div>
            {showSavedFilters && (
              <SavedFilters filters={savedFilters} isActive={(saved) => saved.text === filter &&
                saved.chips.length === chips.size && saved.chips.every((chip) => chips.has(chip)) &&
                saved.types.length === types.size && saved.types.every((type) => types.has(type))}
                onApply={applySavedFilter} onSave={saveCurrentFilter}
                onDelete={(name) => setSavedFilters(savedFilters.filter((entry) => entry.name !== name))} />
            )}
            <div className="row intercept">
              <span className="lbl">Intercept</span>
              <div className="seg" role="radiogroup" aria-label="Intercept" onKeyDown={(event) => {
                if (!['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) return;
                event.preventDefault();
                const current = MODES.findIndex((mode) => mode.v === state.settings.mode);
                const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
                const next = (current + step + MODES.length) % MODES.length;
                event.currentTarget.querySelectorAll('button')[next]?.focus();
                send({ t: 'settings', patch: { mode: MODES[next].v } });
              }}>
                {MODES.map((m) => (
                  <button key={m.v} role="radio" tabIndex={state.settings.mode === m.v ? 0 : -1} aria-checked={state.settings.mode === m.v} title={m.hint} className={state.settings.mode === m.v ? 'on' : ''} onClick={() => send({ t: 'settings', patch: { mode: m.v } })}>
                    {m.label}
                  </button>
                ))}
              </div>
              <label className="inline" title="Also hold images, scripts, styles and other resource types">
                <input type="checkbox" checked={state.settings.captureAll} onChange={(e) => send({ t: 'settings', patch: { captureAll: e.target.checked } })} /> All types
              </label>
              {state.settings.mode !== 'off' && state.settings.urlFilter && (
                <button className="chip-note mono" title="Only matching URLs are held. Click to change (Settings)." onClick={() => setShowSettings(true)}>
                  only “{state.settings.urlFilter}”
                </button>
              )}
            </div>
            <div className="row chips" role="group" aria-label="Filters">
              <button className={`chip ${types.size === 0 ? 'on' : ''}`} aria-pressed={types.size === 0} onClick={() => setTypes(new Set())}>
                All
              </button>
              {TYPE_CHIPS.map((c) => (
                <button key={c.id} className={`chip ${types.has(c.id) ? 'on' : ''}`} aria-pressed={types.has(c.id)} onClick={() => toggleType(c.id)}>
                  {c.label}
                </button>
              ))}
              <span className="vsep" aria-hidden />
              {CHIPS.map((c) => (
                <button key={c.id} className={`chip status-${c.id} ${chips.has(c.id) ? 'on' : ''}`} aria-pressed={chips.has(c.id)} onClick={() => toggleChip(c.id)}>
                  {c.label}
                </button>
              ))}
            </div>
          </>
        )}
      </header>

      {showSettings && (
        <PanelDialog title="Settings" onClose={reviewFullHar ? closeHarReview : closeSettings}>
          <fieldset className="settings-group">
            <legend>Capture</legend>
            <label className="field">
              <span>Hold only URLs matching</span>
              <input
                className="mono"
                placeholder="everything the Intercept mode applies to"
                value={urlDraft}
                spellCheck={false}
                onChange={(e) => setUrlDraft(e.target.value)}
                onBlur={saveUrlFilter}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              />
              <small className="dim">Text, a * wildcard, or re:regex. Other requests flow through untouched.</small>
            </label>
            <label className="field">
              <span>Auto-forward held requests after</span>
              <select value={state.settings.autoForwardMs} onChange={(e) => send({ t: 'settings', patch: { autoForwardMs: Number(e.target.value) } })} aria-label="Auto-forward">
                <option value={0}>Never (hold until I decide)</option>
                <option value={5000}>5 seconds</option>
                <option value={15000}>15 seconds</option>
                <option value={30000}>30 seconds</option>
                <option value={60000}>1 minute</option>
              </select>
            </label>
          </fieldset>
          <fieldset className="settings-group">
            <legend>Appearance</legend>
            <label className="field">
              <span>Theme</span>
              <select value={theme} onChange={(e) => setTheme(e.target.value as Theme)} aria-label="Theme">
                <option value="auto">Match system</option>
                <option value="dark">Dark</option>
                <option value="light">Light</option>
              </select>
            </label>
            <label className="inline pad">
              <input type="checkbox" checked={previewsEnabled} onChange={(e) => setPreviewsEnabled(e.target.checked)} />
              Enable response previews
            </label>
          </fieldset>
          <fieldset className="settings-group">
            <legend>Copy as code</legend>
            <div className="field-row">
              <label className="field grow">
                <span>cURL shell</span>
                <select value={shell} onChange={(e) => setShell(e.target.value as Shell)}>
                  <option value="bash">Bash</option>
                  <option value="powershell">PowerShell</option>
                  <option value="cmd">cmd</option>
                </select>
              </label>
              <label className="field grow">
                <span>Python library</span>
                <select value={pythonLibrary} onChange={(e) => setPythonLibrary(e.target.value as PythonLibrary)} aria-label="Python library">
                  <option value="requests">Requests</option>
                  <option value="httpx">HTTPX</option>
                  <option value="aiohttp">aiohttp (async)</option>
                </select>
              </label>
            </div>
            <label className="inline pad">
              <input type="checkbox" checked={includeAllHeaders} onChange={(e) => setIncludeAllHeaders(e.target.checked)} />
              Include all headers when copying code
            </label>
          </fieldset>
          <fieldset className="har-export">
            <legend>Export HAR ({rows.length})</legend>
            <p className="dim">Metadata includes origins, methods, statuses, sizes, and timings.</p>
            {reviewFullHar ? (
              <div className="har-review note warn" role="group" aria-label="Confirm Full HAR">
                <p>Full HAR may contain credentials, cookies, full URLs, headers, and request and response bodies.</p>
                <div className="actions">
                  <button autoFocus onClick={closeHarReview}>Cancel</button>
                  <button className="primary" disabled={target === undefined || rows.length === 0}
                    onClick={() => { closeHarReview(); exportHar('full'); }}>Export Full HAR</button>
                </div>
              </div>
            ) : (
              <div className="actions">
                <button className="primary" disabled={target === undefined || rows.length === 0} onClick={() => exportHar('metadata')}>
                  <Icon name="download" size={14} /> Metadata only
                </button>
                <button ref={fullHarButton} disabled={target === undefined || rows.length === 0} onClick={() => {
                  setExportStatus(undefined);
                  setReviewFullHar(true);
                }}>Full HAR…</button>
              </div>
            )}
            {exportStatus && <p className="export-status" role="status">{exportStatus}</p>}
          </fieldset>
          <div className="actions">
            <button onClick={() => { closeSettings(); setShowHelp(true); }}>
              <Icon name="help" size={14} /> Shortcuts
            </button>
            <span className="spacer" />
            <button className="primary" onClick={closeSettings}>Done</button>
          </div>
        </PanelDialog>
      )}

      {showHelp && (
        <PanelDialog title="Keyboard shortcuts" onClose={() => setShowHelp(false)}>
            <dl className="keys">
              {SHORTCUTS.map(([k, d]) => (
                <div key={k}>
                  <dt>{k.split(' · ').map((x, i) => (<span key={x}>{i > 0 && <span className="dim"> · </span>}<kbd>{x}</kbd></span>))}</dt>
                  <dd>{d}</dd>
                </div>
              ))}
            </dl>
            <div className="actions"><span className="spacer" /><button className="primary" onClick={() => setShowHelp(false)}>Close</button></div>
        </PanelDialog>
      )}

      {!state.connected && <div className="banner warn" role="status">Reconnecting to the background worker…</div>}
      {state.notices.filter((n) => n.tabId === undefined || n.tabId === target).map((n) => (
        <div key={n.key} className={`banner ${n.level}`} role={n.level === 'error' ? 'alert' : 'status'}>
          <span>{n.text}</span>
          <span className="spacer" />
          {n.action === 'resume' && <button onClick={() => { n.tabId !== undefined && send({ t: 'record', tabId: n.tabId }); dismiss(n.key); }}>Resume capture</button>}
          <button className="ibtn sm" aria-label="Dismiss" onClick={() => dismiss(n.key)}><Icon name="close" size={12} /></button>
        </div>
      ))}

      <main className="main" style={isWindow && view === 'requests' ? { gridTemplateColumns: `min(${splitW}px, max(50%, calc(100% - 306px))) 6px minmax(0, 1fr)` } : undefined}>
        {view === 'rules' ? (
          <RulesPanel rules={state.rules} send={send} seed={seed} onSeedUsed={() => setSeed(undefined)} />
        ) : (
          <>
            <section className="list-pane" aria-label="Requests" inert={!isWindow && detailOpen}>
              {pinnedView ? <div className="capture-target">Pinned requests</div> : (
                <div className="capture-target" role="status" aria-label="Capture target">
                  <span className="mono capture-host" title={targetLabel}>{targetLabel}</span>
                  <span className={recording ? 'capture-state recording' : 'capture-state'}>{recording ? 'Recording' : 'Idle'}</span>
                </div>
              )}
              <div className="list-head" role="row">
                {COLUMNS.map((c) => (
                  <button key={c.key} className={`th ${c.cls ?? ''} ${sort.key === c.key ? 'sorted' : ''}`} onClick={() => sortBy(c.key)} aria-label={`Sort by ${c.label}`}>
                    {c.label}
                    {sort.key === c.key && <span className="arrow" aria-hidden>{sort.dir === 1 ? '▲' : '▼'}</span>}
                  </button>
                ))}
              </div>
              <div
                className="list"
                ref={scroller}
                onScroll={onScroll}
                onKeyDown={onListKey}
                tabIndex={0}
                role="listbox"
                aria-label={pinnedView ? 'Pinned requests' : 'Captured requests'}
                aria-activedescendant={activeRowId ? `request-${activeRowId}` : undefined}
              >
                <div style={{ height: virt.getTotalSize(), position: 'relative' }}>
                  {virtualRows.map((v) => {
                    const r = list[v.index];
                    const pinned = state.pins.has(r.id);
                    const { origin, path } = splitUrl(r.url);
                    const held = !pinnedView && (r.state === 'pending-request' || r.state === 'pending-response');
                    return (
                      <div
                        key={r.id}
                        id={`request-${r.id}`}
                        role="option"
                        aria-selected={r.id === selected?.id}
                        aria-description={pinned ? 'Pinned request' : undefined}
                        data-testid="row"
                        data-state={r.state}
                        className={`row-item ${r.id === selected?.id ? 'sel' : ''} ${held ? 'held' : ''} ${pinned ? 'pinned' : ''} ${v.index % 2 ? 'odd' : ''}`}
                        style={{ transform: `translateY(${v.start}px)`, height: ROW_H }}
                        onClick={() => {
                          scroller.current?.focus({ preventScroll: true });
                          select(r.id);
                          if (!isWindow) setShowNarrowDetail(true);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setMenu({ x: e.clientX, y: e.clientY, id: r.id });
                        }}
                      >
                        <span className="method mono">{r.method}</span>
                        <span className="urlcell mono" title={r.url}>
                          <span className="path">{path}</span> <span className="origin">{origin.replace(/^https?:\/\//, '')}</span>
                        </span>
                        <span className={`status mono ${statusClass(r)}`}>{held ? <span className="pill compact-paused">Paused</span> : statusLabel(r)}</span>
                        <span className="c-type dim">{r.resourceType}</span>
                        <span className="c-size dim">{fmtSize(r.transferSize)}</span>
                        <span className={`c-time ${statusClass(r)}`}>
                          <i className="wf" style={{ left: `${((r.startedAt - axis.t0) / axis.total) * 100}%`, width: `${Math.max(1.5, (((r.endedAt ?? r.startedAt) - r.startedAt) / axis.total) * 100)}%` }} />
                          <b>{fmtTime(r)}</b>
                        </span>
                        {held && (
                          <span className="inline-actions">
                            <span className="pill">Paused</span>
                            <button onClick={(e) => { e.stopPropagation(); send({ t: 'forward', id: r.id }); }}>Forward</button>
                            <button className="danger" onClick={(e) => { e.stopPropagation(); send({ t: 'block', id: r.id }); }}>Block</button>
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {pinnedView ? (
                displayedRows.length === 0 && <div className="welcome"><div className="card slim"><h2>No pinned requests</h2><p>Right-click a captured request and choose Pin request.</p><button onClick={() => setShowPinned(false)}>Back to capture</button></div></div>
              ) : target === undefined ? (
                <div className="welcome"><div className="card"><Logo size={44} /><h2>No page to inspect</h2><p>Open a website in a tab, then come back and press Record.</p></div></div>
              ) : rows.length === 0 && !recording ? (
                <div className="welcome">
                  <div className="card">
                    <Logo size={52} />
                    <h2>Record, inspect, and edit browser requests.</h2>
                    <ol>
                      <li><span><b>Record</b> the current tab</span></li>
                      <li><span><b>Click</b> a request to inspect it, or right-click to copy it as cURL, Python or fetch</span></li>
                      <li><span>Set <b>Intercept</b> to hold requests, then edit and forward them</span></li>
                    </ol>
                    <div className="actions center">
                      <button className="primary big" onClick={reload}><Icon name="reload" /> Record and reload</button>
                      <button className="big" onClick={toggleRecord}><Icon name="record" size={14} /> Record</button>
                    </div>
                    <p className="hint">Press <kbd>?</kbd> for shortcuts</p>
                  </div>
                </div>
              ) : rows.length === 0 ? (
                <div className="welcome">
                  <div className="card">
                    <span className="live-dot" aria-hidden />
                    <h2>Listening…</h2>
                    <p>Use the page, or reload it to capture everything from the start.</p>
                    <div className="actions center"><button className="big" onClick={reload}><Icon name="reload" /> Reload page</button></div>
                  </div>
                </div>
              ) : visible.length === 0 ? (
                <div className="welcome">
                  <div className="card slim">
                    <h2>No requests match</h2>
                    {filtersActive && <button onClick={clearFilters}>Clear filters</button>}
                  </div>
                </div>
              ) : null}

              {displayedRows.length > 0 && (
                <footer className="statusbar">
                  <span>{visible.length === displayedRows.length ? `${displayedRows.length} ${displayedRows.length === 1 ? 'request' : 'requests'}` : `${visible.length} of ${displayedRows.length} requests`}</span>
                  <span>{fmtSize(transferred)} transferred</span>
                  {!pinnedView && heldCount > 0 && <span className="held-text">{heldCount} held</span>}
                  <span className="spacer" />
                  <button onClick={() => setShowHelp(true)}>Shortcuts (?)</button>
                </footer>
              )}
            </section>

            {isWindow && (
              <div className="splitter" role="separator" aria-orientation="vertical" aria-label="Resize panels" tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                  event.preventDefault();
                  const current = event.currentTarget.getBoundingClientRect().left;
                  setSplit(Math.max(220, Math.min(window.innerWidth - 310, current + (event.key === 'ArrowLeft' ? -24 : 24))));
                }}
                onPointerDown={startDrag} onDoubleClick={() => setSplit(640)} title="Drag to resize. Double-click to reset." />
            )}

            {detailOpen && selected && (
              <Detail
                req={selected}
                readOnly={pinnedView}
                rules={state.rules}
                previewsEnabled={previewsEnabled}
                onCopyCode={(kind) => copyRow(selected.id, kind)}
                send={send}
                tab={tab}
                setTab={setTab}
                flash={flash}
                onClose={closeDetail}
                focusOnOpen={!isWindow}
                onCreateRule={(r) => { setShowNarrowDetail(false); setSeed(ruleFromRequest(r)); setView('rules'); }}
              />
            )}
            {isWindow && !detailOpen && (
              <aside className="detail placeholder">
                <div className="card slim"><p>Select a request to inspect it.</p><p className="hint"><kbd>j</kbd> <kbd>k</kbd> to move through the list</p></div>
              </aside>
            )}
          </>
        )}
      </main>

      {menu && menuRow && (
        <RequestMenu x={menu.x} y={menu.y} close={closeMenu}>
          {menuHeld && (
            <>
              <button role="menuitem" onClick={() => { send({ t: 'forward', id: menuRow.id }); closeMenu(); }}><Icon name="play" size={13} /> Forward</button>
              <button role="menuitem" className="danger" onClick={() => { send({ t: 'block', id: menuRow.id }); closeMenu(); }}><Icon name="block" size={13} /> Block</button>
              <hr />
            </>
          )}
          <button role="menuitem" onClick={() => { send({ t: menuPinned ? 'unpin' : 'pin', id: menuRow.id }); closeMenu(); }}>
            <Icon name="pin" size={13} /> {menuPinned ? 'Unpin request' : 'Pin request'}
          </button>
          <hr />
          <button role="menuitem" onClick={() => { void copyText(menuRow.url).then(() => flash('Copied URL')); closeMenu(); }}><Icon name="copy" size={13} /> Copy URL</button>
          <button role="menuitem" onClick={() => { copyRow(menuRow.id, 'curl'); closeMenu(); }}><Icon name="copy" size={13} /> Copy as cURL</button>
          <button role="menuitem" onClick={() => { copyRow(menuRow.id, 'python'); closeMenu(); }}><Icon name="copy" size={13} /> Copy as Python</button>
          <button role="menuitem" onClick={() => { copyRow(menuRow.id, 'fetch'); closeMenu(); }}><Icon name="copy" size={13} /> Copy as fetch()</button>
          {!pinnedView && (<>
            <hr />
            <button role="menuitem" onClick={() => { try { setFilter(`domain:${new URL(menuRow.url).hostname}`); } catch { /* ignore */ } closeMenu(); }}><Icon name="search" size={13} /> Only this domain</button>
            <button role="menuitem" onClick={() => { setFilter(`-domain:${(() => { try { return new URL(menuRow.url).hostname; } catch { return ''; } })()}`); closeMenu(); }}><Icon name="search" size={13} /> Hide this domain</button>
            <button role="menuitem" onClick={() => { setSeed(ruleFromRequest(menuRow)); setView('rules'); setMenu(undefined); }}><Icon name="rules" size={13} /> Create rule…</button>
          </>)}
        </RequestMenu>
      )}

      {toast && !showSettings && !showHelp && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
