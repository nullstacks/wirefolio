import { useMemo, useState } from 'react';
import type { CapturedRequest, Hdr } from '../core/types';
import type { UiMsg } from '../core/protocol';
import { getHeader, isIdentityEncoding, stripPseudo } from '../core/headers';
import { tryPretty } from './fmt';

interface Row {
  name: string;
  value: string;
}

const toRows = (h: Hdr[]): Row[] => h.map(([name, value]) => ({ name, value }));
const fromRows = (r: Row[]): Hdr[] => r.filter((x) => x.name.trim()).map((x) => [x.name.trim(), x.value]);

function HeaderGrid({
  rows,
  setRows,
  lockHost,
}: {
  rows: Row[];
  setRows: (r: Row[]) => void;
  lockHost: boolean;
}) {
  return (
    <div className="hgrid" role="group" aria-label="Headers">
      {rows.map((r, i) => {
        const locked = lockHost && r.name.toLowerCase() === 'host';
        return (
          <div className="hrow" key={i}>
            <input
              aria-label={`Header ${i + 1} name`}
              value={r.name}
              disabled={locked}
              spellCheck={false}
              onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
            />
            <input
              aria-label={`Header ${i + 1} value`}
              value={r.value}
              disabled={locked}
              title={locked ? 'Host cannot be overridden by the network stack' : undefined}
              spellCheck={false}
              onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
            />
            <button className="icon" aria-label={`Remove header ${r.name || i + 1}`} disabled={locked} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
        );
      })}
      <button className="link" onClick={() => setRows([...rows, { name: '', value: '' }])}>
        Add header
      </button>
    </div>
  );
}

/** Raw editor for a held request or response. Submits the COMPLETE header list. */
export function Editor({
  req,
  send,
  onCancel,
}: {
  req: CapturedRequest;
  send: (m: UiMsg) => void;
  onCancel: () => void;
}) {
  const stage = req.state === 'pending-response' ? 'response' : 'request';
  const pre = req.prefill;

  // --- initial values: rule prefill wins over the captured original
  const init = useMemo(() => {
    if (stage === 'request') {
      const p = pre?.request;
      return {
        method: p?.method ?? req.method,
        url: p?.url ?? req.url,
        headers: toRows(stripPseudo(p?.headers ?? req.requestHeaders)),
        body: p?.body ?? req.requestBody?.text ?? '',
      };
    }
    const p = pre?.response;
    const r = req.response!;
    return {
      status: String(p?.status ?? r.status),
      statusText: p?.statusText ?? r.statusText,
      headers: toRows(p?.headers ?? r.headers),
      body: p?.body ?? r.body?.text ?? '',
    };
  }, [req.id, stage]); // eslint-disable-line react-hooks/exhaustive-deps

  const [method, setMethod] = useState((init as any).method ?? '');
  const [url, setUrl] = useState((init as any).url ?? '');
  const [status, setStatus] = useState((init as any).status ?? '');
  const [statusText, setStatusText] = useState((init as any).statusText ?? '');
  const [headers, setHeaders] = useState<Row[]>(init.headers);
  const [body, setBody] = useState(init.body);

  const b = stage === 'request' ? req.requestBody : req.response?.body;
  const bodyEditable = !b || (!b.isBinary && !b.truncated && !b.evicted);
  const bodyNote = !b
    ? undefined
    : b.isBinary
      ? 'Binary body: shown as a size only and not editable.'
      : b.truncated
        ? 'This body was truncated at capture time, so editing it is disabled.'
        : b.evicted
          ? 'The body is not available (evicted or unreadable), so editing it is disabled. You can still edit status and headers.'
          : undefined;

  const originalBody = b?.text ?? '';
  const bodyChanged = bodyEditable && body !== originalBody;
  const encoding = getHeader(fromRows(headers), 'content-encoding');
  const warnEncoding = stage === 'request' && bodyChanged && !isIdentityEncoding(fromRows(headers));
  const pretty = tryPretty(body);
  const statusNum = Number(status);
  const statusOk = Number.isInteger(statusNum) && statusNum >= 100 && statusNum <= 599;

  const submit = () => {
    const h = fromRows(headers);
    send({
      t: 'forward',
      id: req.id,
      edit:
        stage === 'request'
          ? { request: { method: method.trim().toUpperCase(), url: url.trim(), headers: h, body: bodyEditable ? body : undefined } }
          : { response: { status: statusNum, statusText, headers: h, body: bodyEditable ? body : undefined } },
    });
    onCancel();
  };

  return (
    <div className="editor" data-testid="editor">
      {pre && <p className="note info">Pre-filled by {req.appliedRuleIds.length === 1 ? 'a rule' : `${req.appliedRuleIds.length} rules`}. Review before forwarding.</p>}

      {stage === 'request' ? (
        <div className="field-row">
          <label className="field narrow">
            <span>Method</span>
            <input value={method} onChange={(e) => setMethod(e.target.value)} spellCheck={false} />
          </label>
          <label className="field grow">
            <span>URL</span>
            <input value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
          </label>
        </div>
      ) : (
        <div className="field-row">
          <label className="field narrow">
            <span>Status</span>
            <input value={status} inputMode="numeric" aria-invalid={!statusOk} onChange={(e) => setStatus(e.target.value)} />
          </label>
          <label className="field grow">
            <span>Status text</span>
            <input value={statusText} onChange={(e) => setStatusText(e.target.value)} />
          </label>
        </div>
      )}

      <h4>Headers</h4>
      <HeaderGrid rows={headers} setRows={setHeaders} lockHost={stage === 'request'} />

      <h4>Body</h4>
      {bodyNote && <p className="note warn">{bodyNote}</p>}
      {warnEncoding && (
        <p className="note warn">
          The original body was “{encoding}”-encoded. The edited body is sent as plain bytes and Content-Encoding and Content-Length are removed.
        </p>
      )}
      {stage === 'response' && bodyChanged && (
        <p className="note info">The page will receive your body exactly as written. Content-Encoding is removed and Content-Length is recalculated.</p>
      )}
      <textarea
        className="mono body-edit"
        aria-label={stage === 'request' ? 'Request body' : 'Response body'}
        value={bodyEditable ? body : ''}
        disabled={!bodyEditable}
        spellCheck={false}
        onChange={(e) => setBody(e.target.value)}
      />
      <div className="actions">
        {pretty && bodyEditable && (
          <button className="link" onClick={() => setBody(pretty)}>
            Pretty-print JSON
          </button>
        )}
        <span className="spacer" />
        <button onClick={onCancel}>Cancel edit</button>
        <button className="primary" disabled={stage === 'response' && !statusOk} onClick={submit}>
          Forward edited
        </button>
      </div>
    </div>
  );
}
