import type { ProtocolMapping } from 'devtools-protocol/types/protocol-mapping';

type Commands = ProtocolMapping.Commands;

export type DetachReason = 'target_closed' | 'canceled_by_user' | 'replaced_with_devtools' | string;

/**
 * One chrome.debugger session per tab. Only one debugger client of this extension can attach to a
 * tab, and Chrome detaches us when DevTools is opened for it — onDetach is therefore first-class.
 *
 * Must be constructed synchronously at service-worker top level so listeners exist on wake-up.
 */
export class SessionManager {
  private tabs = new Set<number>();
  private eventCb?: (tabId: number, method: string, params: unknown) => void;
  private detachCb?: (tabId: number, reason: DetachReason) => void;

  constructor() {
    chrome.debugger.onEvent.addListener((source, method, params) => {
      if (source.tabId !== undefined && this.tabs.has(source.tabId)) {
        this.eventCb?.(source.tabId, method, params);
      }
    });
    chrome.debugger.onDetach.addListener((source, reason) => {
      if (source.tabId !== undefined && this.tabs.delete(source.tabId)) {
        this.detachCb?.(source.tabId, reason);
      }
    });
  }

  onEvent(cb: (tabId: number, method: string, params: unknown) => void) {
    this.eventCb = cb;
  }
  onDetach(cb: (tabId: number, reason: DetachReason) => void) {
    this.detachCb = cb;
  }

  has(tabId: number): boolean {
    return this.tabs.has(tabId);
  }
  active(): number[] {
    return [...this.tabs];
  }

  async attach(tabId: number): Promise<void> {
    await chrome.debugger.attach({ tabId }, '1.3');
    this.tabs.add(tabId);
    try {
      await this.send(tabId, 'Network.enable', {
        maxTotalBufferSize: 50_000_000,
        maxResourceBufferSize: 10_000_000,
        maxPostDataSize: 1_000_000,
      });
      await this.send(tabId, 'Page.enable');
    } catch (e) {
      await this.detach(tabId);
      throw e;
    }
  }

  /** After a service-worker restart: re-adopt a session we still own, if it is still attached. */
  async adopt(tabId: number): Promise<boolean> {
    this.tabs.add(tabId);
    try {
      await this.send(tabId, 'Network.enable', {
        maxTotalBufferSize: 50_000_000,
        maxResourceBufferSize: 10_000_000,
        maxPostDataSize: 1_000_000,
      });
      return true;
    } catch {
      this.tabs.delete(tabId);
      return false;
    }
  }

  async detach(tabId: number): Promise<void> {
    this.tabs.delete(tabId);
    try {
      await chrome.debugger.detach({ tabId });
    } catch {
      /* already detached */
    }
  }

  send<M extends keyof Commands>(
    tabId: number,
    method: M,
    ...params: Commands[M]['paramsType']
  ): Promise<Commands[M]['returnType']> {
    return chrome.debugger.sendCommand({ tabId }, method, params[0] as { [key: string]: unknown } | undefined) as Promise<
      Commands[M]['returnType']
    >;
  }
}
