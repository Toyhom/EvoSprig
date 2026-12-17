import { useEffect } from 'react';
import { Handle, NodeToolbar, Position, getViewportForBounds, useReactFlow, useStore, type Node, type NodeProps } from '@xyflow/react';
import {
  Image as ImageIcon, LayoutGrid, Folder, Search, Plus, Upload, Download, Code2, FileText,
  History, Database, TrendingUp, Layers, SlidersHorizontal, ChevronRight, Play, GitBranch,
  Wrench, Cpu, UserCheck, Menu, X, RotateCw, Bot, ScanLine, Globe, Terminal, Mail, Film,
  ShieldCheck, GitMerge, Maximize2, Minimize2, Network, Briefcase, GraduationCap, PenLine,
  Calendar, BookOpen, Headphones, Compass, Receipt, Clock, Sparkles, Sun, Moon, PanelLeft,
  CheckCircle2, ChevronDown,
} from 'lucide-react';
import { childGraphs, nodeSize, type Group } from './canvas';
import type { Lang, NodeEvolutionBadge, NodeKind, NodeRunBadge, NodeSpec } from './types';

export type IconName =
  | 'image' | 'grid' | 'folder' | 'search' | 'plus' | 'upload' | 'download' | 'code' | 'file'
  | 'history' | 'database' | 'chart' | 'layers' | 'settings' | 'arrow' | 'play' | 'branch'
  | 'tool' | 'model' | 'human' | 'menu' | 'close' | 'refresh' | 'robot' | 'scan' | 'globe'
  | 'terminal' | 'mail' | 'film' | 'check' | 'merge' | 'expand' | 'collapse' | 'network'
  | 'briefcase' | 'graduate' | 'pen' | 'calendar' | 'book' | 'headset' | 'compass' | 'receipt'
  | 'clock' | 'spark' | 'sun' | 'moon' | 'panelLeft' | 'checkCircle' | 'chevronDown';

const ICONS: Record<IconName, typeof LayoutGrid> = {
  image: ImageIcon,
  grid: LayoutGrid,
  folder: Folder,
  search: Search,
  plus: Plus,
  upload: Upload,
  download: Download,
  code: Code2,
  file: FileText,
  history: History,
  database: Database,
  chart: TrendingUp,
  layers: Layers,
  settings: SlidersHorizontal,
  arrow: ChevronRight,
  play: Play,
  branch: GitBranch,
  tool: Wrench,
  model: Cpu,
  human: UserCheck,
  menu: Menu,
  close: X,
  refresh: RotateCw,
  robot: Bot,
  scan: ScanLine,
  globe: Globe,
  terminal: Terminal,
  mail: Mail,
  film: Film,
  check: ShieldCheck,
  merge: GitMerge,
  expand: Maximize2,
  collapse: Minimize2,
  network: Network,
  briefcase: Briefcase,
  graduate: GraduationCap,
  pen: PenLine,
  calendar: Calendar,
  book: BookOpen,
  headset: Headphones,
  compass: Compass,
  receipt: Receipt,
  clock: Clock,
  spark: Sparkles,
  sun: Sun,
  moon: Moon,
  panelLeft: PanelLeft,
  checkCircle: CheckCircle2,
  chevronDown: ChevronDown,
};

export function Icon({ name, size = 15 }: { name: IconName; size?: number }) {
  const Component = ICONS[name] ?? SlidersHorizontal;
  return <Component size={size} strokeWidth={1.75} aria-hidden="true" className="icon" />;
}

export function BrandLogo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none" aria-hidden="true" className="brand-logo-svg">
      <path
        d="M36.71 46.73 C33.03 49.82 29.37 52.92 26.22 56.58 C24.50 58.58 22.86 60.69 21.51 62.95 C17.58 69.49 16.69 77.12 26.38 77.96 C36.21 78.82 54.32 71.29 57.26 60.88 C57.98 58.32 57.05 56.54 56.61 54.12 C57.20 54.61 58.06 54.63 58.74 54.98 C60.62 55.96 62.31 57.54 63.20 59.48 C65.92 65.43 62.34 72.25 58.49 76.76 C50.07 86.67 33.31 93.91 20.39 91.20 C3.85 87.73 1.24 70.71 10.59 58.43 C15.58 51.87 23.39 47.29 31.67 46.67 C33.34 46.54 35.03 46.86 36.71 46.73 Z"
        fill="var(--ink)"
      />
      <path
        d="M95.14 8.48 C93.20 13.21 91.23 17.71 87.71 21.53 C80.98 28.83 70.58 30.78 61.97 35.02 C52.61 39.63 44.11 45.40 36.28 52.13 C39.99 42.56 45.01 29.64 52.04 22.11 C62.33 11.07 80.97 9.03 95.14 8.48 Z"
        fill="var(--brand-leaf-primary)"
      />
      <path
        d="M86.90 32.94 C85.18 36.83 83.51 40.49 80.32 43.42 C74.26 48.99 62.39 49.53 54.54 51.77 C46.17 54.16 38.51 57.74 31.16 62.37 C42.06 51.75 56.91 40.59 71.50 35.88 C76.55 34.25 81.64 33.49 86.90 32.94 Z"
        fill="var(--brand-leaf-secondary)"
      />
    </svg>
  );
}

const labels: Record<NodeKind, [string, string]> = {
  code: ['代码', 'Code'], model: ['模型', 'Model'], agent: ['智能体', 'Agent'], tool: ['工具', 'Tool'],
  condition: ['条件', 'Condition'], transform: ['转换', 'Transform'], join: ['汇合', 'Join'],
  loop: ['循环', 'Loop'], parallel: ['并行', 'Parallel'], map: ['批量任务', 'Map'], human: ['人工确认', 'Approval'],
};

const icons: Record<NodeKind, IconName> = {
  code: 'terminal', model: 'model', agent: 'robot', tool: 'tool', condition: 'branch', transform: 'code',
  join: 'merge', loop: 'refresh', parallel: 'network', map: 'layers', human: 'human',
};

export type WorkflowData = {
  label: string;
  config: NodeSpec;
  lang?: Lang;
  direction?: 'RIGHT' | 'DOWN';
  busy?: boolean;
  promptPreview?: string;
  toolPlugins?: Record<string, { plugin: string }>;
  runState?: NodeRunBadge;
  evolutionBadge?: NodeEvolutionBadge;
  onOpen?: (path: string[]) => void;
  onQuickInspect?: (id: string) => void;
  onQuickDebug?: (id: string) => void;
  onQuickImprove?: (id: string) => void;
  onOpenEvolution?: (studyId: string) => void;
};

export type WorkflowFlowNode = Node<WorkflowData>;

const readable = (name: string) =>
  name
    .replaceAll('_', ' ')
    .replaceAll('-', ' ')
    .replace(/^./, c => c.toUpperCase())
    .replace(/\b(api|sop|ocr|sql|llm|http|mcp|json)\b/gi, word => word.toUpperCase());

function capabilityIcon(name: string): IconName {
  return /ocr|scan/.test(name) ? 'scan'
    : /receipt|invoice|expense/.test(name) ? 'receipt'
    : /python|code|build|execute/.test(name) ? 'terminal'
    : /sql|database|memory|recall/.test(name) ? 'database'
    : /search|browse|fetch|research/.test(name) ? 'globe'
    : /video|image|render|shot/.test(name) ? 'film'
    : /mail|message/.test(name) ? 'mail'
    : /resume|interview|career|fit_review/.test(name) ? 'briefcase'
    : /quiz|learn|lesson|teach/.test(name) ? 'graduate'
    : /chapter|outline|book/.test(name) ? 'book'
    : /review|check|verify/.test(name) ? 'check'
    : /write|draft|editor|content/.test(name) ? 'pen'
    : /travel|trip|plan|day/.test(name) ? 'compass'
    : /meeting|calendar/.test(name) ? 'calendar'
    : /support|customer/.test(name) ? 'headset'
    : 'tool';
}

export function WorkflowNode({ id, data, selected }: NodeProps<WorkflowFlowNode>) {
  const { config, lang = 'en' } = data;
  const say = (zh: string, en: string) => (lang === 'zh' ? zh : en);
  const type = labels[config.type]?.[lang === 'zh' ? 0 : 1] ?? String(config.type ?? 'Node');
  const isAgent = config.type === 'agent';
  const isModel = config.type === 'model';
  const isText = isAgent || isModel;
  const canImprove = isText || config.type === 'code';
  const children = childGraphs(config);
  const vertical = data.direction === 'DOWN';
  const prompt = data.promptPreview || (typeof config.instructions === 'string' ? config.instructions : '');
  const inputNames = Object.keys(config.inputs ?? {});
  const summary = isText
    ? (prompt || say('未配置提示词', 'No prompt configured'))
    : config.type === 'human' ? say('等待人工确认', 'Awaiting approval')
    : config.type === 'map' ? say('逐项执行子流程', 'Map over items')
    : config.type === 'parallel' ? say('并行执行分支', 'Parallel branches')
    : config.type === 'loop' ? say('条件循环执行', 'Bounded loop')
    : config.type === 'condition' ? say('按条件路由', 'Conditional branch')
    : config.type === 'tool' ? (config.tool ?? say('未选择工具', 'Select a tool'))
    : inputNames.join(' · ') || say('数据转换', 'Data mapping');

  const tools = (config.tools ?? []).map(name => ({ name, plugin: data.toolPlugins?.[name]?.plugin ?? name }));
  const skillNames = config.skills ?? [];
  const roleIcon = capabilityIcon(id.toLowerCase());
  const icon = config.type === 'tool'
    ? capabilityIcon(config.tool ?? id)
    : isText ? (roleIcon === 'tool' ? icons[config.type] : roleIcon)
    : icons[config.type] ?? 'settings';

  const runState = data.runState;
  const evolutionBadge = data.evolutionBadge;
  const runDur = runState?.durationSeconds !== undefined
    ? (runState.durationSeconds < 0.05 ? '<0.1s' : `${runState.durationSeconds.toFixed(1)}s`)
    : '';

  return (
    <div style={nodeSize(config)} className={`workflow-node kind-${config.type}${vertical ? ' vertical-node' : ''}${selected ? ' is-selected' : ''}${runState ? ` is-run-${runState.status}` : ''}`}>
      <NodeToolbar isVisible={Boolean(selected && (data.onQuickInspect || data.onQuickDebug || (canImprove && data.onQuickImprove)))} position={Position.Top} align="end" offset={6} className="node-context-bar">
        {data.onQuickInspect && (
          <>
            <button
              type="button"
              className="nodrag nopan node-ctx-btn"
              disabled={data.busy}
              onClick={event => { event.stopPropagation(); data.onQuickInspect?.(id); }}
            >
              <Icon name="scan" size={11} />
              {say('检视 I/O', 'Inspect')}
            </button>
            <span className="node-ctx-sep" />
          </>
        )}
        {data.onQuickDebug && (
          <button
            type="button"
            className="nodrag nopan node-ctx-btn"
            disabled={data.busy}
            onClick={event => { event.stopPropagation(); data.onQuickDebug?.(id); }}
          >
            <Icon name="play" size={11} />
            {say('单点调试', 'Debug')}
          </button>
        )}
        {canImprove && data.onQuickImprove && (
          <>
            <span className="node-ctx-sep" />
            <button
              type="button"
              className="nodrag nopan node-ctx-btn"
              disabled={data.busy}
              onClick={event => { event.stopPropagation(); data.onQuickImprove?.(id); }}
            >
              <Icon name="spark" size={11} />
              {say('优化节点', 'Optimize')}
            </button>
          </>
        )}
      </NodeToolbar>

      <Handle type="target" position={vertical ? Position.Top : Position.Left} />

      <div className="workflow-node-heading">
        <span className="node-symbol"><Icon name={icon} size={15} /></span>
        <div className="node-heading-text">
          <div className="node-title-row">
            <strong title={id}>{readable(id)}</strong>
            {runState ? (
              <span className="node-status-group">
                {runState.iterations && runState.iterations > 0 && (
                  <span
                    className="node-iter-pill"
                    title={runState.iterationKind === 'loop'
                      ? say(`已执行 ${runState.iterations} 轮`, `${runState.iterations} ${runState.iterations === 1 ? 'take' : 'takes'}`)
                      : say(`已处理 ${runState.iterations} 项`, `${runState.iterations} ${runState.iterations === 1 ? 'item' : 'items'}`)}
                  >
                    {runState.iterationKind === 'loop'
                      ? say(`${runState.iterations} 轮`, `${runState.iterations} ${runState.iterations === 1 ? 'take' : 'takes'}`)
                      : say(`${runState.iterations} 项`, `${runState.iterations} ${runState.iterations === 1 ? 'item' : 'items'}`)}
                  </span>
                )}
                <span className={`node-run-pill status-${runState.status}`} title={runState.status}>
                  <span className={`step-dot step-${runState.status}`} aria-hidden="true" />
                  <span>{runDur || type}</span>
                </span>
              </span>
            ) : (
              <span className="node-type">{type}</span>
            )}
          </div>
        </div>
      </div>

      {config.type !== 'join' && <p className="node-summary" title={summary}>{summary}</p>}

      {isText && !!skillNames.length && (
        <div className="node-skills" title={skillNames.join(', ')}>
          <Icon name="layers" size={11} />
          {skillNames.slice(0, 2).map(name => <span key={name}>{readable(name)}</span>)}
          {skillNames.length > 2 && <small>+{skillNames.length - 2}</small>}
        </div>
      )}

      {isAgent && tools.length > 0 && (
        <div className="node-tool-row">
          {tools.slice(0, 3).map(tool => (
            <span key={tool.name} title={tool.plugin}>
              <Icon name={capabilityIcon(tool.plugin)} size={11} />
              {readable(tool.name)}
            </span>
          ))}
          {tools.length > 3 && <small>+{tools.length - 3}</small>}
        </div>
      )}

      {children.length > 0 && (
        <div className="subflow-links">
          {children.map(child => {
            const graph = child.path[0] === 'body' ? config.body : config.branches?.[child.label];
            return (
              <button className="nodrag nopan" disabled={data.busy} key={child.label} onClick={() => data.onOpen?.(child.path)}>
                <span className="mini-flow"><i /><i /><i /></span>
                <span>
                  <strong>{child.label === 'body' ? say('子流程', 'Subflow') : readable(child.label)}</strong>
                  <small>{Object.keys(graph?.nodes ?? {}).length} {say('步', 'steps')}</small>
                </span>
                <Icon name="arrow" size={13} />
              </button>
            );
          })}
        </div>
      )}

      {isText && (
        <div className="node-meta">
          <span><Icon name="model" size={11} />{config.model ?? 'main'}</span>
          {evolutionBadge ? (
            <button
              type="button"
              className={`nodrag nopan node-evo-pill${evolutionBadge.selected > evolutionBadge.baseline ? ' is-gain' : ''}`}
              title={say('查看自进化曲线与 Diff', 'View score trajectory & diff')}
              onClick={event => { event.stopPropagation(); data.onOpenEvolution?.(evolutionBadge.studyId); }}
            >
              <Icon name="chart" size={10} />
              <span>{evolutionBadge.baseline.toFixed(2)} → {evolutionBadge.selected.toFixed(2)}</span>
            </button>
          ) : (
            <span>{config.response_format === 'json' ? 'JSON' : say('文本', 'Text')}</span>
          )}
        </div>
      )}

      {config.type === 'code' && evolutionBadge && (
        <div className="node-meta">
          <span>{id}</span>
          <button
            type="button"
            className={`nodrag nopan node-evo-pill${evolutionBadge.selected > evolutionBadge.baseline ? ' is-gain' : ''}`}
            title={say('查看自进化曲线与 Diff', 'View score trajectory & diff')}
            onClick={event => { event.stopPropagation(); data.onOpenEvolution?.(evolutionBadge.studyId); }}
          >
            <Icon name="chart" size={10} />
            <span>{evolutionBadge.baseline.toFixed(2)} → {evolutionBadge.selected.toFixed(2)}</span>
          </button>
        </div>
      )}

      {config.type === 'tool' && (
        <div className="node-meta">
          <span>{id}</span>
          <span><span className="status-dot-ok" />{say('工具', 'Tool')}</span>
        </div>
      )}

      {config.type === 'human' && (
        <div className="node-meta">
          <span><Icon name="clock" size={11} />{say('人工节点', 'Approval')}</span>
          <span>{say('暂停等待', 'Pause')}</span>
        </div>
      )}

      {config.type === 'condition' ? (
        <>
          <Handle id="true" type="source" position={vertical ? Position.Bottom : Position.Right} style={{ [vertical ? 'left' : 'top']: '35%' }} />
          <Handle id="false" type="source" position={vertical ? Position.Bottom : Position.Right} style={{ [vertical ? 'left' : 'top']: '75%' }} />
          <span className="branch-label branch-true">true</span>
          <span className="branch-label branch-false">false</span>
        </>
      ) : (
        <Handle type="source" position={vertical ? Position.Bottom : Position.Right} />
      )}
    </div>
  );
}

function GroupCard({ data, selected }: NodeProps<Node<{ group: Group; count: number; lang: Lang; direction?: string; onToggle: () => void; busy?: boolean }>>) {
  const { group, count, lang } = data;
  const vertical = data.direction === 'DOWN';
  return (
    <div className={`canvas-group ${group.collapsed ? 'is-collapsed' : 'is-expanded'}${selected ? ' is-selected' : ''}`}>
      {group.collapsed && <Handle type="target" position={vertical ? Position.Top : Position.Left} />}
      <div className="group-heading">
        <Icon name="layers" size={13} />
        <strong>{group.label}</strong>
        <span className="group-count">{count}</span>
        <button aria-label={(group.collapsed ? 'Expand ' : 'Collapse ') + group.label} className="nodrag nopan" disabled={data.busy} onClick={data.onToggle}>
          <Icon name={group.collapsed ? 'expand' : 'collapse'} size={13} />
        </button>
      </div>
      {group.collapsed && <p>{count} {lang === 'zh' ? '个节点' : 'nodes'}</p>}
      {group.collapsed && <Handle type="source" position={vertical ? Position.Bottom : Position.Right} />}
    </div>
  );
}

export const nodeTypes = { workflow: WorkflowNode, groupCard: GroupCard };
export const tabIcons: Record<string, IconName> = {
  canvas: 'grid', spec: 'file', code: 'code', resources: 'folder', runs: 'history',
  knowledge: 'book', memory: 'database', improve: 'chart', versions: 'layers',
};

// Reframe after a container resize, while preserving user pan/zoom during editing.
export function FitWorkflowView({ revision = '' }: { revision?: string }) {
  const { getNodes, getNodesBounds, setViewport } = useReactFlow();
  const initialized = useStore(state =>
    state.nodes.length > 0 && state.nodes.every(node =>
      node.hidden || Boolean((node.width || node.measured?.width) && (node.height || node.measured?.height))
    )
  );
  const width = useStore(state => state.width);
  const height = useStore(state => state.height);
  const container = useStore(state => state.domNode);
  useEffect(() => {
    if (!initialized || !width || !height) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        const rect = container?.getBoundingClientRect();
        const visible = getNodes().filter(node => !node.hidden);
        if (!rect?.width || !rect.height || !visible.length) return;
        void setViewport(getViewportForBounds(getNodesBounds(visible), rect.width, rect.height, 0.08, 1, 0.16));
      });
    });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [initialized, width, height, container, getNodes, getNodesBounds, setViewport, revision]);
  return null;
}
