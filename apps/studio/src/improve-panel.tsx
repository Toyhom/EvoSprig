import { useEffect, useMemo, useState } from 'react';
import { Icon } from './studio-ui';
import { usedResources, type Api, type Document, type Graph, type Lang, type NodeSpec } from './types';

type Props = { doc: Document; api: Api; lang: Lang; onError: (error: unknown) => void; dirty: boolean; initialTarget?: string };
const json = (value: unknown) => JSON.stringify(value, null, 2);
const post = (body?: unknown): RequestInit => ({ method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) });
const short = (value: string) => value.slice(0, 8);
const say = (lang: Lang, zh: string, en: string) => (lang === 'zh' ? zh : en);

type SuiteInfo = { suite_id: string; suite: { id: string; search: unknown[]; selection: unknown[]; release: unknown[]; test: unknown[] } };
type ReportSummary = { score: number; count: number; tags: Record<string, number> };
export type Study = {
  id: string;
  status: string;
  usage: Record<string, number>;
  error: string | null;
  config: { method: string; target?: { node: string; modules?: string[] } };
  result: null | {
    selected_version: string;
    gate: { passed: boolean; gain?: number; reasons: string[] };
    reports: Record<string, Record<string, ReportSummary>>;
    method: { implementation: string; stop_reason?: string };
    usage: Record<string, number>;
  };
};
type Release = { revision: number; version_id: string | null; reason?: string };
type Comparison = {
  candidate_changed?: boolean;
  spec_diff?: string | null;
  resource_changes?: Record<string, { role: string; before: string; after: string }>;
  cases: { input: unknown; baseline: { output: unknown; score: number }; evolved: { output: unknown; score: number } }[];
};

const demoSuite = {
  id: 'my-evaluation',
  metric: { kind: 'exact', output_path: 'answer', normalize_text: true },
  search: [{ id: 'search-1', input: { question: 'search example' }, expected: 'expected answer' }],
  selection: [{ id: 'selection-1', input: { question: 'selection example' }, expected: 'expected answer' }],
  release: [
    { id: 'release-1', input: { question: 'release example one' }, expected: 'expected answer' },
    { id: 'release-2', input: { question: 'release example two' }, expected: 'expected answer' },
  ],
  test: [{ id: 'test-1', input: { question: 'sealed example' }, expected: 'expected answer' }],
};

const STRUCTURED_METHODS = ['opro', 'ahe', 'meta_harness', 'rrsi', 'adas', 'darwinx', 'modular_rsi', 'arbor'];

const STRATEGY_PRESETS = [
  { key: 'opro', zh: '快速精调', en: 'Fast prompt', tag: 'OPRO', structured: true },
  { key: 'mipro', zh: '指令与示范', en: 'Prompt + demos', tag: 'MIPRO', structured: false },
  { key: 'gepa', zh: '反思迭代', en: 'Reflective', tag: 'GEPA', structured: false },
  { key: 'meta_harness', zh: '参数与结构', en: 'Harness', tag: 'Meta-Harness', structured: true },
] as const;

function editableNodes(graph: Graph, prefix = '/graph', label = ''): { path: string; label: string; node: NodeSpec }[] {
  return Object.entries(graph.nodes).flatMap(([id, node]) => [
    ...(['agent', 'model', 'code'].includes(node.type) ? [{ path: `${prefix}/nodes/${id}`, label: label + id, node }] : []),
    ...(node.body ? editableNodes(node.body, `${prefix}/nodes/${id}/body`, label + id + ' / ') : []),
    ...Object.entries(node.branches ?? {}).flatMap(([branch, body]) =>
      editableNodes(body, `${prefix}/nodes/${id}/branches/${branch}`, label + id + ' / ' + branch + ' / ')
    ),
  ]);
}

type DiffRow = { kind: 'ctx' | 'del' | 'add'; line: number; text: string };

function diffLines(beforeText: string, afterText: string): DiffRow[] {
  const a = beforeText.split('\n');
  const b = afterText.split('\n');
  // Bound LCS DP size for very large resources while staying exact for typical prompts/skills.
  if (a.length * b.length > 120_000) {
    return [
      ...a.map((text, i) => ({ kind: 'del' as const, line: i + 1, text })),
      ...b.map((text, i) => ({ kind: 'add' as const, line: i + 1, text })),
    ];
  }
  const m = a.length, n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const rows: DiffRow[] = [];
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      rows.push({ kind: 'ctx', line: j + 1, text: a[i] });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({ kind: 'del', line: i + 1, text: a[i] });
      i++;
    } else {
      rows.push({ kind: 'add', line: j + 1, text: b[j] });
      j++;
    }
  }
  while (i < m) { rows.push({ kind: 'del', line: i + 1, text: a[i] }); i++; }
  while (j < n) { rows.push({ kind: 'add', line: j + 1, text: b[j] }); j++; }
  return rows;
}

function primaryScores(study?: Study) {
  const reports = study?.result?.reports;
  if (!reports) return null;
  for (const split of ['release', 'selection', 'search', 'test']) {
    const group = reports[split];
    if (group && typeof group.baseline?.score === 'number' && typeof group.selected?.score === 'number') {
      return { split, baseline: group.baseline.score, selected: group.selected.score, count: group.selected.count ?? 0 };
    }
  }
  return null;
}

function ScoreTrajectoryChart({ study, studies, lang }: { study: Study; studies: Study[]; lang: Lang }) {
  const points = useMemo(() => {
    const reports = study.result?.reports;
    if (!reports) return [];
    const order = ['search', 'selection', 'release', 'test'] as const;
    const labels: Record<string, string> = {
      search: say(lang, '搜索', 'Search'),
      selection: say(lang, '选择', 'Select'),
      release: say(lang, '验证', 'Release'),
      test: say(lang, '测试', 'Test'),
    };
    const splitPoints = order
      .filter(split => reports[split] && typeof reports[split].selected?.score === 'number')
      .map(split => ({
        label: labels[split],
        baseline: reports[split].baseline?.score ?? 0,
        selected: reports[split].selected?.score ?? 0,
      }));
    if (splitPoints.length >= 2) return splitPoints;
    const completed = studies
      .filter(s => s.status === 'completed' && primaryScores(s))
      .slice(0, 6)
      .reverse();
    if (completed.length >= 2) {
      return completed.map((s, idx) => {
        const sc = primaryScores(s)!;
        return { label: `R${idx + 1}`, baseline: sc.baseline, selected: sc.selected };
      });
    }
    const single = primaryScores(study);
    return single
      ? [
          { label: say(lang, '基线', 'Base'), baseline: single.baseline, selected: single.baseline },
          { label: say(lang, '候选', 'Candidate'), baseline: single.baseline, selected: single.selected },
        ]
      : [];
  }, [study, studies, lang]);

  if (!points.length) return null;

  const w = 520, h = 156, padL = 42, padR = 24, padT = 22, padB = 28;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const xAt = (i: number) => (points.length === 1 ? padL + innerW / 2 : padL + 22 + (i / (points.length - 1)) * (innerW - 44));
  const yAt = (v: number) => padT + (1 - Math.max(0, Math.min(1, v))) * innerH;

  const basePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i)} ${yAt(p.baseline)}`).join(' ');
  const selPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i)} ${yAt(p.selected)}`).join(' ');
  const areaPath = `${selPath} L ${xAt(points.length - 1)} ${padT + innerH} L ${xAt(0)} ${padT + innerH} Z`;

  return (
    <svg className="evo-chart" viewBox={`0 0 ${w} ${h}`} fill="none" role="img" aria-label={say(lang, '得分对比曲线', 'Score trajectory')}>
      <defs>
        <linearGradient id="evosprigMonoArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.1" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[1, 0.5, 0].map(tick => (
        <g key={tick}>
          <line x1={padL} y1={yAt(tick)} x2={w - padR} y2={yAt(tick)} stroke="var(--border)" strokeDasharray="3 4" />
          <text x="6" y={yAt(tick) + 3.5} fill="var(--muted-soft)" fontSize="10" fontFamily="var(--font-code)">{tick.toFixed(1)}</text>
        </g>
      ))}
      <path d={areaPath} fill="url(#evosprigMonoArea)" />
      <path d={basePath} stroke="var(--border-strong)" strokeWidth="1.5" strokeDasharray="4 4" />
      <path d={selPath} stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {points.map((p, i) => {
        const isLast = i === points.length - 1;
        const improved = p.selected > p.baseline;
        return (
          <g key={p.label + i}>
            <circle cx={xAt(i)} cy={yAt(p.baseline)} r="3" fill="var(--panel-bg)" stroke="var(--muted-soft)" strokeWidth="1.5" />
            {isLast && improved && <circle cx={xAt(i)} cy={yAt(p.selected)} r="8" fill="var(--accent)" fillOpacity="0.16" />}
            <circle
              cx={xAt(i)}
              cy={yAt(p.selected)}
              r={isLast ? 4.5 : 3.5}
              fill={isLast && improved ? 'var(--accent)' : 'var(--panel-bg)'}
              stroke={isLast && improved ? 'var(--panel-bg)' : 'var(--ink)'}
              strokeWidth="2"
            />
            <text x={xAt(i)} y={Math.max(12, yAt(p.selected) - 9)} textAnchor="middle" fill={isLast && improved ? 'var(--accent)' : 'var(--ink)'} fontSize="10.5" fontWeight="600" fontFamily="var(--font-code)">
              {p.selected.toFixed(2)}
            </text>
            <text x={xAt(i)} y={h - 8} textAnchor="middle" fill="var(--muted)" fontSize="10.5">
              {p.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function ImprovePanel({ doc, api, lang, onError, dirty, initialTarget }: Props) {
  const [suites, setSuites] = useState<SuiteInfo[]>([]);
  const [suiteId, setSuiteId] = useState('');
  const [suiteText, setSuiteText] = useState(json(demoSuite));
  const [studies, setStudies] = useState<Study[]>([]);
  const [release, setRelease] = useState<Release>({ revision: 0, version_id: null });
  const [adopting, setAdopting] = useState(false);
  const [adoptNotice, setAdoptNotice] = useState('');
  const [methods, setMethods] = useState<Record<string, { name: string; family: string; feedback: string }>>({});
  const [taskInputs, setTaskInputs] = useState('[]');
  const [rubric, setRubric] = useState('');
  const [suiteName, setSuiteName] = useState('my-tasks');
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [method, setMethod] = useState('opro');
  const [mock, setMock] = useState(true);
  const [allowed, setAllowed] = useState<string[]>([...usedResources(doc.spec)]);
  const [busy, setBusy] = useState(false);
  const [activeId, setActiveId] = useState('');
  const [spaceText, setSpaceText] = useState('{\n  "fields": {},\n  "modules": {}\n}');
  const [structured, setStructured] = useState(false);
  const [optionsText, setOptionsText] = useState('{}');
  const [maxEval, setMaxEval] = useState(100);
  const [maxCalls, setMaxCalls] = useState(200);
  const [maxTokens, setMaxTokens] = useState(200000);
  const [rounds, setRounds] = useState(1);
  const [population, setPopulation] = useState(4);
  const [maxCandidates, setMaxCandidates] = useState(24);
  const [instructionPool, setInstructionPool] = useState(3);
  const [demoPool, setDemoPool] = useState(3);
  const [maxDemos, setMaxDemos] = useState(2);
  const [demoThreshold, setDemoThreshold] = useState(0.8);
  const [judgeTokens, setJudgeTokens] = useState(1400);
  const [targetPath, setTargetPath] = useState(initialTarget ?? '');
  const [module, setModule] = useState('prompt');
  const [proposer, setProposer] = useState('');
  const [targetScore, setTargetScore] = useState('');
  const [patience, setPatience] = useState('');
  const [maxSeconds, setMaxSeconds] = useState(600);
  const [minGain, setMinGain] = useState(0);
  const [minSamples, setMinSamples] = useState(2);
  const [field, setField] = useState('max_tool_rounds');
  const [lower, setLower] = useState(2);
  const [upper, setUpper] = useState(12);

  const nodes = editableNodes(doc.spec.graph);
  const targetNode = nodes.find(n => n.path === targetPath)?.node;
  const guided = !!targetNode && ['harness', 'memory', 'model'].includes(module);
  const available = targetNode
    ? (module === 'prompt' && typeof targetNode.instructions === 'object'
        ? [targetNode.instructions.resource]
        : module === 'skill' ? targetNode.skills ?? []
        : module === 'code' ? [targetNode.code, targetNode.output_validator].filter((x): x is string => !!x)
        : [])
    : [...usedResources(doc.spec)];
  const scopedAllowed = allowed.filter(name => available.includes(name));
  const searchSpace = guided
    ? {
        fields: {
          [targetPath + (module === 'model' ? '/model' : module === 'memory' ? '/harness/memory/' : '/harness/') + (module === 'model' ? '' : field)]:
            module === 'model'
              ? { kind: 'choice', choices: Object.keys(doc.spec.models) }
              : { kind: 'integer', minimum: lower, maximum: upper },
        },
        modules: {},
      }
    : undefined;

  function chooseTarget(path: string, part = module) {
    const kind = nodes.find(n => n.path === path)?.node.type;
    if (kind === 'code') part = 'code';
    else if (kind === 'model' && ['harness', 'memory'].includes(part)) part = 'prompt';
    if (['harness', 'memory', 'model'].includes(part) && !STRUCTURED_METHODS.includes(method)) setMethod('opro');
    setTargetPath(path);
    setModule(part);
    setStructured(false);
    setAllowed([...usedResources(doc.spec)]);
    if (part === 'memory') { setField('limit'); setLower(1); setUpper(10); }
    else { setField('max_tool_rounds'); setLower(2); setUpper(12); }
  }

  useEffect(() => {
    if (initialTarget && nodes.some(n => n.path === initialTarget)) chooseTarget(initialTarget);
  }, [initialTarget]);

  const scopeReady = !guided || module === 'model' || (!!targetNode?.harness && (module !== 'memory' || !!targetNode.harness.memory));
  const base = `/projects/${doc.id}`;

  useEffect(() => {
    api('/evolution/methods').then(r => r.json()).then(setMethods).catch(onError);
  }, [api]);

  useEffect(() => { setComparison(null); setAdoptNotice(''); }, [activeId, doc.id]);

  async function refresh() {
    const [a, b, c] = await Promise.all([api(base + '/suites'), api(base + '/studies'), api(base + '/release')]);
    const items: SuiteInfo[] = await a.json();
    setSuites(items);
    setSuiteId(current => current || items[0]?.suite_id || '');
    setStudies(await b.json());
    setRelease(await c.json());
  }

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        if (!active) return;
        await refresh();
        if (active) timer = setTimeout(tick, 1500);
      } catch (e) {
        if (active) onError(e);
      }
    };
    void tick();
    return () => { active = false; clearTimeout(timer); };
  }, [doc.id, api]);

  const selected = studies.find(item => item.id === activeId) ?? studies[0];
  const suite = suites.find(item => item.suite_id === suiteId);
  const suiteTotal = suite
    ? suite.suite.search.length + suite.suite.selection.length + suite.suite.release.length + suite.suite.test.length
    : 0;
  const kpi = primaryScores(selected);

  async function start() {
    setBusy(true);
    try {
      const result = await (await api(base + '/studies', post({
        suite_id: suiteId,
        revision: doc.revision,
        mock,
        proposer_binding: proposer || null,
        config: {
          method,
          allowed_resources: targetPath ? scopedAllowed : allowed,
          ...(targetPath ? { target: { node: targetPath, modules: [module] } } : {}),
          goal: { score: targetScore === '' ? null : Number(targetScore), patience: patience === '' ? null : Number(patience) },
          gate: { min_gain: minGain, min_samples: minSamples },
          options: JSON.parse(optionsText),
          ...(structured ? { search_space: JSON.parse(spaceText) } : guided ? { search_space: searchSpace } : {}),
          rounds,
          population_size: population,
          instruction_candidates: instructionPool,
          demo_candidates: demoPool,
          max_demos: maxDemos,
          demo_threshold: demoThreshold,
          max_metric_calls: 30,
          budget: {
            max_evaluations: maxEval,
            max_model_calls: maxCalls,
            max_total_tokens: maxTokens,
            max_seconds: maxSeconds,
            max_candidates: maxCandidates,
            proposal_output_tokens: 4096,
          },
        },
      }))).json();
      setActiveId(result.id);
      await refresh();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  }

  async function adoptSelected(study: Study) {
    if (!study.result?.gate.passed) return;
    setAdopting(true);
    setAdoptNotice('');
    try {
      let currentRev = release.revision;
      if (!release.version_id && currentRev === 0) {
        const init = await (await api(base + '/release/initial', post({ revision: doc.revision, release_revision: 0 }))).json();
        currentRev = init.revision ?? 1;
      }
      await api(base + '/release', post({ study_id: study.id, release_revision: currentRev }));
      await refresh();
      setAdoptNotice(say(lang, '已采纳并设为当前发布版本', 'Adopted as active release'));
    } catch (e) {
      onError(e);
    } finally {
      setAdopting(false);
    }
  }

  const canStart = !(
    busy || dirty || !suiteId || !scopeReady ||
    (!targetPath && !allowed.length && !structured) ||
    (!!targetPath && !guided && !(module === 'prompt' && typeof targetNode?.instructions === 'string') && !scopedAllowed.length)
  );

  return (
    <section className="panel evolution-panel">
      <div className="evolution-bar">
        <div className="evolution-bar-title">
          <h2>{say(lang, '自进化优化', 'Optimization')}</h2>
          <span className="meta-chip">{targetPath ? nodes.find(n => n.path === targetPath)?.label : say(lang, '整个应用', 'Application')}</span>
          {targetPath && <span className="meta-chip">{module}</span>}
        </div>
        <div className="evolution-bar-actions">
          <select className="compact-select" aria-label="Improvement model mode" value={mock ? 'mock' : 'live'} onChange={e => setMock(e.target.value === 'mock')}>
            <option value="mock">{say(lang, 'Mock 模型', 'Mock model')}</option>
            <option value="live">{say(lang, '真实模型', 'Live model')}</option>
          </select>
          <button className="primary" disabled={!canStart} onClick={start}>
            <Icon name="spark" size={14} />
            {say(lang, '开始自进化', 'Start improvement')}
          </button>
        </div>
      </div>

      {dirty && <p className="inline-warn">{say(lang, '先保存当前修改后再运行优化。', 'Save your edits before starting optimization.')}</p>}

      <div className="evolution-grid">
        <article className="card evolution-card">
          <h3><span className="step-number">01</span>{say(lang, '优化目标', 'Target')}</h3>
          <div className="evolution-fields">
            <label>
              {say(lang, '智能体节点', 'Agent node')}
              <select aria-label="Evolution target node" value={targetPath} onChange={e => chooseTarget(e.target.value)}>
                <option value="">{say(lang, '应用资源', 'Application resources')}</option>
                {nodes.map(item => <option key={item.path} value={item.path}>{item.label}</option>)}
              </select>
            </label>
            {targetPath && (
              <label>
                {say(lang, '优化模块', 'Module')}
                <select aria-label="Evolution target module" value={module} onChange={e => chooseTarget(targetPath, e.target.value)}>
                  {(targetNode?.type === 'code' ? ['code'] : targetNode?.type === 'model' ? ['prompt', 'skill', 'model', 'code'] : ['prompt', 'skill', 'harness', 'memory', 'model', 'code']).map(value => (
                    <option key={value} value={value}>
                      {({ prompt: 'Prompt', skill: 'Skills', harness: 'Harness', memory: say(lang, '记忆策略', 'Memory policy'), model: say(lang, '模型路由', 'Model routing'), code: say(lang, '代码 / 校验', 'Code / validator') })[value]}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {guided && !structured && scopeReady && module !== 'model' && (
            <div className="evolution-fields">
              <label>
                {say(lang, '搜索参数', 'Parameter')}
                <select aria-label="Evolution parameter" value={field} onChange={e => {
                  setField(e.target.value);
                  setLower(e.target.value.includes('chars') ? 1000 : e.target.value.includes('tokens') ? 512 : 1);
                  setUpper(e.target.value.includes('chars') ? 8000 : e.target.value.includes('tokens') ? 4096 : e.target.value === 'max_output_retries' ? 3 : 12);
                }}>
                  {(module === 'memory' ? ['limit', 'max_chars'] : ['max_tool_rounds', 'max_output_tokens', 'max_tool_result_chars', 'tool_limit', 'max_output_retries']).map(value => <option key={value}>{value}</option>)}
                </select>
              </label>
              <label>{say(lang, '最小值', 'Minimum')}<input aria-label="Evolution parameter minimum" type="number" value={lower} onChange={e => setLower(Number(e.target.value))} /></label>
              <label>{say(lang, '最大值', 'Maximum')}<input aria-label="Evolution parameter maximum" type="number" value={upper} onChange={e => setUpper(Number(e.target.value))} /></label>
            </div>
          )}

          {!scopeReady && <p className="inline-warn">{say(lang, '请先在节点“运行”设置中启用 Harness 与记忆策略。', 'Enable this node’s harness and memory policy in Runtime settings first.')}</p>}

          {!guided && (
            <div className="resource-choices">
              {Object.keys(doc.spec.resources).filter(name => !targetPath || available.includes(name)).map(name => (
                <label className="check" key={name}>
                  <input
                    type="checkbox"
                    disabled={!available.includes(name)}
                    checked={allowed.includes(name)}
                    onChange={e => setAllowed(e.target.checked ? [...allowed, name] : allowed.filter(x => x !== name))}
                  />
                  <span>{name}<small>{doc.spec.resources[name].role}</small></span>
                </label>
              ))}
            </div>
          )}
        </article>

        <article className="card evolution-card">
          <h3><span className="step-number">02</span>{say(lang, '评测任务集', 'Evaluation suite')}</h3>
          <div className="suite-row">
            <select aria-label="Evaluation suite" value={suiteId} onChange={e => setSuiteId(e.target.value)}>
              <option value="">{say(lang, '选择任务集', 'Choose a suite')}</option>
              {suites.map(item => {
                const count = item.suite.search.length + item.suite.selection.length + item.suite.release.length + item.suite.test.length;
                return <option key={item.suite_id} value={item.suite_id}>{item.suite.id} ({count})</option>;
              })}
            </select>
            {suite && <span className="meta-chip">{suiteTotal} {say(lang, '样本', 'tasks')}</span>}
          </div>

          <details open={!suites.length}>
            <summary>{say(lang, '从任务输入创建 · LLM 评委', 'Create from task inputs · LLM judge')}</summary>
            <div className="evolution-fields">
              <label>{say(lang, '名称', 'Name')}<input aria-label="Task suite name" value={suiteName} onChange={e => setSuiteName(e.target.value)} /></label>
              <label>{say(lang, '评委输出上限', 'Judge output token limit')}<input aria-label="Judge output token limit" type="number" min={128} max={8192} value={judgeTokens} onChange={e => setJudgeTokens(Number(e.target.value))} /></label>
            </div>
            <label>{say(lang, '任务输入 JSON（至少 4 条）', 'Task inputs JSON')}<textarea aria-label="Task inputs JSON" value={taskInputs} onChange={e => setTaskInputs(e.target.value)} /></label>
            <label>{say(lang, '评分标准（可选）', 'Rubric (optional)')}<textarea aria-label="Judge rubric" value={rubric} onChange={e => setRubric(e.target.value)} placeholder={say(lang, '任务完成度、约束遵守与可用性', 'Task completion, constraints and usability')} /></label>
            <button onClick={async () => {
              try {
                const response = await (await api(base + '/suites/from-inputs', post({ inputs: JSON.parse(taskInputs), name: suiteName, rubric, judge_max_output_tokens: judgeTokens }))).json();
                setSuiteId(response.suite_id);
                await refresh();
              } catch (e) { onError(e); }
            }}>{say(lang, '创建任务集', 'Create task suite')}</button>
          </details>

          <details>
            <summary>{say(lang, '导入 EvalSuite JSON', 'Import EvalSuite JSON')}</summary>
            <textarea className="suite-editor" aria-label="Evaluation suite JSON" value={suiteText} onChange={e => setSuiteText(e.target.value)} />
            <button onClick={async () => {
              try {
                const response = await (await api(base + '/suites', post(JSON.parse(suiteText)))).json();
                setSuiteId(response.suite_id);
                await refresh();
              } catch (e) { onError(e); }
            }}>{say(lang, '保存任务集', 'Save suite')}</button>
          </details>
        </article>
      </div>

      <article className="card evolution-card">
        <h3><span className="step-number">03</span>{say(lang, '策略与预算', 'Strategy & budget')}</h3>
        <div className="strategy-presets" role="group" aria-label={say(lang, '推荐策略', 'Recommended strategies')}>
          {STRATEGY_PRESETS.map(preset => {
            const disabled = (guided || structured) && !preset.structured;
            return (
              <button
                key={preset.key}
                type="button"
                disabled={disabled}
                className={`strategy-preset${method === preset.key ? ' is-active' : ''}`}
                onClick={() => setMethod(preset.key)}
              >
                <strong>{say(lang, preset.zh, preset.en)}</strong>
                <span>{preset.tag}</span>
              </button>
            );
          })}
        </div>

        <div className="evolution-fields">
          <label>
            {say(lang, '全部算法（23 种）', 'All strategies')}
            <select aria-label="Evolution method" value={method} onChange={e => setMethod(e.target.value)}>
              {Object.entries(methods).map(([key, info]) => (
                <option disabled={(guided || structured) && !STRUCTURED_METHODS.includes(key)} value={key} key={key}>
                  {info.name} · {info.family}
                </option>
              ))}
            </select>
          </label>
          <label>
            {say(lang, '提出改动的模型', 'Evolution model')}
            <select aria-label="Evolution proposer" value={proposer} onChange={e => setProposer(e.target.value)}>
              <option value="">{say(lang, '使用应用默认模型', 'Application default')}</option>
              {Object.entries(doc.spec.models).map(([name, m]) => <option key={name} value={name}>{name} · {m.binding}</option>)}
            </select>
          </label>
          <label>{say(lang, '最多轮次', 'Maximum rounds')}<input aria-label="Search rounds" type="number" min={1} max={100} value={rounds} onChange={e => setRounds(Number(e.target.value))} /></label>
          <label>{say(lang, '目标分数（0–1）', 'Target score (0–1)')}<input aria-label="Evolution target score" type="number" min={0} max={1} step={0.01} placeholder={say(lang, '可选', 'Optional')} value={targetScore} onChange={e => setTargetScore(e.target.value)} /></label>
          <label>{say(lang, '无提升早停', 'Stop after unimproved')}<input aria-label="Evolution patience" type="number" min={1} max={100} placeholder={say(lang, '可选', 'Optional')} value={patience} onChange={e => setPatience(e.target.value)} /></label>
        </div>

        {method === 'mipro' && (
          <div className="evolution-fields">
            {[
              [say(lang, '每资源指令候选', 'Instructions per resource'), instructionPool, setInstructionPool, 2, 16, 1],
              [say(lang, '示范组合数', 'Demonstration sets'), demoPool, setDemoPool, 1, 16, 1],
              [say(lang, '每资源最多示范', 'Examples per resource'), maxDemos, setMaxDemos, 0, 8, 1],
              [say(lang, '示范最低分', 'Demonstration score threshold'), demoThreshold, setDemoThreshold, 0, 1, 0.05],
            ].map(([label, value, set, min, max, step]) => (
              <label key={String(label)}>
                {String(label)}
                <input aria-label={String(label)} type="number" min={Number(min)} max={Number(max)} step={Number(step)} value={Number(value)} onChange={e => (set as (n: number) => void)(Number(e.target.value))} />
              </label>
            ))}
          </div>
        )}

        {(method.startsWith('evoprompt') || method === 'promptbreeder') && (
          <label>{say(lang, '种群大小', 'Population size')}<input aria-label="Population size" type="number" min={4} max={32} value={population} onChange={e => setPopulation(Number(e.target.value))} /></label>
        )}

        <div className="advanced-toggles">
          <details className="advanced-settings">
            <summary>{say(lang, '搜索空间与算法参数', 'Search space and method settings')}</summary>
            <label className="check">
              <input
                aria-label="Structured search"
                type="checkbox"
                checked={structured}
                onChange={e => {
                  setStructured(e.target.checked);
                  if (e.target.checked) {
                    if (guided) setSpaceText(json(searchSpace));
                    if (!STRUCTURED_METHODS.includes(method)) setMethod('opro');
                  }
                }}
              />
              {say(lang, '优化节点配置、模型路由或流程', 'Search node settings, model routing or topology')}
            </label>
            {structured && (
              <>
                <textarea aria-label="Search space JSON" value={spaceText} onChange={e => setSpaceText(e.target.value)} />
                <button onClick={() => {
                  const first = Object.entries(doc.spec.graph.nodes).find(([, n]) => n.type === 'agent' || n.type === 'model');
                  if (first) setSpaceText(json({ fields: { [`/graph/nodes/${first[0]}/model`]: { kind: 'choice', choices: Object.keys(doc.spec.models) } }, modules: {} }));
                }}>{say(lang, '填充模型路由示例', 'Add model routing example')}</button>
              </>
            )}
            <label>{say(lang, '算法参数 JSON', 'Method options JSON')}<textarea aria-label="Method options JSON" value={optionsText} onChange={e => setOptionsText(e.target.value)} /></label>
          </details>

          <details>
            <summary>{say(lang, '预算与采纳条件', 'Budget and adoption criteria')}</summary>
            <div className="budget-grid">
              {[
                [say(lang, '样本评测上限', 'Evaluation cap'), maxEval, setMaxEval],
                [say(lang, '模型调用上限', 'Model call cap'), maxCalls, setMaxCalls],
                [say(lang, '总 token 上限', 'Token cap'), maxTokens, setMaxTokens],
                [say(lang, '候选上限', 'Candidate cap'), maxCandidates, setMaxCandidates],
                [say(lang, '最长时间（秒）', 'Time limit (seconds)'), maxSeconds, setMaxSeconds],
              ].map(([label, value, set]) => (
                <label key={String(label)}>
                  {String(label)}
                  <input type="number" aria-label={String(label)} min="1" value={Number(value)} onChange={e => (set as (n: number) => void)(Number(e.target.value))} />
                </label>
              ))}
            </div>
            <div className="evolution-fields">
              <label>{say(lang, '验证最低增益', 'Minimum validation gain')}<input aria-label="Minimum validation gain" type="number" min={0} max={1} step={0.01} value={minGain} onChange={e => setMinGain(Number(e.target.value))} /></label>
              <label>{say(lang, '验证样本下限', 'Minimum validation samples')}<input aria-label="Minimum validation samples" type="number" min={1} value={minSamples} onChange={e => setMinSamples(Number(e.target.value))} /></label>
            </div>
          </details>
        </div>
      </article>

      {!!studies.length ? (
        <div className="history-layout">
          <div className="history-list">
            {studies.map(study => {
              const sc = primaryScores(study);
              return (
                <button className={selected?.id === study.id ? 'selected-record' : ''} key={study.id} onClick={() => setActiveId(study.id)}>
                  <strong>{study.config.method.toUpperCase()} · {study.status}</strong>
                  <small>{sc ? `${sc.baseline.toFixed(2)} → ${sc.selected.toFixed(2)}` : short(study.id)}</small>
                </button>
              );
            })}
          </div>

          <article className="card evolution-result-card">
            {selected && (
              <>
                <div className="result-head">
                  <div>
                    <h3>{selected.config.method.toUpperCase()} <span className={`status-badge status-${selected.status}`}>{selected.status}</span></h3>
                    <div className="metrics">
                      <span>{selected.usage.model_calls ?? 0} calls</span>
                      <span>{(selected.usage.input_tokens ?? 0).toLocaleString()} / {(selected.usage.output_tokens ?? 0).toLocaleString()} tokens</span>
                      <span>{selected.usage.evaluations ?? 0} evals</span>
                    </div>
                  </div>
                  {kpi && (
                    <div className="score-kpi">
                      <span className="score-old">{kpi.baseline.toFixed(2)}</span>
                      <span className="score-arrow">→</span>
                      <span className="score-new">{kpi.selected.toFixed(2)}</span>
                      <span className={`score-delta${kpi.selected > kpi.baseline ? ' is-gain' : ''}`}>
                        {kpi.selected >= kpi.baseline ? '+' : ''}{(kpi.selected - kpi.baseline).toFixed(2)}
                      </span>
                    </div>
                  )}
                </div>

                {['queued', 'running'].includes(selected.status) && (
                  <button onClick={() => api(base + '/studies/' + selected.id + '/cancel', post()).then(refresh).catch(onError)}>
                    {say(lang, '取消改进', 'Cancel improvement')}
                  </button>
                )}

                {selected.error && <p role="alert" className="debug-error">{selected.error}</p>}

                {selected.result && (
                  <>
                    <ScoreTrajectoryChart study={selected} studies={studies} lang={lang} />

                    <div className="result-actions-bar">
                      <div className="gate-status">
                        <span className={`gate-dot${selected.result.gate.passed ? ' is-pass' : ''}`} />
                        <span>{selected.result.gate.passed ? say(lang, '验证通过', 'Passed validation') : say(lang, '未达到发布门槛', 'Validation not passed')}</span>
                        {selected.result.method.stop_reason && (
                          <span className="meta-chip">
                            {selected.result.method.stop_reason === 'target_score'
                              ? say(lang, '已达到目标分数', 'Target score reached')
                              : say(lang, '无提升早停', 'Stopped after unimproved candidates')}
                          </span>
                        )}
                      </div>
                      <div className="btn-row">
                        <button onClick={() => api(base + '/studies/' + selected.id + '/comparison').then(r => r.json()).then(setComparison).catch(onError)}>
                          {say(lang, '查看提示词、技能与结果对比', 'Compare prompts, skills and outputs')}
                        </button>
                        <button
                          className="primary"
                          disabled={adopting || !selected.result.gate.passed || selected.result.selected_version === release.version_id}
                          onClick={() => void adoptSelected(selected)}
                        >
                          {selected.result.selected_version === release.version_id
                            ? say(lang, '已启用此版本', 'Active release')
                            : adopting ? say(lang, '采纳中…', 'Adopting…') : say(lang, '一键采纳此版本', 'Adopt version')}
                        </button>
                      </div>
                    </div>

                    {adoptNotice && <p role="status" className="adopt-notice">{adoptNotice}</p>}
                    {!!selected.result.gate.reasons.length && (
                      <div className="gate-reasons">{selected.result.gate.reasons.map(r => <span key={r}>{r}</span>)}</div>
                    )}

                    <table>
                      <thead>
                        <tr>
                          <th>{say(lang, '数据划分', 'Split')}</th>
                          <th>{say(lang, '基线', 'Baseline')}</th>
                          <th>{say(lang, '候选', 'Selected')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(selected.result.reports).map(([split, group]) => (
                          <tr key={split}>
                            <td className="mono">{split}</td>
                            <td className="mono">{group.baseline?.score?.toFixed(2) ?? '—'} ({group.baseline?.count ?? 0})</td>
                            <td className="mono">{group.selected?.score?.toFixed(2) ?? '—'} ({group.selected?.count ?? 0})</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {comparison?.resource_changes && Object.entries(comparison.resource_changes).map(([name, change]) => {
                      const rows = diffLines(change.before, change.after);
                      const added = rows.filter(r => r.kind === 'add').length;
                      const removed = rows.filter(r => r.kind === 'del').length;
                      return (
                        <section className="resource-comparison" key={name}>
                          <div className="diff-head">
                            <h4><Icon name="file" size={14} />{name} <span className="pill">{change.role}</span></h4>
                            <span className="mono diff-stats">+{added} / -{removed}</span>
                          </div>
                          <div className="diff-viewer">
                            {rows.map((row, idx) => (
                              <div key={idx} className={`diff-row is-${row.kind}`}>
                                <span className="diff-ln">{row.line}</span>
                                <span className="diff-sign">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}</span>
                                <span className="diff-text">{row.text || ' '}</span>
                              </div>
                            ))}
                          </div>
                        </section>
                      );
                    })}

                    {comparison?.candidate_changed === false && (
                      <p className="hint">{say(lang, '本次搜索保留了基线版本。', 'The search retained the baseline version.')}</p>
                    )}

                    {comparison?.spec_diff && (
                      <details open>
                        <summary>{say(lang, '流程与配置变化', 'Workflow and configuration changes')}</summary>
                        <pre className="json-block diff">{comparison.spec_diff}</pre>
                      </details>
                    )}

                    {comparison?.cases.map((item, i) => (
                      <article className="comparison-case" key={i}>
                        <pre className="json-block case-input">{json(item.input)}</pre>
                        <div className="panel-grid">
                          {(['baseline', 'evolved'] as const).map(key => (
                            <div key={key} className={`case-col${key === 'evolved' && item.evolved.score > item.baseline.score ? ' is-win' : ''}`}>
                              <div className="case-col-head">
                                <strong>{key === 'baseline' ? say(lang, '基线', 'Baseline') : say(lang, '候选', 'Evolved')}</strong>
                                <span className="mono">{item[key].score.toFixed(2)}</span>
                              </div>
                              <pre className="json-block">{typeof item[key].output === 'string' ? item[key].output : json(item[key].output)}</pre>
                            </div>
                          ))}
                        </div>
                      </article>
                    ))}
                  </>
                )}

                <details>
                  <summary>{say(lang, '完整作业记录', 'Complete study record')}</summary>
                  <pre className="json-block">{json(selected)}</pre>
                </details>
              </>
            )}
          </article>
        </div>
      ) : (
        <div className="evolution-empty">
          <Icon name="chart" size={18} />
          <span>{say(lang, '选择任务集并启动优化后，得分曲线与提示词 Diff 将显示在这里。', 'Select a suite and start optimization to inspect score trajectories and prompt diffs here.')}</span>
        </div>
      )}
    </section>
  );
}
