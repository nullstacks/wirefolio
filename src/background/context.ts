import type { CapturedRequest, Rule, Settings } from '../core/types';
import type { Notice } from '../core/protocol';
import type { RequestStore } from '../core/store';
import type { SessionManager } from './session';

/** What the recorder and interceptor need from the service worker. */
export interface Ctx {
  store: RequestStore;
  session: SessionManager;
  settings: () => Settings;
  rules: () => Rule[];
  /** Mark a row changed so the UI gets an upsert. */
  touch: (row: CapturedRequest) => void;
  /** Clear a tab's list but keep held requests (and `keep`). */
  clearRows: (tabId: number, keep?: Set<string>) => void;
  /** Rows dropped by the ring buffer. */
  removed: (ids: string[]) => void;
  notice: (n: Notice) => void;
  wantsBody: (id: string) => boolean;
}
