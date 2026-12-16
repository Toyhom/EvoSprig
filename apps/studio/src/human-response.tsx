import {useRef,useState} from 'react';
import {empty,ValueField} from './debug-panel';
import type {Schema} from './debug-panel';
import type {Lang,Run} from './types';

function findActionField(schema: Schema): { key: string; options: { const: unknown; title: string }[] } | null {
  if (schema.type !== 'object' || !schema.properties) return null;
  const entries = Object.entries(schema.properties).filter(([, prop]) =>
    Array.isArray(prop.oneOf) &&
    prop.oneOf.length >= 2 &&
    prop.oneOf.length <= 3 &&
    prop.oneOf.every(opt => opt.const !== undefined && typeof opt.title === 'string' && opt.title.trim().length > 0)
  );
  if (entries.length !== 1) return null;
  const [key, prop] = entries[0];
  return {
    key,
    options: (prop.oneOf ?? []).map(opt => ({ const: opt.const, title: String(opt.title) })),
  };
}

export function HumanResponse({wait,lang,onSubmit}:{wait:Run['waiting'][number];lang:Lang;onSubmit:(value:unknown)=>Promise<void>}){
  const schema=(wait.schema??{type:'object'}) as Schema;
  const shown=wait.input&&typeof wait.input==='object'?wait.input as Record<string,unknown>:{};
  const candidate=Object.fromEntries(Object.keys(schema.properties??{}).filter(key=>key in shown).map(key=>[key,shown[key]]));
  const canReuse=wait.kind==='human'&&Object.keys(candidate).length>0&&(schema.required??[]).every(key=>key in candidate);
  const [value,setValue]=useState<unknown>(canReuse?candidate:empty(schema));
  const [busy,setBusy]=useState(false);
  const [editing,setEditing]=useState(!canReuse);
  const containerRef=useRef<HTMLDivElement>(null);
  const say=(zh:string,en:string)=>lang==='zh'?zh:en;

  const actionField = editing && !canReuse ? findActionField(schema) : null;

  async function submitPayload(payload: unknown) {
    const root = containerRef.current;
    if (root) {
      const fields = root.querySelectorAll<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>('input,textarea,select');
      if (Array.from(fields).some(field => !field.reportValidity())) return;
    }
    setBusy(true);
    try {
      await onSubmit(payload);
    } finally {
      setBusy(false);
    }
  }

  if (actionField && schema.properties) {
    const obj = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    const otherEntries = Object.entries(schema.properties).filter(([k]) => k !== actionField.key);
    return (
      <div ref={containerRef} className="human-response-actions-mode">
        {otherEntries.map(([key, prop]) => (
          <div key={key} className="human-response-field">
            <ValueField
              schema={prop}
              value={obj[key]}
              onChange={next => setValue({ ...obj, [key]: next })}
              label={prop.title || key}
              lang={lang}
            />
          </div>
        ))}
        <div className="human-action-row">
          {actionField.options.map((opt, idx) => (
            <button
              key={JSON.stringify(opt.const)}
              type="button"
              className={idx === 0 ? 'primary' : 'secondary'}
              disabled={busy}
              onClick={() => void submitPayload({ ...obj, [actionField.key]: opt.const })}
            >
              {busy ? say('正在提交…', 'Submitting…') : opt.title}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef}>
      {canReuse&&<label className="check"><input type="checkbox" checked={editing} onChange={e=>setEditing(e.target.checked)}/>{say('调整后再继续','Edit before continuing')}</label>}
      {editing&&<ValueField schema={schema} value={value} onChange={setValue} label={schema.title||say('你的回复','Your response')} lang={lang}/>}
      <button type="button" disabled={busy} onClick={() => void submitPayload(editing?value:candidate)}>
        {busy?say('正在提交…','Submitting…'):canReuse&&!editing?say('采用当前结果并继续','Use shown result and continue'):say('提交并继续','Submit and continue')}
      </button>
    </div>
  );
}
