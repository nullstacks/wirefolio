export type Hdr = [string, string];

export interface Phase {
  name: string;
  ms: number;
}

export type InterceptMode = 'off' | 'requests' | 'responses' | 'both';

export interface Body {
  text?: string; // decoded UTF-8 when textual
  base64?: string; // raw bytes when binary
  mimeType: string;
  isBinary: boolean;
  truncated: boolean; // exceeded capture cap
  evicted?: boolean; // dropped by LRU / SW restart
  byteLength: number;
}

export type RequestState =
  | 'in-flight' // released (or never paused), still loading
  | 'pending-request' // held before it is sent
  | 'pending-response' // held after the response headers arrived
  | 'complete'
  | 'failed'
  | 'blocked';

export interface CapturedRequest {
  id: string;
  tabId: number;
  networkId?: string;
  fetchId?: string; // present while paused
  startedAt: number;
  endedAt?: number;
  method: string;
  url: string;
  requestHeaders: Hdr[];
  requestBody?: Body;
  response?: {
    status: number;
    statusText: string;
    headers: Hdr[];
    body?: Body; // undefined = not fetched yet
    mimeType?: string;
    protocol?: string;
  };
  resourceType: string;
  error?: { reason: string };
  state: RequestState;
  appliedRuleIds: string[];
  edited: boolean;
  transferSize?: number;
  /** Network phases (DNS, connect, TLS, TTFB, download) when Chrome reports them. */
  timing?: Phase[];
  /** Values a rule (timing pause-*) pre-filled for the editor. */
  prefill?: EditPayload;
}

/** What the editor submits. Headers are always the COMPLETE list. */
export interface RequestEdit {
  method: string;
  url: string;
  headers: Hdr[];
  body?: string; // text only; undefined = untouched
}
export interface ResponseEdit {
  status: number;
  statusText: string;
  headers: Hdr[];
  body?: string; // undefined = untouched
}
export interface EditPayload {
  request?: RequestEdit;
  response?: ResponseEdit;
}

export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  match: {
    urlGlob: string; // '*' wildcard; 're:' prefix = regex
    methods?: string[];
    resourceTypes?: string[];
  };
  timing: 'auto' | 'pause-request' | 'pause-response';
  request?: {
    setHeaders?: Record<string, string>;
    removeHeaders?: string[];
    url?: string;
    method?: string;
    body?: string;
  };
  response?: {
    status?: number;
    setHeaders?: Record<string, string>;
    removeHeaders?: string[];
    body?: string;
  };
}

export interface Settings {
  mode: InterceptMode;
  captureAll: boolean; // drop the resourceType filter on manual interception
  autoForwardMs: number; // 0 = hold indefinitely
  /** Only hold URLs matching this (substring, * glob, or re: regex). Empty = hold all matching the mode. */
  urlFilter: string;
  /** Clear the list when the tab navigates (the new document and held requests are kept). */
  clearOnNavigate: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  mode: 'off',
  captureAll: false,
  autoForwardMs: 0,
  urlFilter: '',
  clearOnNavigate: false,
};
