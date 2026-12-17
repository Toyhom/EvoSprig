import { useEffect, useMemo, useState } from 'react';
import { Icon } from './studio-ui';
import { HumanResponse } from './human-response';
import { OutputMediaStage, mediaAssets } from './media-preview';
import { OutputRenderer } from './output-renderer';
import { executionSteps, type DebugTarget } from './run-steps';
import type { Api, Lang, NodeExecutionDetail, NodeSpec, Run, StepSignal } from './types';

const say = (lang: Lang, zh: string, en: string) => (lang === 'zh' ? zh : en);

const statusLabels: Record<string, [string, string]> = {
  running: ['Running', '运行中'],
  succeeded: ['Completed', '已完成'],
  failed: ['Failed', '失败'],
  waiting_input: ['Waiting input', '等待确认'],
  waiting_external: ['Waiting tool', '等待工具'],
  canceled: ['Canceled', '已取消'],
  stopped: ['Stopped', '已停止'],
  skipped: ['Skipped', '已跳过'],
  queued: ['Queued', '排队中'],
};

const statusText = (status: string, lang: Lang) => statusLabels[status]?.[lang === 'zh' ? 1 : 0] ?? status;

function formatStepPath(path: string, lang: Lang): string {
  return path
    .replace(/^graph\//, '')
    .split('/')
    .map(part => {
      const match = /^(item|iteration)-(\d+)$/.exec(part);
      if (!match) return part;
      const idx = Number(match[2]) + 1;
      return match[1] === 'item'
        ? (lang === 'zh' ? `第 ${idx} 项` : `Item ${idx}`)
        : (lang === 'zh' ? `第 ${idx} 轮` : `Take ${idx}`);
    })
    .join(' › ');
}

function formatDuration(seconds?: number | null): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds)) return '';
  if (seconds < 0.05) return '<0.1s';
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  return `${mins}m${rem}s`;
}

function stepDurationSeconds(started?: string, finished?: string): number | undefined {
  if (!started || !finished) return undefined;
  const diff = (Date.parse(finished) - Date.parse(started)) / 1000;
  return Number.isFinite(diff) && diff >= 0 ? diff : undefined;
}

function formatEventTime(ts?: string): string {
  if (!ts) return '';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  return date.toTimeString().slice(0, 8);
}

function eventSummary(type: string, data: Record<string, unknown> | undefined, lang: Lang): string {
  if (!data) return '';
  if (type === 'model.completed' || type === 'model.rejected') {
    const usage = (data.usage ?? {}) as Record<string, unknown>;
    const model = typeof data.model === 'string' ? data.model : '';
    const inTok = Number(usage.input_tokens ?? 0);
    const outTok = Number(usage.output_tokens ?? 0);
    return [model, inTok || outTok ? `${inTok}→${outTok} tok` : ''].filter(Boolean).join(' · ');
  }
  if (type === 'model.started') {
    return typeof data.model === 'string' ? data.model : '';
  }
  if (type === 'tool.request' || type === 'tool.result' || type === 'tool.feedback' || type === 'tool.rejected') {
    return typeof data.tool === 'string' ? data.tool : '';
  }
  if (type === 'model.feedback' || type === 'model.validation') {
    return typeof data.reason === 'string' ? data.reason.slice(0, 120) : '';
  }
  if (type === 'context.pruned') {
    return say(lang, `已裁剪 ${String(data.pruned_results ?? 0)} 条工具输出`, `Pruned ${String(data.pruned_results ?? 0)} tool results`);
  }
  if (type === 'external.submitted' || type === 'external.failed') {
    return [data.tool, data.state ?? data.job_id].filter(Boolean).map(String).join(' · ');
  }
  return '';
}

function formatSignalLabel(signal: StepSignal, lang: Lang): string {
  const scoreText = typeof signal.score === 'number' ? signal.score.toFixed(2) : '';
  if (signal.accepted === true) {
    return scoreText ? `${scoreText} · ${say(lang, '通过', 'Pass')}` : say(lang, '通过', 'Pass');
  }
  if (signal.accepted === false) {
    return scoreText ? `${scoreText} · ${say(lang, '返工', 'Revise')}` : say(lang, '返工', 'Revise');
  }
  return scoreText;
}

function signalTone(signal: StepSignal): string {
  if (signal.accepted === true) return ' is-pass';
  if (signal.accepted === false) return ' is-revise';
  return '';
}

function formatTraceContent(content: unknown): string {
  if (content === null || content === undefined) return '';
  if (typeof content === 'string') return content;
  return JSON.stringify(content, null, 2);
}

type NodeInspectorRunProps = {
  run: Run | null;
  runs: Run[];
  loading: boolean;
  selectedNodeId: string | null;
  selectedNodeConfig?: NodeSpec;
  graphPath: string[];
  activeStepId: string | null;
  api: Api;
  lang: Lang;
  busy: boolean;
  dirty: boolean;
  running: boolean;
  onSelectRun: (runId: string) => void;
  onSelectStep: (stepId: string) => void;
  onRun: () => void;
  onDebug: (target: DebugTarget) => void;
  onImprove: (nodeId: string) => void;
  onRespond?: (path: string, response: unknown) => Promise<void>;
};

export function NodeInspectorRun({
  run,
  runs,
  loading,
  selectedNodeId,
  selectedNodeConfig,
  graphPath,
  activeStepId,
  api,
  lang,
  busy,
  dirty,
  running,
  onSelectRun,
  onSelectStep,
  onRun,
  onDebug,
  onImprove,
  onRespond,
}: NodeInspectorRunProps) {
  const [scope, setScope] = useState<'run' | 'node'>(() => (selectedNodeId ? 'node' : 'run'));
  const [subTab, setSubTab] = useState<'input' | 'process' | 'output'>('output');
  const [detail, setDetail] = useState<NodeExecutionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [childTarget, setChildTarget] = useState<string | null>(null);

  const steps = useMemo(() => (run ? executionSteps(run) : []), [run]);

  // Match the currently selected canvas node to an executed step path in the active run.
  const matchedNodeStepId = useMemo(() => {
    if (!run || !selectedNodeId) return null;
    if (activeStepId && (activeStepId === `graph/${selectedNodeId}` || activeStepId.endsWith(`/${selectedNodeId}`))) {
      return activeStepId;
    }
    const prefixParts = graphPath.filter(p => p !== 'body' && p !== 'branches');
    const exactDirect = ['graph', ...prefixParts, selectedNodeId].join('/');
    const directHit = steps.find(s => s.id === exactDirect);
    if (directHit) return directHit.id;
    // Match nested executions (e.g. map/loop/parallel child) in current subflow.
    const suffix = '/' + selectedNodeId;
    const matches = steps.filter(s => s.id.endsWith(suffix));
    if (matches.length) return matches[matches.length - 1].id;
    // Check skipped/checkpoint-only nodes from events.
    const skipped = (run.events ?? []).find(
      e => e.type === 'node.skipped' && typeof e.node_id === 'string' && (e.node_id === exactDirect || e.node_id.endsWith(suffix))
    );
    if (skipped && typeof skipped.node_id === 'string') return skipped.node_id;
    return null;
  }, [run, selectedNodeId, graphPath, activeStepId, steps]);

  const effectiveStepId = childTarget ?? activeStepId ?? matchedNodeStepId;

  // When user clicks a different canvas node while inspecting, follow it automatically.
  useEffect(() => {
    setChildTarget(null);
    if (selectedNodeId) {
      setScope('node');
    } else if (!activeStepId) {
      setScope('run');
    }
  }, [selectedNodeId, run?.run_id]);

  // Also switch to node scope when an explicit step is selected from timeline.
  useEffect(() => {
    if (activeStepId) {
      setChildTarget(null);
      setScope('node');
    }
  }, [activeStepId]);

  const targetStepStatus = steps.find(s => s.id === effectiveStepId)?.status ?? run?.status ?? '';

  useEffect(() => {
    if (!run || scope !== 'node' || !effectiveStepId) {
      setDetail(null);
      setDetailError('');
      setDetailLoading(false);
      return;
    }
    let alive = true;
    setDetailLoading(true);
    setDetailError('');
    const encoded = effectiveStepId.split('/').map(encodeURIComponent).join('/');
    api(`/runs/${run.run_id}/nodes/${encoded}`)
      .then(r => r.json())
      .then((next: NodeExecutionDetail) => {
        if (alive) setDetail(next);
      })
      .catch(err => {
        if (alive) {
          setDetail(null);
          setDetailError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (alive) setDetailLoading(false);
      });
    return () => { alive = false; };
  }, [run?.run_id, scope, effectiveStepId, targetStepStatus, run?.events?.length, api]);

  if (loading && !run) {
    return <p className="hint">{say(lang, '正在加载运行记录…', 'Loading run record…')}</p>;
  }

  if (!run) {
    return (
      <div className="inspector-empty">
        <span className="empty-symbol"><Icon name="play" size={20} /></span>
        <strong>{say(lang, '暂无运行记录', 'No runs yet')}</strong>
        <p>
          {say(
            lang,
            '运行智能体后，可在这里直观查看整体输入、每个节点的输入/过程/输出与状态。',
            'Run the workflow to inspect overall input, per-node inputs, process trace, status and outputs here.'
          )}
        </p>
        <button type="button" className="primary" disabled={busy || dirty || running} onClick={onRun}>
          <Icon name="play" size={13} />
          {say(lang, '运行', 'Run')}
        </button>
      </div>
    );
  }

  const totalTokens = Number(run.usage?.input_tokens ?? 0) + Number(run.usage?.output_tokens ?? 0);
  const canImproveSelected = Boolean(selectedNodeId && selectedNodeConfig && ['agent', 'model', 'code'].includes(selectedNodeConfig.type));
  const nodeDisplayName = effectiveStepId
    ? formatStepPath(effectiveStepId, lang)
    : (selectedNodeId ?? say(lang, '节点', 'Node'));

  const matchingSiblingSteps = selectedNodeId
    ? steps.filter(s => s.id === `graph/${selectedNodeId}` || s.id.endsWith(`/${selectedNodeId}`))
    : [];

  return (
    <div className="inspector-output dbg-inspector" aria-label={say(lang, '调试检视', 'Run inspection')}>
      {/* Compact Run Selector + Status Bar */}
      <div className="output-stage-header dbg-run-bar">
        <span className={`status-badge status-${run.status}`}>{statusText(run.status, lang)}</span>
        {runs.length > 1 ? (
          <select
            className="dbg-run-select"
            aria-label={say(lang, '选择运行记录', 'Select run')}
            value={run.run_id}
            onChange={e => onSelectRun(e.target.value)}
          >
            {runs.slice(0, 15).map((item, idx) => (
              <option key={item.run_id} value={item.run_id}>
                #{runs.length - idx} · {item.run_id.slice(0, 8)} ({statusText(item.status, lang)})
              </option>
            ))}
          </select>
        ) : (
          <span className="output-run-id">{run.run_id.slice(0, 10)}</span>
        )}
        <button type="button" className="output-rerun" disabled={busy || dirty || running} onClick={onRun}>
          <Icon name="play" size={12} />
          {say(lang, '运行', 'Run')}
        </button>
      </div>

      {/* Inline Human Approval Card when paused at a human gate */}
      {run.status === 'waiting_input' && onRespond && run.waiting?.some(w => w.kind === 'human') && (
        <div className="dbg-approval-stack" aria-label={say(lang, '人工审批', 'Human approval')}>
          {run.waiting.filter(w => w.kind === 'human').map(wait => {
            const waitInput = wait.input && typeof wait.input === 'object' ? wait.input as Record<string, unknown> : null;
            const waitHasMedia = mediaAssets(wait.input).length > 0;
            const waitReview = typeof waitInput?.review === 'string' ? waitInput.review : '';
            const waitScore = typeof waitInput?.score === 'number' ? waitInput.score : null;
            const waitAccepted = typeof waitInput?.accepted === 'boolean'
              ? waitInput.accepted
              : (waitScore !== null ? waitScore >= 0.85 : true);
            const schemaTitle = typeof (wait.schema as { title?: unknown } | undefined)?.title === 'string'
              ? String((wait.schema as { title: string }).title)
              : '';
            return (
              <section key={run.run_id + ':' + wait.path} className="dbg-approval-card">
                <div className="dbg-approval-head" title={wait.path}>
                  <span className="step-dot step-waiting_input" aria-hidden="true" />
                  <strong>{schemaTitle || say(lang, '等待人工确认', 'Approval required')}</strong>
                  {!schemaTitle && <span className="dbg-approval-path">{formatStepPath(wait.path, lang)}</span>}
                </div>
                {waitHasMedia && <OutputMediaStage value={wait.input} lang={lang} />}
                {(waitScore !== null || waitReview) && (
                  <p className="dbg-approval-note">
                    {waitScore !== null && (
                      <span className={`dbg-signal-pill ${waitAccepted ? 'is-pass' : 'is-revise'}`}>
                        {waitScore.toFixed(2)}
                      </span>
                    )}
                    {waitReview && <span>{waitReview}</span>}
                  </p>
                )}
                <div className="dbg-approval-form">
                  <HumanResponse
                    wait={wait}
                    lang={lang}
                    onSubmit={response => onRespond(wait.path, response)}
                  />
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Scope Switcher: Whole Run vs Selected Node */}
      <div className="dbg-scope-switch" role="tablist" aria-label={say(lang, '检视范围', 'Inspection scope')}>
        <button
          type="button"
          role="tab"
          aria-selected={scope === 'run'}
          className={scope === 'run' ? 'active' : ''}
          onClick={() => { setScope('run'); setChildTarget(null); }}
        >
          {say(lang, '整次运行', 'Run overview')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={scope === 'node'}
          disabled={!selectedNodeId && !effectiveStepId}
          className={scope === 'node' ? 'active' : ''}
          onClick={() => setScope('node')}
        >
          {say(lang, '节点', 'Node')}
          {(selectedNodeId || effectiveStepId) && (
            <span className="dbg-scope-node-name">· {selectedNodeId ?? effectiveStepId?.split('/').pop()}</span>
          )}
        </button>
      </div>

      {/* ==================== RUN OVERVIEW: INPUT -> STEPS -> FINAL OUTPUT ==================== */}
      {scope === 'run' ? (
        <div className="dbg-overview-stack">
          <div className="dbg-metrics-row">
            {run.duration_seconds !== undefined && (
              <span>{formatDuration(run.duration_seconds)}</span>
            )}
            <span>{steps.filter(s => s.status === 'succeeded').length}/{steps.length} {say(lang, '步完成', 'steps')}</span>
            {totalTokens > 0 && <span>{totalTokens.toLocaleString()} tok</span>}
          </div>

          {run.error != null && (
            <div className="dbg-error-card" role="alert">
              <div className="dbg-error-head">
                <strong>{String((run.error as { code?: string }).code ?? 'error')}</strong>
                {typeof (run.error as { node_id?: string }).node_id === 'string' && (
                  <button
                    type="button"
                    className="text-action"
                    onClick={() => {
                      const errNode = String((run.error as { node_id: string }).node_id);
                      onSelectStep(errNode);
                      setScope('node');
                      setSubTab('process');
                    }}
                  >
                    {say(lang, '定位失败节点', 'Inspect failed node')}
                  </button>
                )}
              </div>
              <p>{String((run.error as { message?: string }).message ?? JSON.stringify(run.error))}</p>
            </div>
          )}

          {/* 1. Overall Input */}
          <div className="dbg-section-card">
            <OutputRenderer
              value={run.input}
              lang={lang}
              title={say(lang, '整体输入', 'Overall input')}
              emptyText={say(lang, '无输入参数', 'No run input')}
              showMedia={false}
            />
          </div>

          {/* 2. Intermediate Process Timeline */}
          <div className="dbg-section-card">
            <div className="out-renderer-bar">
              <span className="out-renderer-title">{say(lang, '中间过程（点击节点看详情）', 'Process timeline')}</span>
              <span className="out-type-tag">{steps.length} {say(lang, '步', 'steps')}</span>
            </div>
            {steps.length === 0 ? (
              <p className="hint">{say(lang, '暂无节点执行记录', 'No node steps recorded yet.')}</p>
            ) : (
              <div className="dbg-timeline" role="list" aria-label={say(lang, '节点执行时间线', 'Node execution timeline')}>
                {steps.map(step => {
                  const dur = stepDurationSeconds(step.started, step.finished);
                  const isCurrent = effectiveStepId === step.id;
                  const signal = run.step_signals?.[step.id];
                  const sigLabel = signal ? formatSignalLabel(signal, lang) : '';
                  return (
                    <button
                      type="button"
                      key={step.id}
                      className={`dbg-timeline-row${isCurrent ? ' is-active' : ''}`}
                      onClick={() => {
                        onSelectStep(step.id);
                        setChildTarget(null);
                        setScope('node');
                      }}
                      title={step.id}
                    >
                      <span className={`step-dot step-${step.status}`} aria-hidden="true" />
                      <span className="dbg-tl-name">{formatStepPath(step.id, lang)}</span>
                      {sigLabel ? (
                        <span className={`dbg-signal-pill${signalTone(signal!)}`}>{sigLabel}</span>
                      ) : (
                        <span className="dbg-tl-status">{statusText(step.status, lang)}</span>
                      )}
                      {dur !== undefined && <span className="dbg-tl-dur">{formatDuration(dur)}</span>}
                      <Icon name="arrow" size={12} />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 3. Final Output */}
          <div className="dbg-section-card">
            <OutputRenderer
              value={run.output}
              lang={lang}
              title={say(lang, '最终输出', 'Final output')}
              emptyText={
                run.status === 'running' || run.status === 'queued'
                  ? say(lang, '运行中，完成后在此呈现输出…', 'Running… output will appear once finished.')
                  : say(lang, '本次运行未产出最终结果', 'No final output produced.')
              }
            />
          </div>
        </div>
      ) : (
        /* ==================== SINGLE NODE INSPECTOR: INPUT | PROCESS | OUTPUT ==================== */
        <div className="dbg-node-stack">
          <div className="dbg-node-header">
            <div className="dbg-node-title-line">
              <strong title={effectiveStepId ?? selectedNodeId ?? ''}>{nodeDisplayName}</strong>
              {detail && <span className="pill">{detail.type}</span>}
              {detail && <span className={`status-badge status-${detail.status}`}>{statusText(detail.status, lang)}</span>}
            </div>

            {detail?.metrics && (
              <div className="dbg-metrics-row">
                {detail.metrics.duration_seconds != null && (
                  <span>{formatDuration(detail.metrics.duration_seconds)}</span>
                )}
                {detail.metrics.model && <span>{detail.metrics.model}</span>}
                {(detail.metrics.model_calls ?? 0) > 0 && (
                  <span>{detail.metrics.model_calls} {say(lang, '次模型', 'calls')}</span>
                )}
                {((detail.metrics.input_tokens ?? 0) + (detail.metrics.output_tokens ?? 0)) > 0 && (
                  <span>{detail.metrics.input_tokens ?? 0}→{detail.metrics.output_tokens ?? 0} tok</span>
                )}
                {(detail.metrics.tool_calls ?? 0) > 0 && (
                  <span>{detail.metrics.tool_calls} {say(lang, '次工具', 'tools')}</span>
                )}
                {(detail.metrics.output_retries ?? 0) > 0 && (
                  <span>{detail.metrics.output_retries} {say(lang, '次重试', 'retries')}</span>
                )}
              </div>
            )}

            {/* If this node ran multiple times (e.g. inside map/loop), allow picking the instance */}
            {matchingSiblingSteps.length > 1 && (
              <div className="dbg-instance-bar">
                <span>{say(lang, '执行实例', 'Execution')}</span>
                <select
                  aria-label={say(lang, '选择节点执行实例', 'Select node execution instance')}
                  value={effectiveStepId ?? ''}
                  onChange={e => { setChildTarget(null); onSelectStep(e.target.value); }}
                >
                  {matchingSiblingSteps.map(step => (
                    <option key={step.id} value={step.id}>
                      {formatStepPath(step.id, lang)} ({statusText(step.status, lang)})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {!effectiveStepId ? (
            <div className="dbg-section-card">
              <p className="hint">
                {say(
                  lang,
                  '该节点在当前运行中尚未执行（可能被分支跳过，或是在上次运行之后新增的节点）。',
                  'This node did not execute in the selected run (it may have been skipped or added after this run).'
                )}
              </p>
              <div className="dbg-node-actions">
                <button type="button" onClick={() => setScope('run')}>
                  {say(lang, '查看整次运行', 'View run overview')}
                </button>
                {canImproveSelected && selectedNodeId && (
                  <button type="button" onClick={() => onImprove(selectedNodeId)}>
                    <Icon name="spark" size={12} />
                    {say(lang, '优化节点', 'Optimize')}
                  </button>
                )}
              </div>
            </div>
          ) : detailLoading && !detail ? (
            <p className="hint">{say(lang, '正在读取节点输入、过程与输出…', 'Loading node details…')}</p>
          ) : detailError ? (
            <p role="alert" className="debug-error">{detailError}</p>
          ) : detail ? (
            <>
              {/* Compound node children switcher (map/loop/parallel) */}
              {childTarget && matchedNodeStepId && childTarget !== matchedNodeStepId && (
                <button
                  type="button"
                  className="dbg-back-parent"
                  onClick={() => setChildTarget(null)}
                >
                  ← {say(lang, '返回父节点', 'Back to parent')} ({formatStepPath(matchedNodeStepId, lang)})
                </button>
              )}

              {detail.children && detail.children.length > 0 && (
                <div className="dbg-children-strip">
                  <span className="dbg-children-label">
                    {say(lang, `包含 ${detail.children.length} 个子步骤`, `${detail.children.length} nested steps`)}
                  </span>
                  <div className="dbg-children-list">
                    {detail.children.map(child => {
                      const childSignal = child.signal ?? run.step_signals?.[child.node_id];
                      const childSigLabel = childSignal ? formatSignalLabel(childSignal, lang) : '';
                      return (
                        <button
                          type="button"
                          key={child.node_id}
                          className="dbg-child-chip"
                          onClick={() => setChildTarget(child.node_id)}
                          title={child.node_id}
                        >
                          <span className={`step-dot step-${child.status}`} />
                          <span>{formatStepPath(child.node_id, lang)}</span>
                          {childSigLabel && (
                            <span className={`dbg-signal-pill${signalTone(childSignal!)}`}>{childSigLabel}</span>
                          )}
                          {child.duration_seconds != null && <small>{formatDuration(child.duration_seconds)}</small>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Three-Way Sub-Tabs: Input | Process | Output */}
              <div className="dbg-io-tabs" role="tablist" aria-label={say(lang, '节点数据视图', 'Node data sections')}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={subTab === 'input'}
                  className={subTab === 'input' ? 'active' : ''}
                  onClick={() => setSubTab('input')}
                >
                  {say(lang, '输入', 'Input')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={subTab === 'process'}
                  className={subTab === 'process' ? 'active' : ''}
                  onClick={() => setSubTab('process')}
                >
                  {say(lang, '过程', 'Process')}
                  {((detail.trace?.length ?? 0) + (detail.events?.length ?? 0)) > 0 && (
                    <small>{detail.trace?.length || detail.events?.length}</small>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={subTab === 'output'}
                  className={subTab === 'output' ? 'active' : ''}
                  onClick={() => setSubTab('output')}
                >
                  {say(lang, '输出', 'Output')}
                </button>
              </div>

              {detail.error != null && (
                <div className="dbg-error-card" role="alert">
                  <strong>{String((detail.error as { code?: string }).code ?? 'failed')}</strong>
                  <p>{String((detail.error as { message?: string }).message ?? JSON.stringify(detail.error))}</p>
                </div>
              )}

              {/* Sub-tab 1: Node Inputs */}
              {subTab === 'input' && (
                <div className="dbg-section-card">
                  <OutputRenderer
                    value={detail.inputs}
                    lang={lang}
                    title={say(lang, '节点入参', 'Resolved inputs')}
                    emptyText={say(lang, '该节点无输入参数', 'No inputs for this node')}
                  />
                </div>
              )}

              {/* Sub-tab 2: Node Process (Trace + Feedback + Events) */}
              {subTab === 'process' && (
                <div className="dbg-process-stack">
                  {!!detail.feedback?.length && (
                    <div className="dbg-section-card dbg-feedback-card">
                      <div className="out-renderer-bar">
                        <span className="out-renderer-title">{say(lang, '校验重试反馈', 'Correction feedback')}</span>
                        <span className="out-type-tag">{detail.feedback.length}</span>
                      </div>
                      {detail.feedback.map((item, idx) => (
                        <p key={idx} className="dbg-feedback-item">
                          {item.reason ?? item.feedback?.message ?? JSON.stringify(item)}
                        </p>
                      ))}
                    </div>
                  )}

                  {detail.trace && detail.trace.length > 0 && (
                    <div className="dbg-section-card">
                      <div className="out-renderer-bar">
                        <span className="out-renderer-title">{say(lang, '模型与工具调用过程', 'Model & tool trace')}</span>
                        <span className="out-type-tag">{detail.trace.length} {say(lang, '轮', 'msgs')}</span>
                      </div>
                      <div className="dbg-trace-list">
                        {detail.trace.map((msg, idx) => {
                          const roleLabel = ({
                            system: say(lang, '系统指令', 'System'),
                            user: say(lang, '用户消息', 'User'),
                            assistant: msg.final ? say(lang, '模型输出', 'Assistant · Final') : say(lang, '模型回复', 'Assistant'),
                            tool: say(lang, '工具返回', 'Tool result'),
                          })[msg.role] ?? msg.role;
                          const body = formatTraceContent(msg.content);
                          const isCollapsible = msg.role === 'system' || body.length > 360;
                          return (
                            <div key={idx} className={`dbg-trace-msg role-${msg.role}`}>
                              <div className="dbg-trace-role">
                                <span>{roleLabel}</span>
                                {msg.tool_call_id && <small>{msg.tool_call_id.slice(0, 10)}</small>}
                              </div>
                              {body && (
                                isCollapsible ? (
                                  <details className="dbg-trace-fold" open={msg.role !== 'system' && idx >= detail.trace!.length - 2}>
                                    <summary>
                                      {body.slice(0, 92).replace(/\s+/g, ' ')}
                                      {body.length > 92 ? '…' : ''}
                                    </summary>
                                    <pre className="dbg-trace-pre">{body}</pre>
                                  </details>
                                ) : (
                                  <pre className="dbg-trace-pre">{body}</pre>
                                )
                              )}
                              {msg.tool_calls && msg.tool_calls.length > 0 && (
                                <div className="dbg-tool-calls">
                                  {msg.tool_calls.map((tc, tcIdx) => (
                                    <div key={tc.id || tcIdx} className="dbg-tool-call-item">
                                      <div className="dbg-tool-call-name">
                                        <Icon name="tool" size={11} />
                                        <code>{tc.name}</code>
                                      </div>
                                      <pre className="dbg-trace-pre">{formatTraceContent(tc.arguments)}</pre>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {detail.events && detail.events.length > 0 && (
                    <div className="dbg-section-card">
                      <div className="out-renderer-bar">
                        <span className="out-renderer-title">{say(lang, '执行事件流', 'Execution events')}</span>
                        <span className="out-type-tag">{detail.events.length}</span>
                      </div>
                      <div className="dbg-event-list">
                        {detail.events.map((ev, idx) => {
                          const info = eventSummary(ev.type, ev.data, lang);
                          return (
                            <div key={ev.sequence ?? idx} className="dbg-event-row">
                              <span className="dbg-event-time">{formatEventTime(ev.timestamp)}</span>
                              <code className="dbg-event-type">{ev.type}</code>
                              {info && <span className="dbg-event-info" title={info}>{info}</span>}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {!detail.trace?.length && !detail.events?.length && !detail.feedback?.length && (
                    <p className="hint">{say(lang, '该节点为直接计算节点，无额外过程日志。', 'No intermediate trace events recorded for this node.')}</p>
                  )}
                </div>
              )}

              {/* Sub-tab 3: Node Output */}
              {subTab === 'output' && (
                <div className="dbg-section-card">
                  <OutputRenderer
                    value={detail.output}
                    lang={lang}
                    title={say(lang, '节点产出', 'Node output')}
                    emptyText={
                      detail.status === 'failed'
                        ? say(lang, '节点执行失败，未产生输出', 'Node failed without producing output.')
                        : say(lang, '暂无输出', 'No output yet')
                    }
                  />
                </div>
              )}

              {/* Footer Actions: Debug With Saved Inputs + Optimize Node */}
              <div className="dbg-node-actions">
                {detail.name !== 'debug_start' && (
                  <button
                    type="button"
                    disabled={busy || dirty || running}
                    onClick={() => onDebug({ name: detail.name, path: detail.path, source_prefix: detail.source_prefix, runId: run.run_id })}
                  >
                    <Icon name="play" size={12} />
                    {say(lang, '用此输入单点调试', 'Debug with these inputs')}
                  </button>
                )}
                {canImproveSelected && selectedNodeId && (
                  <button
                    type="button"
                    disabled={busy || running}
                    onClick={() => onImprove(selectedNodeId)}
                  >
                    <Icon name="spark" size={12} />
                    {say(lang, '优化此节点', 'Optimize node')}
                  </button>
                )}
              </div>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
