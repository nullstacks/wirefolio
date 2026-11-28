import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CapturedRequest, Hdr, Phase, Rule } from '../core/types';
import type { UiMsg } from '../core/protocol';
import type { CodeKind } from '../core/codegen';
import { mimeFromContentType } from '../core/util';
import { copyText, fmtSize, fmtTime, hexPreview, isJson } from './fmt';
import { highlightJson } from './Json';
import { Editor } from './Editor';
import { Icon } from './Icons';
import { statusClass, statusLabel } from './fmt';
import { previewFormat, ResponsePreview } from './ResponsePreview';
import type { ResponseLanguage } from './ResponseSyntax';

export type Tab = 'Headers' | 'Payload' | 'Response' | 'Timing' | 'Rules';
export const TABS: Tab[] = ['Headers', 'Payload', 'Response', 'Timing', 'Rules'];

const ResponseSyntax = lazy(() => import('./ResponseSyntax'));
const JSON_HIGHLIGHT_LIMIT = 200_000;
const SOURCE_HIGHLIGHT_LIMIT = 64_000;

function responseLanguage(contentType: string): ResponseLanguage | undefined {
  const mime = mimeFromContentType(contentType);
  if (mime === 'text/html' || mime.endsWith('/xml') || mime.endsWith('+xml')) return 'markup';
  if (mime === 'text/css') return 'css';
  if (/\/(?:x-)?(?:java|ecma)script$/.test(mime)) return 'javascript';
}

function HeaderTable({ title, headers, flash }: { title: string; headers: Hdr[]; flash: (m: string) => void }) {
  return (
    <section>
      <h4>
        {title} <span className="dim">({headers.length})</span>
      </h4>
      {headers.length === 0 ? (
        <p className="dim">None.</p>
      ) : (
        <dl className="hdrs mono">
          {headers.map(([k, v], i) => (
            <div key={i} className="copyable" title="Click to copy the value" onClick={async () => (await copyText(v)) && flash(`Copied ${k}`)}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function CopyBodyButton({ text, flash }: { text: string; flash: (m: string) => void }) {
  return (
    <button onClick={async () => (await copyText(text)) && flash('Copied body')}>
      Copy body
    </button>
  );
}

function BodyView({
  body,
  empty,
  onFetch,
  flash,
  previewButton,
  previewContent,
  highlightSource = false,
}: {
  body: CapturedRequest['requestBody'];
  empty: string;
  onFetch?: () => void;
  flash: (m: string) => void;
  previewButton?: ReactNode;
  previewContent?: ReactNode;
  highlightSource?: boolean;
}) {
  const [pretty, setPretty] = useState(true);
  if (!body) {
    return (
      <div className="notice-block">
        <p className="dim">{empty}</p>
        {onFetch && <button onClick={onFetch}>Fetch body</button>}
      </div>
    );
  }
  if (body.evicted) {
    return <p className="note warn">The body was dropped to stay within the memory budget (or the background worker restarted). Capture the request again to see it.</p>;
  }
  if (body.byteLength === 0) return <p className="dim">Empty body.</p>;
  if (body.isBinary) {
    return (
      <>
        {previewButton && <div className="actions response-actions">{previewButton}</div>}
        {previewContent ?? (
          <>
            <p className="note info">
              Binary body, {fmtSize(body.byteLength)} ({body.mimeType || 'unknown type'}). Preview of the first bytes:
            </p>
            {body.base64 && <pre className="code mono">{hexPreview(body.base64)}</pre>}
            {body.truncated && <p className="note warn">Only the first part was kept.</p>}
          </>
        )}
      </>
    );
  }
  const text = body.text ?? '';
  const json = isJson(text);
  const formatted = json ? JSON.stringify(JSON.parse(text), null, 2) : text;
  const shown = json && pretty ? formatted : text;
  const canFormat = !previewContent && json && formatted !== text;
  const language = highlightSource && !json && shown.length <= SOURCE_HIGHLIGHT_LIMIT
    ? responseLanguage(body.mimeType)
    : undefined;
  return (
    <>
      {body.truncated && (
        <p className="note warn">This body is {fmtSize(body.byteLength)}; only the first {fmtSize(text.length)} was kept.</p>
      )}
      {(previewButton || body.text !== undefined || canFormat) && (
        <div className="actions response-actions">
          {previewButton}
          {body.text !== undefined && <CopyBodyButton text={body.text} flash={flash} />}
          {canFormat && (
            <button onClick={() => setPretty(!pretty)}>
              {pretty ? 'Show raw' : 'Pretty-print'}
            </button>
          )}
        </div>
      )}
      {previewContent ?? (
        <pre className="code mono" data-testid="body">
          {language ? (
            <Suspense fallback={shown}>
              <ResponseSyntax text={shown} language={language} />
            </Suspense>
          ) : json && shown.length < JSON_HIGHLIGHT_LIMIT ? highlightJson(shown) : shown}
        </pre>
      )}
    </>
  );
}

function TimingPanel({ req }: { req: CapturedRequest }) {
  const phases: Phase[] | undefined = req.timing;
  const total = req.endedAt ? req.endedAt - req.startedAt : undefined;
  if (!phases?.length) {
    return (
      <p className="dim">
        {req.state === 'in-flight' || req.state.startsWith('pending')
          ? 'Timing appears once the response headers arrive.'
          : 'Chrome did not report a timing breakdown for this request (cached, intercepted, or served by a service worker).'}
      </p>
    );
  }
  const sum = phases.reduce((n, p) => n + p.ms, 0) || 1;
  let acc = 0;
  return (
    <div>
      <div className="tbar" role="img" aria-label="Request phases">
        {phases.map((p, i) => {
          const left = (acc / sum) * 100;
          acc += p.ms;
          return <i key={i} className={`ph ph-${i % 6}`} style={{ left: `${left}%`, width: `${Math.max(0.8, (p.ms / sum) * 100)}%` }} title={`${p.name}: ${p.ms} ms`} />;
        })}
      </div>
      <dl className="hdrs mono phases">
        {phases.map((p, i) => (
          <div key={i}>
            <dt><i className={`sw ph-${i % 6}`} /> {p.name}</dt>
            <dd>{p.ms < 1000 ? `${p.ms} ms` : `${(p.ms / 1000).toFixed(2)} s`}</dd>
          </div>
        ))}
        {total !== undefined && (
          <div className="total"><dt>Total</dt><dd>{total < 1000 ? `${Math.round(total)} ms` : `${(total / 1000).toFixed(2)} s`}</dd></div>
        )}
      </dl>
    </div>
  );
}

function ResponseBody({ req, readOnly, previewsEnabled, flash, send }: Pick<DetailProps, 'req' | 'readOnly' | 'previewsEnabled' | 'flash' | 'send'>) {
  const [showPreview, setShowPreview] = useState(false);
  const body = req.response?.body;
  const format = previewsEnabled ? previewFormat(body) : undefined;
  const preview = !!format && showPreview;
  const previewButton = format && (
    <button onClick={() => setShowPreview(!showPreview)}>
      {preview ? body?.isBinary ? 'Show bytes' : 'Show source' : 'Preview'}
    </button>
  );
  return (
    <BodyView
      body={body}
      empty={req.response ? 'The body has not been loaded yet.' : req.error ? `No response: ${req.error.reason}` : 'Waiting for a response.'}
      onFetch={!readOnly && req.response && req.state === 'complete' ? () => send({ t: 'fetchBody', id: req.id }) : undefined}
      flash={flash}
      previewButton={previewButton}
      highlightSource
      previewContent={preview && body && format ? <ResponsePreview format={format} body={body} /> : undefined}
    />
  );
}

export interface DetailProps {
  req: CapturedRequest;
  readOnly?: boolean;
  rules: Rule[];
  previewsEnabled: boolean;
  onCopyCode: (kind: CodeKind) => void;
  send: (m: UiMsg) => void;
  onClose: () => void;
  onCreateRule: (r: CapturedRequest) => void;
  flash: (m: string) => void;
  tab: Tab;
  setTab: (t: Tab) => void;
  focusOnOpen: boolean;
}

export function Detail({ req, readOnly, rules, previewsEnabled, onCopyCode, send, onClose, onCreateRule, flash, tab, setTab, focusOnOpen }: DetailProps) {
  const held = !readOnly && (req.state === 'pending-request' || req.state === 'pending-response');
  const tabId = useId();
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (focusOnOpen) back.current?.focus({ preventScroll: true });
  }, [focusOnOpen, req.id]);
  const [editing, setEditing] = useState(false);
  useEffect(() => setEditing(held && !!req.prefill), [req.id, held]); // eslint-disable-line react-hooks/exhaustive-deps
  const applied = rules.filter((r) => req.appliedRuleIds.includes(r.id));
  const quick = async (label: string, text: string) => (await copyText(text)) && flash(`Copied ${label}`);

  return (
    <aside className="detail" aria-label="Request details" data-testid="detail">
      <header className="detail-head">
        <button ref={back} className="ibtn" onClick={onClose} aria-label="Close details" title="Back to the list (Esc)">
          <Icon name="back" />
        </button>
        <div className="detail-title">
          <span className="method mono">{req.method}</span>
          <span className="url mono" title={req.url}>{req.url}</span>
        </div>
      </header>
      <div className="summary">
        <span className={`status-pill ${statusClass(req)}`}>{req.response ? `${req.response.status} ${req.response.statusText}`.trim() : statusLabel(req)}</span>
        <span>{req.resourceType}</span>
        {req.transferSize !== undefined && <span>{fmtSize(req.transferSize)}</span>}
        {fmtTime(req) && <span>{fmtTime(req)}</span>}
        {req.edited && <span className="tag">edited</span>}
      </div>

      <div className="quick" role="group" aria-label="Copy">
        <button onClick={() => quick('URL', req.url)}><Icon name="copy" size={12} /> URL</button>
        <button onClick={() => onCopyCode('curl')}><Icon name="copy" size={12} /> cURL</button>
        <button onClick={() => onCopyCode('python')}><Icon name="copy" size={12} /> Python</button>
        <button onClick={() => onCopyCode('fetch')}><Icon name="copy" size={12} /> fetch</button>
        {req.response?.body?.text !== undefined && <button onClick={() => quick('response body', req.response!.body!.text!)}><Icon name="copy" size={12} /> Response</button>}
      </div>

      {held && (
        <div className="holdbar" role="status">
          <span className="pill">{req.state === 'pending-request' ? 'Held before sending' : 'Held before the page receives it'}</span>
          {!editing && (
            <div className="hold-actions">
              <button className="primary" onClick={() => send({ t: 'forward', id: req.id })}>Forward</button>
              <button onClick={() => setEditing(true)}>Edit &amp; forward</button>
              <button className="danger" onClick={() => send({ t: 'block', id: req.id })}>Block</button>
            </div>
          )}
        </div>
      )}


      {editing && held ? (
        <Editor key={req.id + req.state} req={req} send={send} onCancel={() => setEditing(false)} />
      ) : (
        <>
          <nav className="tabs" role="tablist" aria-label="Request detail views" onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const index = TABS.indexOf(tab);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 :
              (index + TABS.length + (event.key === 'ArrowLeft' ? -1 : 1)) % TABS.length;
            setTab(TABS[next]);
            event.currentTarget.querySelectorAll('button')[next]?.focus();
          }}>
            {TABS.map((t) => (
              <button key={t} id={tabId + t} role="tab" aria-controls={tabId + "panel"} tabIndex={tab === t ? 0 : -1} aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </nav>
          <div className="panel" role="tabpanel" id={tabId + "panel"} aria-labelledby={tabId + tab} tabIndex={0}>
            {tab === 'Headers' && (
              <>
                <section>
                  <h4>General</h4>
                  <dl className="hdrs mono">
                    <div><dt>Status</dt><dd>{req.response ? `${req.response.status} ${req.response.statusText}` : req.error?.reason ?? 'No response yet'}</dd></div>
                    <div><dt>Type</dt><dd>{req.resourceType}</dd></div>
                    {req.response?.protocol && <div><dt>Protocol</dt><dd>{req.response.protocol}</dd></div>}
                    {req.transferSize !== undefined && <div><dt>Transferred</dt><dd>{fmtSize(req.transferSize)}</dd></div>}
                    {fmtTime(req) && <div><dt>Time</dt><dd>{fmtTime(req)}</dd></div>}
                  </dl>
                </section>
                <HeaderTable title="Request headers" headers={req.requestHeaders} flash={flash} />
                <HeaderTable title="Response headers" headers={req.response?.headers ?? []} flash={flash} />
              </>
            )}
            {tab === 'Payload' && <BodyView body={req.requestBody} empty="This request has no body." flash={flash} />}
            {tab === 'Response' && <ResponseBody key={`${req.id}-${previewsEnabled}`} req={req} readOnly={readOnly} previewsEnabled={previewsEnabled} flash={flash} send={send} />}
            {tab === 'Timing' && <TimingPanel req={req} />}
            {tab === 'Rules' && (
              <>
                <h4>Rules applied to this request</h4>
                {applied.length ? (
                  <ul className="plain">
                    {applied.map((r) => (
                      <li key={r.id}>{r.name} <span className="dim">({r.timing})</span></li>
                    ))}
                  </ul>
                ) : (
                  <p className="dim">No saved rule touched this request.</p>
                )}
                {!readOnly && <button onClick={() => onCreateRule(req)}>Create a rule from this request</button>}
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
