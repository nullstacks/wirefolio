import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import type { AddressInfo } from 'node:net';
import { toCurl } from '../../src/core/curl';
import { toPython } from '../../src/core/python';
import { binBody, jsonBody, makeReq } from './helpers';

/**
 * Acceptance criterion 4: generated code REPRODUCES the request. A fixture server records the
 * exact bytes it receives so we can run the generated cURL and Python and compare.
 */
// NB: must be async — a sync exec would block the event loop that serves the fixture server.
const run = promisify(execFile);

const received: { method: string; url: string; headers: Record<string, string | string[] | undefined>; body: Buffer }[] = [];
let server: Server;
let base = '';

const has = (cmd: string, args: string[] = ['--version']) => spawnSync(cmd, args).status === 0;
const hasCurl = process.platform !== 'win32' && has('curl');
const py = ['python3', 'python'].find((c) => has(c));
const pythonLibraries = ['requests', 'httpx', 'aiohttp'] as const;

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({ method: req.method!, url: req.url!, headers: req.headers, body: Buffer.concat(chunks) });
      res.end('ok');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const bodies = {
  json: jsonBody('{"name":"it\'s","n":"héllo ✓"}'),
  startsWithAt: jsonBody('@not-a-file'),
  binary: binBody([0, 1, 2, 255, 254, 10, 13, 0]),
};

describe.skipIf(!hasCurl)('cURL round-trip', () => {
  for (const [name, body] of Object.entries(bodies)) {
    it(`reproduces a ${name} body byte-for-byte`, async () => {
      received.length = 0;
      const req = makeReq({ url: `${base}/echo?q=1`, requestBody: body, requestHeaders: [['X-Test', "a'b"], ['Content-Type', 'text/plain']] });
      await run('bash', ['-c', toCurl(req)]);
      const got = received.at(-1)!;
      expect(got.method).toBe('POST');
      expect(got.url).toBe('/echo?q=1');
      expect(got.headers['x-test']).toBe("a'b");
      const expected = body.text !== undefined ? Buffer.from(body.text) : Buffer.from(body.base64!, 'base64');
      expect(got.body.equals(expected)).toBe(true);
    });
  }
});

for (const pythonLibrary of pythonLibraries) {
  const available = !!py && has(py, ['-c', `import ${pythonLibrary}`]);
  describe.skipIf(!available)(`Python ${pythonLibrary} round-trip`, () => {
    for (const [name, body] of Object.entries(bodies)) {
      it(`reproduces a ${name} body byte-for-byte`, async () => {
        received.length = 0;
        const path = '/echo?q=a%2Fb%20c';
        const req = makeReq({
          url: base + path,
          requestBody: body,
          requestHeaders: [['X-Test', 'first'], ['X-Test', 'second'], ['Content-Type', 'text/plain']],
        });
        await run(py!, ['-c', toPython(req, { pythonLibrary })]);
        const got = received.at(-1)!;
        expect(got.method).toBe('POST');
        expect(got.url).toBe(path);
        expect(got.headers['x-test']).toBe('first, second');
        const expected = body.text !== undefined ? Buffer.from(body.text) : Buffer.from(body.base64!, 'base64');
        expect(got.body.equals(expected)).toBe(true);
      });
    }
  });
}

describe('Python syntax', () => {
  it.skipIf(!py)('generated scripts always parse', () => {
    for (const pythonLibrary of pythonLibraries) {
      for (const body of [...Object.values(bodies), undefined]) {
        const code = toPython(makeReq({ requestBody: body }), { pythonLibrary });
        const r = spawnSync(py!, ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: code });
        expect(r.status).toBe(0);
      }
    }
  });
});
