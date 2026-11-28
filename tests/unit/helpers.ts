import type { CapturedRequest } from '../../src/core/types';
import { bodyFromText, buildBody } from '../../src/core/body';
import { utf8 } from '../../src/core/util';

export function makeReq(over: Partial<CapturedRequest> = {}): CapturedRequest {
  return {
    id: 'r1',
    tabId: 1,
    startedAt: 0,
    method: 'POST',
    url: 'https://api.example.com/v1/items?q=1',
    requestHeaders: [
      ['accept', 'application/json'],
      ['content-type', 'application/json'],
    ],
    resourceType: 'Fetch',
    state: 'complete',
    appliedRuleIds: [],
    edited: false,
    ...over,
  };
}

export const jsonBody = (text: string) => bodyFromText(text, 'application/json');
export const binBody = (bytes: number[]) => buildBody(Uint8Array.from(bytes), 'application/octet-stream');
export { utf8 };
