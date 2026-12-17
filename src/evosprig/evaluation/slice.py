"""Derive read-only upstream execution slices for node-targeted evaluation."""

from __future__ import annotations

from copy import deepcopy
from typing import Any

from evosprig.core.spec import AgentSpec, Graph
from evosprig.core.version import AgentVersion, compile_snapshot

from .suite import Metric


def metric_target_nodes(metric: Metric) -> set[str] | None:
    """Return top-level node names if every leaf metric evaluates a top-level node."""
    if metric.kind == "composite":
        if not metric.components:
            return None
        combined: set[str] = set()
        for child in metric.components:
            child_nodes = metric_target_nodes(child)
            if child_nodes is None:
                return None
            combined.update(child_nodes)
        return combined or None
    if metric.target != "node" or not metric.node:
        return None
    parts = metric.node.split("/")
    if len(parts) != 2 or parts[0] != "graph" or not parts[1]:
        return None
    return {parts[1]}


def _referenced_nodes(value: Any) -> set[str]:
    refs: set[str] = set()
    if isinstance(value, dict):
        ref = value.get("ref")
        if isinstance(ref, str) and ref.startswith("nodes."):
            parts = ref.split(".")
            if len(parts) >= 2 and parts[1]:
                refs.add(parts[1])
        for child in value.values():
            refs.update(_referenced_nodes(child))
    elif isinstance(value, list):
        for item in value:
            refs.update(_referenced_nodes(item))
    return refs


def upstream_closure(graph: Graph, targets: set[str]) -> set[str] | None:
    """Return all top-level nodes required to execute from graph.entry through targets."""
    if not targets or not (targets <= graph.nodes.keys()):
        return None
    keep = set(targets)
    pending = list(targets)
    while pending:
        current = pending.pop()
        node = graph.nodes[current]
        predecessors = {edge.source for edge in graph.edges if edge.target == current}
        raw = node.model_dump(mode="json")
        for field in ("inputs", "items", "carry", "mailbox", "condition"):
            predecessors.update(_referenced_nodes(raw.get(field)))
        for pred in predecessors:
            if pred in graph.nodes and pred not in keep:
                keep.add(pred)
                pending.append(pred)
    if graph.entry not in keep:
        return None
    return keep


def _collect_used_assets(nodes_dict: dict[str, dict[str, Any]]) -> tuple[set[str], set[str], set[str]]:
    models: set[str] = set()
    tools: set[str] = set()
    resources: set[str] = set()

    def walk(graph_nodes: dict[str, dict[str, Any]]) -> None:
        for node in graph_nodes.values():
            if node.get("model"):
                models.add(node["model"])
            tools.update(node.get("tools", []))
            if node.get("tool"):
                tools.add(node["tool"])
            resources.update(node.get("skills", []))
            if isinstance(node.get("instructions"), dict):
                resources.add(node["instructions"]["resource"])
            if node.get("code"):
                resources.add(node["code"])
            if node.get("output_validator"):
                resources.add(node["output_validator"])
            if node.get("body"):
                walk(node["body"]["nodes"])
            for branch in node.get("branches", {}).values():
                walk(branch["nodes"])

    walk(nodes_dict)
    return models, tools, resources


def slice_spec_for_metric(spec: AgentSpec, metric: Metric) -> tuple[AgentSpec, set[str]] | None:
    """Build a minimal valid prefix AgentSpec for node-targeted metrics.

    Returns ``(sliced_spec, included_top_level_nodes)`` or ``None`` if full-graph
    execution is required. Node names and ``graph.entry`` are preserved verbatim so
    checkpoint paths remain ``graph/<node>``.
    """
    targets = metric_target_nodes(metric)
    if not targets:
        return None
    closure = upstream_closure(spec.graph, targets)
    if closure is None:
        return None
    if closure == set(spec.graph.nodes):
        return spec, closure

    data = deepcopy(spec.model_dump(mode="json"))
    kept_nodes = {name: data["graph"]["nodes"][name] for name in closure}
    kept_edges = [
        edge
        for edge in data["graph"]["edges"]
        if edge["source"] in closure and edge["target"] in closure
    ]
    output_ref = (
        (lambda name: {"ref": f"nodes.{name}.output"})
        if spec.spec_version == "0.1"
        else (lambda name: {"ref": f"nodes.{name}.output", "optional": True})
    )
    data["graph"] = {
        "entry": spec.graph.entry,
        "nodes": kept_nodes,
        "edges": kept_edges,
        "output": {name: output_ref(name) for name in sorted(targets)},
    }
    data["output_schema"] = {"type": "object"}

    models, tools, resources = _collect_used_assets(kept_nodes)
    data["models"] = {k: v for k, v in data["models"].items() if k in models}
    data["tools"] = {k: v for k, v in data["tools"].items() if k in tools}
    data["resources"] = {k: v for k, v in data["resources"].items() if k in resources}
    return AgentSpec.model_validate(data), closure


def slice_version_for_metric(version: AgentVersion, metric: Metric) -> AgentVersion:
    """Return an executable prefix snapshot when metric targets upstream nodes."""
    sliced = slice_spec_for_metric(version.spec, metric)
    if sliced is None:
        return version
    sliced_spec, closure = sliced
    if closure == set(version.spec.graph.nodes):
        return version
    kept_resources = {
        name: content
        for name, content in version.resources.items()
        if name in sliced_spec.resources
    }
    return compile_snapshot(sliced_spec, kept_resources)


def _pointer_top_node(pointer: str) -> str | None:
    parts = [p for p in pointer.split("/") if p]
    if len(parts) >= 3 and parts[0] == "graph" and parts[1] == "nodes":
        return parts[2]
    return None


def target_within_closure(config, spec: AgentSpec, closure: set[str]) -> bool:
    """Verify evolved targets, search_space fields, and resources stay inside closure."""
    if config.target is not None:
        node_name = _pointer_top_node(config.target.node)
        if node_name is None or node_name not in closure:
            return False
    raw_nodes = {name: spec.graph.nodes[name].model_dump(mode="json") for name in closure}
    _, _, used_res = _collect_used_assets(raw_nodes)
    if config.allowed_resources and not (set(config.allowed_resources) <= used_res):
        return False
    if config.search_space is not None:
        for field_ptr in config.search_space.fields or {}:
            node_name = _pointer_top_node(field_ptr)
            if node_name is None or node_name not in closure:
                return False
        if getattr(config.search_space, "tool_grants", None):
            for grant_ptr in config.search_space.tool_grants:
                node_name = _pointer_top_node(grant_ptr)
                if node_name is not None and node_name not in closure:
                    return False
        for targets in (config.search_space.modules or {}).values():
            for item in targets:
                if isinstance(item, str) and item.startswith("resource:"):
                    if item[9:] not in used_res:
                        return False
                elif isinstance(item, str) and item.startswith("/graph/"):
                    node_name = _pointer_top_node(item)
                    if node_name is None or node_name not in closure:
                        return False
    return True
