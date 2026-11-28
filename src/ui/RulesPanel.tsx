import { useEffect, useRef, useState } from 'react';
import type { Rule } from '../core/types';
import type { UiMsg } from '../core/protocol';
import { newRule, parseRules } from '../core/rules';
import { headersToText, linesToList, textToHeaders } from './fmt';

function RuleForm({ rule, onChange, onDelete }: { rule: Rule; onChange: (r: Rule) => void; onDelete: () => void }) {
  const set = (p: Partial<Rule>) => onChange({ ...rule, ...p });
  const [expanded, setExpanded] = useState(rule.name === 'New rule');
  const req = rule.request;
  const res = rule.response;
  return (
    <details className="rule" open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>
        <input
          type="checkbox"
          checked={rule.enabled}
          aria-label={`Enable ${rule.name}`}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => set({ enabled: e.target.checked })}
        />
        <span className="rule-name">{rule.name}</span>
        <span className="dim">{rule.timing}</span>
      </summary>
      <div className="rule-body">
        <label className="field">
          <span>Name</span>
          <input value={rule.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          <span>URL pattern (use * as a wildcard, or start with re: for a regular expression)</span>
          <input className="mono" value={rule.match.urlGlob} spellCheck={false} onChange={(e) => set({ match: { ...rule.match, urlGlob: e.target.value } })} />
        </label>
        <div className="field-row">
          <label className="field grow">
            <span>Methods (comma separated, empty = any)</span>
            <input value={(rule.match.methods ?? []).join(', ')} onChange={(e) => set({ match: { ...rule.match, methods: linesToList(e.target.value)?.map((m) => m.toUpperCase()) } })} />
          </label>
          <label className="field grow">
            <span>Resource types (empty = any)</span>
            <input value={(rule.match.resourceTypes ?? []).join(', ')} onChange={(e) => set({ match: { ...rule.match, resourceTypes: linesToList(e.target.value) } })} />
          </label>
        </div>
        <label className="field">
          <span>When it matches</span>
          <select value={rule.timing} onChange={(e) => set({ timing: e.target.value as Rule['timing'] })}>
            <option value="auto">Apply the changes and forward automatically</option>
            <option value="pause-request">Hold the request and pre-fill the editor</option>
            <option value="pause-response">Hold the response and pre-fill the editor</option>
          </select>
        </label>

        <label className="inline">
          <input type="checkbox" checked={!!req} onChange={(e) => set({ request: e.target.checked ? {} : undefined })} /> Change the request
        </label>
        {req && (
          <div className="subform">
            <div className="field-row">
              <label className="field narrow"><span>Method</span><input value={req.method ?? ''} onChange={(e) => set({ request: { ...req, method: e.target.value.toUpperCase() || undefined } })} /></label>
              <label className="field grow"><span>URL</span><input className="mono" value={req.url ?? ''} onChange={(e) => set({ request: { ...req, url: e.target.value || undefined } })} /></label>
            </div>
            <label className="field"><span>Set headers (one “Name: value” per line)</span>
              <textarea className="mono" rows={3} defaultValue={headersToText(req.setHeaders)} onBlur={(e) => set({ request: { ...req, setHeaders: textToHeaders(e.target.value) } })} /></label>
            <label className="field"><span>Remove headers (one name per line)</span>
              <textarea className="mono" rows={2} defaultValue={(req.removeHeaders ?? []).join('\n')} onBlur={(e) => set({ request: { ...req, removeHeaders: linesToList(e.target.value) } })} /></label>
            <label className="field"><span>Replace body (empty = keep)</span>
              <textarea className="mono" rows={3} value={req.body ?? ''} onChange={(e) => set({ request: { ...req, body: e.target.value || undefined } })} /></label>
          </div>
        )}

        <label className="inline">
          <input type="checkbox" checked={!!res} onChange={(e) => set({ response: e.target.checked ? {} : undefined })} /> Change the response
        </label>
        {res && (
          <div className="subform">
            <label className="field narrow"><span>Status</span>
              <input inputMode="numeric" value={res.status ?? ''} onChange={(e) => set({ response: { ...res, status: e.target.value ? Number(e.target.value) : undefined } })} /></label>
            <label className="field"><span>Set headers (one “Name: value” per line)</span>
              <textarea className="mono" rows={3} defaultValue={headersToText(res.setHeaders)} onBlur={(e) => set({ response: { ...res, setHeaders: textToHeaders(e.target.value) } })} /></label>
            <label className="field"><span>Remove headers (one name per line)</span>
              <textarea className="mono" rows={2} defaultValue={(res.removeHeaders ?? []).join('\n')} onBlur={(e) => set({ response: { ...res, removeHeaders: linesToList(e.target.value) } })} /></label>
            <label className="field"><span>Replace body (empty = keep)</span>
              <textarea className="mono" rows={3} value={res.body ?? ''} onChange={(e) => set({ response: { ...res, body: e.target.value || undefined } })} /></label>
          </div>
        )}
        <div className="actions">
          <span className="spacer" />
          <button className="danger" onClick={onDelete}>Delete rule</button>
        </div>
      </div>
    </details>
  );
}

export function RulesPanel({
  rules,
  send,
  seed,
  onSeedUsed,
}: {
  rules: Rule[];
  send: (m: UiMsg) => void;
  seed?: Rule;
  onSeedUsed: () => void;
}) {
  const [draft, setDraft] = useState<Rule[]>(rules);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string>();
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!dirty) setDraft(rules);
  }, [rules, dirty]);

  useEffect(() => {
    if (seed) {
      setDraft((d) => [...d, seed]);
      setDirty(true);
      onSeedUsed();
    }
  }, [seed]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (next: Rule[]) => {
    setDraft(next);
    setDirty(true);
  };
  const save = () => {
    send({ t: 'rules', rules: draft });
    setDirty(false);
  };
  const exportJson = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'wirefolio-rules.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importJson = async (f: File) => {
    try {
      update([...draft, ...parseRules(JSON.parse(await f.text()))]);
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that file.');
    }
  };

  return (
    <section className="rules" aria-label="Rules">
      <div className="actions">
        <button onClick={() => update([...draft, newRule()])}>Add rule</button>
        <button onClick={() => file.current?.click()}>Import JSON</button>
        <button onClick={exportJson} disabled={!draft.length}>Export JSON</button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
        <span className="spacer" />
        <button className="primary" disabled={!dirty} onClick={save}>{dirty ? 'Save rules' : 'Saved'}</button>
      </div>
      {error && <p className="note warn" role="alert">{error}</p>}
      <p className="dim small">Rules apply to future requests. Rows already captured are not changed.</p>
      {draft.length === 0 && <p className="empty-line">No rules yet. Add one, or open a request and choose “Create a rule from this request”.</p>}
      {draft.map((r, i) => (
        <RuleForm key={r.id} rule={r} onChange={(nr) => update(draft.map((x, j) => (j === i ? nr : x)))} onDelete={() => update(draft.filter((_, j) => j !== i))} />
      ))}
    </section>
  );
}
