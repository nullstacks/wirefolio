import type { HarMode } from './har';
import type { CapturedRequest, EditPayload, Rule, Settings } from './types';

export interface TabStatus {
  tabId: number;
  recording: boolean;
}

/** UI → background */
export type UiMsg =
  | { t: 'hello' }
  | { t: 'ping' }
  | { t: 'target'; tabId: number }
  | { t: 'record'; tabId: number }
  | { t: 'stop'; tabId: number }
  | { t: 'settings'; patch: Partial<Settings> }
  | { t: 'forward'; id: string; edit?: EditPayload }
  | { t: 'block'; id: string }
  | { t: 'forwardAll'; tabId: number }
  | { t: 'select'; id?: string; pinned?: boolean }
  | { t: 'fetchBody'; id: string }
  | { t: 'peek'; id: string; pinned?: boolean }
  | { t: 'pin' | 'unpin'; id: string }
  | { t: 'reload'; tabId: number; record: boolean }
  | { t: 'clear'; tabId: number }
  | { t: 'exportHar'; tabId: number; mode: HarMode }
  | { t: 'rules'; rules: Rule[] };

export interface Notice {
  level: 'info' | 'warn' | 'error';
  text: string;
  /** Show a one-click action button. */
  action?: 'resume';
  tabId?: number;
}

/** background → UI. Rows in snapshot/upserts carry no bodies; `detail` carries the full row. */
export type BgMsg =
  | {
      t: 'snapshot';
      requests: CapturedRequest[];
      pins: CapturedRequest[];
      settings: Settings;
      rules: Rule[];
      tabs: TabStatus[];
      targetTabId?: number;
      targetHostname?: string;
      heldCount: number;
    }
  | { t: 'upserts'; reqs: CapturedRequest[]; heldCount: number }
  | { t: 'removed'; ids: string[] }
  | { t: 'tabs'; tabs: TabStatus[]; targetTabId?: number; targetHostname?: string; heldCount: number }
  | { t: 'settings'; settings: Settings }
  | { t: 'rules'; rules: Rule[] }
  | { t: 'pins'; pins: CapturedRequest[] }
  | { t: 'detail'; req: CapturedRequest; pinned?: boolean }
  | { t: 'peeked'; req: CapturedRequest; pinned?: boolean }
  | { t: 'har'; json: string; count: number; tabId: number; mode: HarMode }
  | { t: 'notice'; notice: Notice };

export const PORT_NAME = 'netforge-ui';
