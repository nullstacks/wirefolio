import { chromium, expect, test, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { startFixture } from './fixture-server';

const DIST = fileURLToPath(new URL('../../dist', import.meta.url));

let ctx: BrowserContext;
let sw: Worker;
let extId: string;
let fx: Awaited<ReturnType<typeof startFixture>>;
let page: Page;
let panel: Page;

test.beforeAll(async () => {
  if (!existsSync(join(DIST, 'manifest.json'))) throw new Error('dist/ is missing: run `npm run build` first.');
  fx = await startFixture();
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'wirefolio-')), {
    channel: 'chromium', // new headless mode, which supports extensions
    headless: !process.env.HEADED,
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
  extId = new URL(sw.url()).host;
});

test.afterAll(async () => {
  await ctx?.close();
  await fx?.close();
});

test.beforeEach(async () => {
  fx.received.length = 0;
  page = await ctx.newPage();
  await page.goto(fx.url + '/');
  const tabId = await sw.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url?.startsWith(u))!.id!;
  }, fx.url);
  panel = await ctx.newPage();
  await panel.goto(`chrome-extension://${extId}/sidepanel.html?window=1&tab=${tabId}`);
  await panel.getByRole('textbox', { name: 'Filter requests' }).fill('');
  await setIntercept('off');
  await panel.getByRole('toolbar').getByRole('button', { name: 'Record', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Stop recording' })).toBeVisible();
});

test.afterEach(async () => {
  await panel?.close();
  await page?.close();
});

const rows = () => panel.getByTestId('row');
const rowFor = (path: string) => rows().filter({ hasText: path });
const MODE_LABEL: Record<string, string> = { off: 'Off', requests: 'Requests', responses: 'Responses', both: 'Both' };
const setIntercept = async (mode: string) => {
  const control = panel.getByRole('radio', { name: MODE_LABEL[mode], exact: true });
  await control.click();
  await expect(control).toHaveAttribute('aria-checked', 'true');
};

test('tracks the displayed tab and forwards only its held requests', async () => {
  await setIntercept('requests');
  const target = panel.getByLabel('Capture target');
  await expect(target).toContainText('127.0.0.1');
  await expect(target).toContainText('Recording');
  await page.evaluate(() => { void (window as any).api('/api/json?tab=first'); });
  await expect(rowFor('tab=first')).toHaveAttribute('data-state', 'pending-request');
  await rowFor('tab=first').click();
  await expect(panel.getByTestId('detail')).toBeVisible();

  const second = await ctx.newPage();
  try {
    await second.goto(fx.url.replace('127.0.0.1', 'localhost'));
    await second.bringToFront();
    await expect(target).toContainText('localhost');
    await expect(target).toContainText('Idle');
    await expect(panel.getByTestId('detail')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Forward all' })).toHaveCount(0);
    await panel.getByRole('toolbar').getByRole('button', { name: 'Record', exact: true }).click();
    await expect(target).toContainText('Recording');

    const secondResult = second.evaluate(() => (window as any).api('/api/json?tab=second'));
    await expect(rowFor('tab=second')).toHaveAttribute('data-state', 'pending-request');
    await expect(panel.getByRole('button', { name: '1 held', exact: true })).toBeVisible();
    await expect.poll(() => sw.evaluate(() => chrome.action.getBadgeText({}))).toBe('2');
    await panel.getByRole('button', { name: 'Forward all' }).click();
    expect((await secondResult).status).toBe(200);
    expect(fx.received.some(({ url }) => url.includes('tab=first'))).toBe(false);

    await page.bringToFront();
    await expect(target).toContainText('127.0.0.1');
    await expect(rowFor('tab=first')).toHaveAttribute('data-state', 'pending-request');
    await panel.getByRole('button', { name: 'Forward all' }).click();
    await expect.poll(() => fx.received.some(({ url }) => url.includes('tab=first'))).toBe(true);
  } finally {
    await second.close();
    await page.bringToFront();
    await setIntercept('off');
  }
});

test('navigates with arrows and forwards on Enter only with the list focused', async () => {
  await setIntercept('requests');
  const pendingRequest = page.evaluate(() => (window as any).api('/api/echo', { method: 'POST', body: 'first line' }));
  const held = rowFor('/api/echo');
  const list = panel.getByRole('listbox', { name: 'Captured requests' });
  await expect(held).toHaveAttribute('data-state', 'pending-request');
  await list.press('ArrowDown');
  await expect(rows().first()).toHaveAttribute('aria-selected', 'true');
  await list.press('ArrowDown');
  await expect(held).toHaveAttribute('aria-selected', 'true');
  await list.press('ArrowUp');
  await expect(rows().first()).toHaveAttribute('aria-selected', 'true');
  await panel.keyboard.press('j');
  await expect(held).toHaveAttribute('aria-selected', 'true');

  await panel.getByRole('button', { name: 'Settings' }).press('Enter');
  await expect(panel.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await expect(held).toHaveAttribute('data-state', 'pending-request');
  await panel.getByRole('button', { name: 'Done' }).click();
  await panel.getByRole('button', { name: 'Edit & forward' }).press('Enter');
  const body = panel.getByLabel('Request body');
  await body.press('End');
  await body.press('Enter');
  await expect(body).toHaveValue('first line\n');
  await expect(held).toHaveAttribute('data-state', 'pending-request');

  await list.press('Enter');
  expect((await pendingRequest).status).toBe(200);
  expect(fx.received.find(({ url }) => url === '/api/echo')?.body.toString()).toBe('first line');
  await setIntercept('off');
});

test('downloads metadata by default and asks before exporting full HAR', async () => {
  await setIntercept('off');
  const query = '/api/echo?token=secret-query';
  await page.evaluate((path) => (window as any).api(path, {
    method: 'POST', headers: { Authorization: 'Bearer secret-credential' }, body: 'secret-body',
  }), query);
  await expect(rowFor(query)).toContainText('200');
  await rowFor(query).click();
  await panel.getByRole('tab', { name: 'Response', exact: true }).click();
  await expect(panel.getByTestId('detail')).toContainText('secret-body');

  await panel.getByRole('button', { name: 'Settings' }).click();
  const readDownload = async (button: string, mode: string) => {
    const [download] = await Promise.all([
      panel.waitForEvent('download'),
      panel.getByRole('button', { name: button }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(new RegExp('^wirefolio-' + mode + '-'));
    return readFileSync((await download.path())!, 'utf8');
  };
  const metadata = await readDownload('Metadata only', 'metadata');
  expect(metadata).not.toMatch(/secret-|Authorization|\/api\/echo/i);
  expect(JSON.parse(metadata).log.entries).toContainEqual(expect.objectContaining({
    request: expect.objectContaining({ method: 'POST', url: fx.url + '/' }),
    response: expect.objectContaining({ status: 200 }),
  }));

  const messages: string[] = [];
  panel.once('dialog', (dialog) => {
    messages.push(dialog.message());
    return dialog.dismiss();
  });
  const fullButton = 'Full HAR…';
  await panel.getByRole('button', { name: fullButton }).click();
  expect(messages[0]).toMatch(/credentials.*full URLs.*headers.*request and response bodies/i);
  panel.once('dialog', (dialog) => dialog.accept());
  const full = JSON.parse(await readDownload(fullButton, 'full'));
  const entry = full.log.entries.find((candidate: { request: { url: string } }) => candidate.request.url.endsWith(query));
  expect(entry.request.headers).toContainEqual(expect.objectContaining({ name: expect.stringMatching(/^authorization$/i), value: 'Bearer secret-credential' }));
  expect(entry.request.queryString).toEqual([{ name: 'token', value: 'secret-query' }]);
  expect(entry.request.postData.text).toBe('secret-body');
  expect(JSON.parse(entry.response.content.text)).toEqual({ got: 'secret-body' });
});

test('lists requests with status and type', async () => {
  await page.evaluate(() => (window as any).api('/api/json'));
  await page.evaluate(() => (window as any).api('/api/404'));
  await expect(rowFor('/api/json')).toContainText('200');
  await expect(rowFor('/api/json')).toContainText('Fetch');
  await expect(rowFor('/api/404')).toContainText('404');
  await panel.getByLabel('Filter requests').fill('status:404');
  await expect(rows()).toHaveCount(1);
});

test('type chips and sorting work like DevTools', async () => {
  await page.reload();
  await page.evaluate(() => (window as any).api('/api/json'));
  await page.evaluate(() => (window as any).api('/api/404'));
  await panel.getByRole('button', { name: 'Doc', exact: true }).click();
  await expect(rows()).toHaveCount(1);
  await panel.getByRole('button', { name: 'Doc', exact: true }).click();
  await panel.getByRole('button', { name: 'Fetch/XHR', exact: true }).click();
  await expect(rows()).toHaveCount(2);
  await panel.getByRole('button', { name: 'Sort by Status' }).click(); // descending: 404 first
  await expect(rows().first()).toContainText('404');
});

test('pins full request details across clearing and closing the capture tab', async () => {
  await page.evaluate(() => (window as any).api('/api/echo?pin=original', {
    method: 'POST', headers: { 'X-Pin-Fixture': 'original header' }, body: 'pinned request body',
  }));
  const captured = rowFor('/api/echo?pin=original');
  await expect(captured).toContainText('200');
  const originalBackground = await captured.evaluate((row) => getComputedStyle(row).backgroundColor);
  await captured.click({ button: 'right' });
  await panel.getByRole('menuitem', { name: 'Pin request', exact: true }).click();
  const pins = panel.getByRole('button', { name: 'Pinned requests' });
  await expect(pins).toContainText('Pinned (1)');
  await expect(captured).toHaveAttribute('aria-description', 'Pinned request');
  await expect.poll(() => captured.evaluate((row) => getComputedStyle(row).backgroundColor)).not.toBe(originalBackground);
  await panel.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(captured).toHaveCount(0);

  await page.close();
  await panel.reload();
  await expect(pins).toContainText('Pinned (1)');
  await pins.click();
  const saved = panel.getByRole('listbox', { name: 'Pinned requests' }).getByTestId('row');
  await expect(saved).toHaveCount(1);
  await saved.click();
  await panel.getByRole('tab', { name: 'Headers', exact: true }).click();
  await expect(panel.getByTestId('detail')).toContainText('original header');
  await panel.getByRole('tab', { name: 'Payload', exact: true }).click();
  await expect(panel.getByTestId('body')).toHaveText('pinned request body');
  await panel.getByRole('tab', { name: 'Response', exact: true }).click();
  await expect(panel.getByTestId('body')).toContainText('pinned request body');

  await saved.click({ button: 'right' });
  await panel.getByRole('menuitem', { name: 'Unpin request', exact: true }).click();
  await expect(panel.getByText('No pinned requests', { exact: true })).toBeVisible();
  await panel.reload();
  await expect(pins).toHaveText('Pinned');
});

test('a request pinned while held keeps its final response', async () => {
  await setIntercept('requests');
  const response = page.evaluate(() => (window as any).api('/api/json?pin=held'));
  const row = rowFor('pin=held');
  await expect(row).toHaveAttribute('data-state', 'pending-request');
  await row.locator('.urlcell').click({ button: 'right' });
  await panel.getByRole('menuitem', { name: 'Pin request', exact: true }).click();
  const pins = panel.getByRole('button', { name: 'Pinned requests' });
  await expect(pins).toContainText('Pinned (1)');
  await row.getByRole('button', { name: 'Forward' }).click();
  expect((await response).status).toBe(200);

  await pins.click();
  const saved = panel.getByRole('listbox', { name: 'Pinned requests' }).getByTestId('row');
  await expect(saved).toHaveAttribute('data-state', 'complete');
  await saved.click();
  await panel.getByRole('tab', { name: 'Response', exact: true }).click();
  await expect(panel.getByTestId('body')).toContainText('"server"');
  await saved.click({ button: 'right' });
  await panel.getByRole('menuitem', { name: 'Unpin request', exact: true }).click();
  await expect(pins).toHaveText('Pinned');
  await pins.click();
  await setIntercept('off');
});

test('scrolls the pop-out request list and detail panes independently', async () => {
  await panel.setViewportSize({ width: 1150, height: 540 });
  await page.evaluate(async () => {
    for (let i = 0; i < 42; i++) await (window as any).api('/api/json?scroll=' + i);
    await (window as any).api('/api/scroll');
  });
  await rowFor('/api/scroll').click();
  await panel.getByRole('tab', { name: 'Response', exact: true }).click();
  await expect(panel.getByTestId('body')).toContainText('"index": 179');
  const list = panel.getByRole('listbox', { name: 'Captured requests' });
  const detail = panel.getByRole('tabpanel');
  const offset = (which: ReturnType<Page['locator']>) => which.evaluate((element) => element.scrollTop);
  const rootOffset = () => panel.evaluate(() => document.scrollingElement?.scrollTop);
  // Give both panes room to scroll. A wheel event over one must leave the other still.
  await list.evaluate((element) => { element.scrollTop = 100; });
  await list.hover();
  await panel.mouse.wheel(0, 230);
  await expect.poll(() => offset(list)).toBeGreaterThan(100);
  expect(await offset(detail)).toBe(0);
  expect(await rootOffset()).toBe(0);

  const listAfterWheel = await offset(list);
  await detail.hover();
  await panel.mouse.wheel(0, 300);
  await expect.poll(() => offset(detail)).toBeGreaterThan(0);
  expect(await offset(list)).toBe(listAfterWheel);
  expect(await rootOffset()).toBe(0);
});

test('row context menu filters by domain', async () => {
  await page.evaluate(() => (window as any).api('/api/json'));
  await page.evaluate((otherOrigin) => fetch(otherOrigin + '/api/404', { mode: 'no-cors' }), fx.url.replace('127.0.0.1', 'localhost'));
  await expect(rowFor('/api/404')).toBeVisible();
  await rowFor('/api/json').click({ button: 'right' });
  await panel.getByRole('menuitem', { name: 'Only this domain' }).click();
  await expect(panel.getByLabel('Filter requests')).toHaveValue('domain:127.0.0.1');
  await expect(rowFor('/api/json')).toBeVisible();
  await expect(rowFor('/api/404')).toHaveCount(0);
});

test('keeps redirects as separate rows', async () => {
  await page.evaluate(() => (window as any).api('/api/redirect'));
  await expect(rowFor('/api/redirect')).toContainText('302');
  await expect(rowFor('/api/json')).toContainText('200');
});

async function copiedCode(name: string) {
  const code = await panel.evaluateHandle(() => {
    let copied = '';
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: async (text: string) => { copied = text; },
    });
    return () => copied;
  });
  try {
    await panel.getByRole('group', { name: 'Copy', exact: true }).getByRole('button', { name, exact: true }).click();
    await expect.poll(() => code.evaluate((getCopied) => getCopied())).not.toBe('');
    return await code.evaluate((getCopied) => getCopied());
  } finally {
    await code.dispose();
  }
}

test('renders static HTML on demand and remembers when previews are disabled', async () => {
  await page.evaluate(() => (window as any).api('/preview/document'));
  await rowFor('/preview/document').click();
  await panel.getByRole('tab', { name: 'Response', exact: true }).click();
  await expect(panel.getByTestId('body')).toContainText('<h1>Captured HTML</h1>');
  const iframe = panel.getByTitle('HTML response preview');
  await expect(iframe).toHaveCount(0);
  const previewButton = panel.getByRole('button', { name: 'Preview', exact: true });
  const copy = panel.getByRole('button', { name: 'Copy body', exact: true });
  await expect(previewButton.locator('xpath=..').getByRole('button')).toHaveText(['Preview', 'Copy body']);
  await previewButton.click();
  await expect(copy).toBeVisible();
  await expect(iframe).toHaveAttribute('sandbox', '');
  const preview = panel.frameLocator('iframe[title="HTML response preview"]');
  await expect(preview.getByRole('heading', { name: 'Captured HTML' })).toBeVisible();
  await expect(preview.locator('strong')).toHaveText('formatted');
  await expect(preview.locator('script, a[href], img[src]')).toHaveCount(0);
  expect(fx.received.some(({ url }) => url.startsWith('/preview/external'))).toBe(false);

  await panel.getByRole('button', { name: 'Show source' }).click();
  await expect(panel.getByTestId('body')).toContainText('<h1>Captured HTML</h1>');
  await expect(iframe).toHaveCount(0);

  await panel.getByRole('button', { name: 'Settings' }).click();
  await panel.getByLabel('Enable response previews').uncheck();
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByRole('button', { name: 'Preview', exact: true })).toHaveCount(0);
  await panel.reload();
  await rowFor('/preview/document').click();
  await expect(panel.getByTestId('body')).toContainText('Captured HTML');
  await expect(panel.getByRole('button', { name: 'Preview', exact: true })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Settings' }).click();
  await panel.getByLabel('Enable response previews').check();
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByRole('button', { name: 'Preview', exact: true })).toBeVisible();
  await expect(iframe).toHaveCount(0);
});

test('renders captured images and plays captured audio and video from local bytes', async () => {
  const assets = [
    { path: '/preview/pixel.png', selector: 'img[alt="Captured image"]' },
    { path: '/preview/tone.wav', selector: 'audio[aria-label="Captured audio"]' },
    { path: '/preview/clip.webm', selector: 'video[aria-label="Captured video"]' },
  ];
  for (const { path } of assets) {
    await page.evaluate(async (asset) => (await fetch(asset)).arrayBuffer().then(() => {}), path);
  }
  for (const { path, selector } of assets) {
    await rowFor(path).click();
    await panel.getByRole('tab', { name: 'Response', exact: true }).click();
    await expect(panel.locator(selector)).toHaveCount(0);
    await panel.getByRole('button', { name: 'Preview', exact: true }).click();
    const asset = panel.locator(selector);
    await expect(asset).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => asset.evaluate((node) =>
      node instanceof HTMLImageElement ? node.naturalWidth > 0 : (node as HTMLMediaElement).readyState >= 1,
    )).toBe(true);
    if (!selector.startsWith('img')) {
      await expect(asset).toHaveAttribute('controls', '');
      await expect.poll(() => asset.evaluate(async (node) => {
        const player = node as HTMLMediaElement;
        await player.play();
        return player.duration;
      })).toBeGreaterThan(0);
    }
    await panel.getByRole('button', { name: 'Show bytes', exact: true }).click();
    await expect(asset).toHaveCount(0);
  }
  expect(fx.received.filter(({ url }) => assets.some(({ path }) => url === path))).toHaveLength(3);
});

test('copy as cURL and Python reproduce the request', async () => {
  await page.evaluate(() =>
    (window as any).api('/api/echo?q=1', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Test': "it's" }, body: '{"name":"x"}' }),
  );
  await panel.getByRole('button', { name: 'Settings' }).click();
  await panel.getByLabel('cURL shell').selectOption('bash');
  await panel.getByRole('button', { name: 'Done' }).click();
  await rowFor('/api/echo').click();
  const tabs = panel.getByRole('tablist').getByRole('tab');
  await expect(tabs).toHaveText(['Headers', 'Payload', 'Response', 'Timing', 'Rules']);
  const curl = await copiedCode('cURL');
  expect(curl.split('\n')[0]).toBe(`curl --request POST '${fx.url}/api/echo?q=1' \\`);
  expect(curl).toContain(`--header 'X-Test: it'\\''s'`);
  expect(curl).toContain(`--data-raw '{"name":"x"}'`);

  const py = await copiedCode('Python');
  expect(py).toContain(`data = b'{"name":"x"}'`);
  const exe = ['python3', 'python'].find((c) => spawnSync(c, ['--version']).status === 0);
  if (exe) {
    const r = spawnSync(exe, ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: py });
    expect(r.status, 'generated Python must be valid syntax').toBe(0);
  }
});

test('edit a POST body and forward: the server receives the edited bytes', async () => {
  await setIntercept('requests');
  const done = page.evaluate(() =>
    (window as any).api('/api/echo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"original"}' }),
  );
  const held = rowFor('/api/echo');
  const detail = panel.getByTestId('detail');
  await expect(held).toHaveAttribute('data-state', 'pending-request');
  await held.locator('.urlcell').click();
  await expect(held).toHaveAttribute('aria-selected', 'true');
  await expect(detail).toBeVisible();
  await detail.getByRole('button', { name: 'Edit & forward', exact: true }).click();
  await panel.getByLabel('Request body').fill('{"name":"EDITED ✓"}');
  await panel.getByRole('button', { name: 'Forward edited' }).click();
  const res = await done;
  expect(res.status).toBe(200);
  const got = fx.received.find((r) => r.url === '/api/echo')!;
  expect(got.body.toString('utf8')).toBe('{"name":"EDITED ✓"}');
  expect(Number(got.headers['content-length'])).toBe(Buffer.byteLength('{"name":"EDITED ✓"}'));
});

test('plain Forward releases the request unchanged', async () => {
  await setIntercept('requests');
  const done = page.evaluate(() => (window as any).api('/api/json'));
  const held = panel.locator('[data-testid=row][data-state=pending-request]');
  await expect(held).toHaveCount(1);
  await held.getByRole('button', { name: 'Forward' }).click();
  expect((await done).status).toBe(200);
});

test('Block makes the page fetch reject', async () => {
  await setIntercept('requests');
  const outcome = page.evaluate(() =>
    (window as any).api('/api/json').then(() => 'resolved', (e: Error) => 'rejected: ' + e.name),
  );
  const held = panel.locator('[data-testid=row][data-state=pending-request]');
  await expect(held).toHaveCount(1);
  await held.getByRole('button', { name: 'Block' }).click();
  expect(await outcome).toMatch(/^rejected/);
  await expect(rowFor('/api/json')).toContainText('blocked');
});

test('rewrite status, headers and body of a response', async () => {
  await setIntercept('responses');
  const done = page.evaluate(() => (window as any).api('/api/json'));
  const held = panel.locator('[data-testid=row][data-state=pending-response]');
  await expect(held).toHaveCount(1);
  await held.locator('.urlcell').click();
  await panel.getByRole('button', { name: /Edit & forward/ }).click();
  await panel.getByLabel('Status', { exact: true }).fill('201');
  await panel.getByLabel('Response body').fill('{"ok":false,"source":"edited"}');
  await panel.getByRole('button', { name: 'Forward edited' }).click();
  const res = await done;
  expect(res.status).toBe(201);
  expect(JSON.parse(res.text)).toEqual({ ok: false, source: 'edited' });
});

test('editing a gzip response body shows edited JSON, not mojibake', async () => {
  await setIntercept('responses');
  const done = page.evaluate(() => (window as any).apiJson('/api/gzip'));
  const held = panel.locator('[data-testid=row][data-state=pending-response]');
  await expect(held).toHaveCount(1);
  await held.locator('.urlcell').click();
  // the editor must show the DECODED original body
  await panel.getByRole('button', { name: /Edit & forward/ }).click();
  await expect(panel.getByLabel('Response body')).toHaveValue('{"ok":true,"source":"gzip-server"}');
  await panel.getByLabel('Response body').fill('{"ok":true,"source":"edited-gzip"}');
  await panel.getByRole('button', { name: 'Forward edited' }).click();
  expect(await done).toEqual({ ok: true, source: 'edited-gzip' });
});

test('a paused request can be copied as cURL before forwarding', async () => {
  await setIntercept('requests');
  const done = page.evaluate(() => (window as any).api('/api/json'));
  const held = panel.locator('[data-testid=row][data-state=pending-request]');
  await expect(held).toHaveCount(1);
  await held.locator('.urlcell').click();
  expect(await copiedCode('cURL')).toContain('/api/json');
  await panel.getByTestId('detail').getByRole('button', { name: 'Forward', exact: true }).click();
  await done;
});

test('a saved auto rule rewrites a response without pausing', async () => {
  await panel.getByRole('button', { name: /^Rules/ }).click();
  await panel.getByRole('button', { name: 'Add rule' }).click();
  await panel.getByLabel('URL pattern', { exact: false }).fill('*/api/json');
  await panel.getByRole('combobox').last().selectOption('auto');
  await panel.getByLabel('Change the response').check();
  await panel.getByLabel('Replace body (empty = keep)').last().fill('{"ok":"by-rule"}');
  await panel.getByRole('button', { name: 'Save rules' }).click();
  await panel.getByRole('button', { name: /^Rules/ }).click();
  await expect.poll(async () => (await page.evaluate(() => (window as any).api('/api/json'))).text).toBe('{"ok":"by-rule"}');
  // cleanup so later tests are not affected
  await panel.getByRole('button', { name: /^Rules/ }).click();
  const rule = panel.locator('details.rule').filter({ hasText: 'New rule' });
  if (await rule.getAttribute('open') === null) await rule.locator('summary').click();
  await panel.getByRole('button', { name: 'Delete rule' }).click();
  await panel.getByRole('button', { name: 'Save rules' }).click();
});
