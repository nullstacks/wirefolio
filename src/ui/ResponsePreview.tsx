import { useEffect, useState } from 'react';
import { hasBodyContent } from '../core/body';
import type { Body } from '../core/types';
import { base64ToBytes, mimeFromContentType } from '../core/util';

interface PreviewFormat {
  kind: 'html' | 'image' | 'audio' | 'video';
  mime: string;
}

export function previewFormat(body?: Body): PreviewFormat | undefined {
  if (!body || body.truncated || !hasBodyContent(body)) return undefined;
  const mime = mimeFromContentType(body.mimeType);
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return { kind: 'html', mime };
  if (mime === 'application/ogg') return { kind: 'audio', mime };
  const [kind, subtype] = mime.split('/');
  if (subtype && (kind === 'image' || kind === 'audio' || kind === 'video')) return { kind, mime };
}

const HTML_TAGS = new Set(
  'a abbr address article aside b blockquote br caption cite code dd del div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img kbd li main mark nav ol p pre q s section small span strong sub sup table tbody td th thead tfoot tr u ul'.split(' '),
);
const DISCARD_TAGS = new Set(['script', 'style', 'title', 'template', 'iframe', 'object', 'embed', 'noscript']);
const HTML_ATTRIBUTES = new Set(['alt', 'colspan', 'dir', 'lang', 'rowspan', 'title']);
const EMBEDDED_IMAGE = /^data:image\/(?:avif|gif|jpeg|png|webp);base64,[a-z\d+/]+={0,2}$/i;

function staticHtml(source: string): string {
  // Template content stays inert while we remove active markup and external URLs.
  const template = document.createElement('template');
  template.innerHTML = source;
  for (const node of [...template.content.querySelectorAll('*')].reverse()) {
    if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || DISCARD_TAGS.has(node.localName)) {
      node.remove();
    } else if (!HTML_TAGS.has(node.localName)) {
      while (node.firstChild) node.before(node.firstChild);
      node.remove();
    } else {
      for (const attr of [...node.attributes]) {
        const embeddedImage = node.localName === 'img' && attr.name === 'src' && EMBEDDED_IMAGE.test(attr.value);
        if (!HTML_ATTRIBUTES.has(attr.name) && !embeddedImage) node.removeAttributeNode(attr);
      }
      if (node.localName === 'img' && !node.hasAttribute('src')) node.replaceWith(node.getAttribute('alt') ?? '');
    }
  }
  return `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>
  :root { color-scheme: light dark; font: 15px/1.5 system-ui, sans-serif; }
  body { margin: 16px; overflow-wrap: anywhere; }
  img { max-width: 100%; }
  pre { white-space: pre-wrap; }
  table { border-collapse: collapse; }
  td, th { border: 1px solid GrayText; padding: 4px 8px; }
</style>
<body>${template.innerHTML}</body>`;
}

export function ResponsePreview({ body, format }: { body: Body; format: PreviewFormat }) {
  const { text, base64 } = body;
  const { kind, mime } = format;
  const [source, setSource] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let objectUrl: string | undefined;
    setFailed(false);
    try {
      const bytes = base64 === undefined ? undefined : base64ToBytes(base64);
      if (kind === 'html') {
        setSource(staticHtml(text ?? new TextDecoder().decode(bytes)));
      } else {
        const payload = text ?? (bytes ? new Uint8Array(bytes) : '');
        objectUrl = URL.createObjectURL(new Blob([payload], { type: mime }));
        setSource(objectUrl);
      }
    } catch {
      setFailed(true);
    }
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [kind, mime, text, base64]);

  if (failed) return <p className="note warn" role="status">Chrome couldn’t render this response. You can still inspect the captured data.</p>;
  if (source === undefined) return null;
  const onError = () => setFailed(true);
  return (
    <div className="response-preview">
      {kind === 'html' && (
        <>
          <p className="dim">Static HTML. Scripts, page styles, and external assets are disabled.</p>
          <iframe title="HTML response preview" sandbox="" srcDoc={source} />
        </>
      )}
      {kind === 'image' && <img src={source} alt="Captured image" onError={onError} />}
      {kind === 'audio' && <audio src={source} aria-label="Captured audio" controls preload="metadata" onError={onError} />}
      {kind === 'video' && <video src={source} aria-label="Captured video" controls preload="metadata" onError={onError} />}
    </div>
  );
}
