import { createServer, type IncomingMessage, type Server } from 'node:http';
import { gzipSync } from 'node:zlib';
import type { AddressInfo } from 'node:net';

export interface Received {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

const PAGE = `<!doctype html><meta charset="utf-8"><title>fixture</title>
<h1>Wirefolio fixture</h1>
<script>
  // Resolves with what the PAGE actually observed, so tests can assert on it.
  window.api = (path, init) =>
    fetch(path, init).then(async (r) => ({ status: r.status, text: await r.text() }));
  window.apiJson = (path) => fetch(path).then((r) => r.json());
</script>`;

// Single-pixel PNG, half-second VP8 clip, and a short PCM tone for native previews.
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
const CLIP = Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAHaEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggETTbuMU6uEHFO7a1OsggHE7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiEB/QAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhA7msoDgkLCBELqBEJqBAlWwhFW5gQESVMNn0HNzzWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMC41MDAwMDAwMDAAH0O2ddfngQCju4EAAICwAgCdASoQABAAAEcIhYWIhYSIAgICdaoD+AIM/fsA/vtol/89M15g/yc//bkf7cj/bkf/tsIAo5WBAPoAsQEABRCsABgAGFgv9AAIAAAcU7trkbuPs4EAt4r3gQHxggFo8IED', 'base64');

function tone(): Buffer {
  const samples = 800;
  const wav = Buffer.alloc(44 + samples);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples, 40);
  for (let i = 0; i < samples; i++) wav[44 + i] = 128 + Math.round(24 * Math.sin(i * Math.PI * 2 * 440 / 8000));
  return wav;
}

/** Records every request it receives, byte for byte. */
export async function startFixture(): Promise<{
  url: string;
  received: Received[];
  close: () => Promise<void>;
}> {
  const received: Received[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const path = (req.url ?? '/').split('?')[0];
      if (path !== '/favicon.ico') {
        received.push({ method: req.method!, url: req.url!, headers: req.headers, body: Buffer.concat(chunks) });
      }
      const json = (status: number, obj: unknown, extra: Record<string, string> = {}) => {
        res.writeHead(status, { 'Content-Type': 'application/json', ...extra });
        res.end(JSON.stringify(obj));
      };
      switch (path) {
        case '/':
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return void res.end(PAGE);
        case '/api/echo':
          return json(200, { got: Buffer.concat(chunks).toString('utf8') });
        case '/api/json':
          return json(200, { ok: true, source: 'server' });
        case '/api/scroll':
          return json(200, Array.from({ length: 180 }, (_, index) => ({ index })));
        case '/api/404':
          return json(404, { error: 'not found' });
        case '/api/redirect':
          res.writeHead(302, { Location: '/api/json' });
          return void res.end();
        case '/api/gzip': {
          const body = gzipSync(JSON.stringify({ ok: true, source: 'gzip-server' }));
          res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Content-Length': body.length });
          return void res.end(body);
        }
        case '/preview/document':
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return void res.end(`<!doctype html><h1>Captured HTML</h1><p>A <strong>formatted</strong> response.</p>
            <script src="/preview/external.js"></script>
            <img src="/preview/external.png" alt="External image">
            <a href="/preview/external-page">External link</a>`);
        case '/source/example.svg':
          res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
          return void res.end('<svg xmlns="http://www.w3.org/2000/svg"><rect width="8" height="8"/></svg>');
        case '/source/example.xml':
          res.writeHead(200, { 'Content-Type': 'application/example+xml' });
          return void res.end('<item id="example">Ready</item>');
        case '/source/example.css':
          res.writeHead(200, { 'Content-Type': 'text/css' });
          return void res.end('.notice { color: teal; }');
        case '/source/large.css':
          res.writeHead(200, { 'Content-Type': 'text/css' });
          return void res.end('.notice { color: teal; } '.repeat(3000));
        case '/source/example.js':
          res.writeHead(200, { 'Content-Type': 'application/javascript' });
          return void res.end('const ready = true;');
        case '/source/example.txt':
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          return void res.end('const ready = true;');
        case '/preview/pixel.png':
          res.writeHead(200, { 'Content-Type': 'image/png' });
          return void res.end(PIXEL);
        case '/preview/tone.wav':
          res.writeHead(200, { 'Content-Type': 'audio/wav' });
          return void res.end(tone());
        case '/preview/clip.webm':
          res.writeHead(200, { 'Content-Type': 'video/webm' });
          return void res.end(CLIP);
        case '/api/bin':
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
          return void res.end(Buffer.from([0, 1, 2, 3, 255, 254]));
        default:
          res.writeHead(404);
          return void res.end();
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}
