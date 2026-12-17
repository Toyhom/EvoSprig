export type Json = Record<string, unknown>;
export type Binding = { ref: string; optional?: boolean; default?: unknown } | { value: unknown };
export type Predicate = { left: Binding; op: 'eq'|'ne'|'lt'|'le'|'gt'|'ge'|'contains'|'truthy'; right?: Binding|null };
export type NodeKind = 'model'|'agent'|'tool'|'transform'|'condition'|'join'|'loop'|'parallel'|'map'|'human'|'code';
export type Harness = {tool_history?:{max_chars:number;keep_recent_rounds:number}|null;max_tool_result_chars?:number|null;max_tool_rounds?:number|null; tool_selection?:'all'|'relevant'|null; tool_limit?:number|null; parallel_tool_calls?:boolean|null; tool_errors?:'raise'|'feedback'|null; output_errors?:'raise'|'feedback'|null; max_output_retries?:number|null; max_output_tokens?:number|null; memory?:{tool:string;query_input:string;limit:number;max_chars:number}|null};
export type NodeSpec = {
  code?:string|null; code_max_value_chars?:number|null; harness?:Harness|null; mailbox?:string|{ref:string}|null;
  type: NodeKind; inputs: Record<string, Binding>; output_schema: Json; model?: string | null;
  instructions?: string | { resource: string }; skills?:string[]; image_inputs?:string[]; temperature?:number|null; top_p?:number|null; tools?: string[]; tool?: string | null;
  response_format?: 'text' | 'json'; condition?: Predicate|null; body?: Graph|null;
  items?: Binding|null; carry?: Binding|null; max_items?: number; tool_errors?: 'raise'|'feedback';
  parallel_tool_calls?: boolean; tool_selection?: 'all'|'relevant'; tool_limit?: number; max_tool_rounds?: number|null;
  output_errors?: 'raise'|'feedback'; max_output_retries?: number; max_output_tokens?:number|null; output_validator?:string|null;
  branches?: Record<string, Graph>; max_iterations?: number; until?: Predicate|null; join?: 'all'|'selected';
};
export type GraphEdge = { source: string; target: string; when?: boolean|null };
export type Graph = { entry: string; nodes: Record<string, NodeSpec>; edges: GraphEdge[]; output: Record<string, Binding> };
export type Spec = {
  spec_version: '0.1'|'0.2'|'0.3'; id: string; input_schema: Json; output_schema: Json;
  models: Record<string, { binding: string; requires: string[] }>;
  tools: Record<string, { plugin: string; version: string }>;
  resources: Record<string, { path: string; role: 'prompt'|'skill'|'code' }>;
  graph: Graph; execution?: Record<string, number|boolean>;
};
export type Document = { canvas?: import("./canvas").CanvasState; id: string; revision: number; spec: Spec; spec_hash: string; resources: Record<string,string>|null; layout: Record<string, { x: number; y: number }> };
export type Api = (path: string, init?: RequestInit) => Promise<Response>;
export type Lang = 'zh'|'en';
export type StepSignal = {
  score?: number;
  accepted?: boolean;
};

export type Run = {
  run_id: string;
  agent_version: string;
  status: string;
  input?: unknown;
  output: unknown;
  error: unknown;
  usage: Json;
  duration_seconds?: number;
  events: Json[];
  waiting: { path: string; kind: string; input?: unknown; schema?: Json }[];
  step_signals?: Record<string, StepSignal>;
};

export type NodeExecutionEvent = {
  sequence?: number;
  timestamp?: string;
  type: string;
  data?: Json;
};

export type NodeTraceToolCall = {
  id: string;
  name: string;
  arguments: unknown;
};

export type NodeTraceMessage = {
  role: string;
  content: unknown;
  tool_call_id?: string;
  tool_calls?: NodeTraceToolCall[];
  final?: boolean;
};

export type NodeExecutionMetrics = {
  duration_seconds?: number | null;
  model?: string | null;
  model_calls?: number;
  input_tokens?: number;
  output_tokens?: number;
  tool_calls?: number;
  tool_rounds?: number;
  output_retries?: number;
};

export type NodeChildSummary = {
  node_id: string;
  name: string;
  status: string;
  duration_seconds?: number | null;
  signal?: StepSignal;
};

export type NodeExecutionDetail = {
  node_id: string;
  name: string;
  type: string;
  status: string;
  inputs: unknown;
  output: unknown;
  feedback?: { reason?: string; feedback?: { message?: string } }[];
  error: unknown;
  path: string[];
  source_prefix: string;
  events?: NodeExecutionEvent[];
  trace?: NodeTraceMessage[];
  metrics?: NodeExecutionMetrics;
  children?: NodeChildSummary[];
};

export type NodeRunBadge = {
  status: string;
  durationSeconds?: number;
  stepId: string;
  iterations?: number;
  iterationKind?: 'loop' | 'map';
};

export type NodeEvolutionBadge = {
  baseline: number;
  selected: number;
  studyId: string;
  targetNode?: string;
};
export function orderedNodes(spec: Spec): [string, NodeSpec][] {
  const pending = new Set(Object.keys(spec.graph.nodes)); const order: string[] = [];
  while (pending.size) {
    const ready = [...pending].filter(id => !spec.graph.edges.some(edge => edge.target === id && pending.has(edge.source))).sort();
    if (!ready.length) { order.push(...pending); break; }
    for (const id of ready) { order.push(id); pending.delete(id); }
  }
  return order.map(id => [id, spec.graph.nodes[id]]);
}
export const objectSchema = (key: string): Json => ({ type: 'object', properties: { [key]: { type: 'string' } }, required: [key], additionalProperties: false });
export const starter = (id: string): Spec => ({
  spec_version: '0.2', id, input_schema: objectSchema('question'), output_schema: objectSchema('answer'),
  models: { main: { binding: 'main-model', requires: ['text'] } }, tools: {}, resources: {},
  graph: {
    entry: 'assistant', nodes: {
      assistant: { type: 'model', model: 'main', instructions: 'Answer the question clearly and briefly.',
        inputs: { question: { ref: 'input.question' } }, output_schema: objectSchema('text'), response_format: 'text' },
    }, edges: [], output: { answer: { ref: 'nodes.assistant.output.text' } },
  }, execution: { max_steps: 32, max_model_calls: 4, max_total_tokens: 8192, max_output_tokens: 512, timeout_seconds: 60 },
});
export function nodeTemplate(kind:NodeKind, model='main', tool='add'):NodeSpec {
  if (kind==='model'||kind==='agent') return {...structuredClone(starter('sample').graph.nodes.assistant), type:kind, model, ...(kind==='agent'?{tools:[]}:{} )};
  if(kind==='code') return {type:kind,tool,code:'calculation',inputs:{},output_schema:{type:'object'}};
  if(kind==='tool') return {type:kind,tool,inputs:{},output_schema:{type:'object'}};
  if(kind==='condition') return {type:kind,inputs:{},condition:{left:{value:true},op:'truthy'},output_schema:{type:'object',properties:{value:{type:'boolean'}},required:['value']}};
  const inner:Graph={entry:'step',nodes:{step:{type:'transform',inputs:{text:{value:'example'}},output_schema:objectSchema('text')}},edges:[],output:{text:{ref:'nodes.step.output.text'}}};
  if(kind==='map') return {type:kind,inputs:{},items:{value:['first','second']},max_items:32,body:{entry:'step',nodes:{step:{type:'transform',inputs:{item:{ref:'input.item'}},output_schema:{type:'object'}}},edges:[],output:{item:{ref:'nodes.step.output.item'}}},output_schema:{type:'object',properties:{items:{type:'array'}},required:['items']}};
  if(kind==='loop') return {type:kind,inputs:{},output_schema:objectSchema('text'),body:inner,max_iterations:3};
  if(kind==='parallel') return {type:kind,inputs:{},output_schema:{type:'object'},branches:{first:inner,second:structuredClone(inner)},join:'all'};
  return {type:kind,inputs:{text:{value:'example'}},output_schema:objectSchema('text'),...(kind==='join'?{join:'all' as const}:{})};
}

export function initialInput(schema:Json):unknown {
  if ('default' in schema) return schema.default;
  if (Array.isArray(schema.examples)&&schema.examples.length) return schema.examples[0];
  if (Array.isArray(schema.enum)&&schema.enum.length) return schema.enum[0];
  if(schema.type==='object'||schema.properties) return Object.fromEntries(Object.entries((schema.properties??{}) as Record<string,Json>).filter(([key])=>!Array.isArray(schema.required)||schema.required.includes(key)).map(([key,child])=>[key,initialInput(child)]));
  if(schema.type==='array') return [];
  if(schema.type==='boolean') return false;
  if(schema.type==='number'||schema.type==='integer') return typeof schema.minimum==='number'?schema.minimum:0;
  return '';
}

export function usedResources(spec:Spec):Set<string> {
  const names=new Set<string>();
  function visit(graph:Graph){for(const node of Object.values(graph.nodes)){
    if(typeof node.instructions==='object')names.add(node.instructions.resource);
    if(node.code)names.add(node.code);
    if(node.output_validator)names.add(node.output_validator);
    node.skills?.forEach(name=>names.add(name));
    if(node.body)visit(node.body);
    Object.values(node.branches??{}).forEach(visit);
  }}
  visit(spec.graph);return names;
}
