import asyncio

import httpx
import pytest

from evosprig.core.debug import plan_debug
from evosprig.core.runtime import Runtime
from evosprig.core.version import compile_snapshot
from evosprig.plugins.builtin_tools import builtin_registry
from evosprig.sdk.builder import Builder
from evosprig.server.app import create_app


@pytest.fixture
def pipeline():
    builder = Builder("debug-demo", {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}, {"type": "object"}, spec_version="0.3")
    builder.node("first", "transform", inputs={"text": {"ref": "input.text"}}, output_schema={"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]})
    builder.node("second", "transform", inputs={"content": {"ref": "nodes.first.output.text"}}, output_schema={"type": "object", "properties": {"content": {"type": "string"}}, "required": ["content"]})
    builder.node("third", "transform", inputs={"result": {"ref": "nodes.second.output.content"}}, output_schema={"type": "object"})
    builder.edge("first", "second").edge("second", "third").output(result={"ref": "nodes.third.output"})
    return builder.build_spec()


async def test_selected_fragment_runs_without_repeating_upstream(pipeline):
    plan = plan_debug(pipeline, ["second", "third"])
    assert plan.boundary[0]["reference"] == "nodes.first.output.text"
    assert "first" not in plan.spec.graph.nodes
    result = await Runtime({}, builtin_registry()).run(compile_snapshot(plan.spec, {}), {"project": {"text": "original"}, "upstream": {"first": {"text": "cached"}}})
    assert result.status == "succeeded"
    assert result.output == {"second": {"content": "cached"}, "third": {"result": "cached"}}
    assert not any(event["node_id"] == "graph/first" for event in result.events)


async def test_debug_only_requests_project_fields_used_by_selection(pipeline):
    plan = plan_debug(pipeline, ["second"])
    assert plan.spec.input_schema["properties"]["project"]["required"] == []
    result = await Runtime({}, builtin_registry()).run(compile_snapshot(plan.spec, {}),
                                                      {"project": {}, "upstream": {"first": {"text": "saved frame"}}})
    assert result.status == "succeeded", result.error
    first = plan_debug(pipeline, ["first"])
    assert first.spec.input_schema["properties"]["project"]["required"] == ["text"]


async def test_nonadjacent_selection_orders_live_dependencies_and_reuses_omitted_outputs(pipeline):
    raw = pipeline.model_dump()
    raw["graph"]["nodes"]["third"]["inputs"]["fresh"] = {"ref": "nodes.first.output.text"}
    spec = type(pipeline).model_validate(raw)
    plan = plan_debug(spec, ["third", "first"])
    assert any(e.source == "first" and e.target == "third" for e in plan.spec.graph.edges)
    result = await Runtime({}, builtin_registry()).run(compile_snapshot(plan.spec, {}),
        {"project": {"text": "new source"}, "upstream": {"second": {"content": "saved draft"}}})
    assert result.status == "succeeded", result.error
    assert result.output["third"] == {"fresh": "new source", "result": "saved draft"}
    assert not any(event["node_id"] == "graph/second" for event in result.events)


def test_invalid_selection_and_unneeded_services(pipeline):
    for selection in [[], ["absent"], ["first", "first"]]:
        with pytest.raises(ValueError):
            plan_debug(pipeline, selection)
    raw = pipeline.model_dump()
    raw["models"] = {"unused": {"binding": "unused"}}
    raw["tools"] = {"unused": {"plugin": "private-service"}}
    plan = plan_debug(type(pipeline).model_validate(raw), ["first"])
    assert plan.spec.models == plan.spec.tools == {}


async def test_debug_api_cached_outputs_revision_and_missing_input(tmp_path, pipeline):
    app = create_app(tmp_path)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost") as client:
        assert (await client.post("/api/projects", json={"spec": pipeline.model_dump()})).status_code == 201
        payload = {"revision": 1, "nodes": ["second"]}
        description = (await client.post("/api/projects/debug-demo/debug/plan", json=payload)).json()
        assert description["boundary"][0]["source"] == "first"
        missing = await client.post("/api/projects/debug-demo/debug/runs", json={**payload, "input": {"text": "hello"}})
        assert missing.status_code == 422
        assert missing.json()["detail"]["field"] == "upstream"
        start = (await client.post("/api/projects/debug-demo/runs", json={"revision": 1, "input": {"text": "cached value"}})).json()
        for _ in range(100):
            record = (await client.get('/api/runs/' + start['run_id'])).json()
            if record["status"] == "succeeded":
                break
            await asyncio.sleep(0.01)
        assert record["status"] == "succeeded"
        detail = (await client.get(f"/api/runs/{start['run_id']}/nodes/graph/second")).json()
        assert detail["inputs"] == {"content": "cached value"}
        assert detail["output"] == {"content": "cached value"}
        assert detail["path"] == [] and detail["source_prefix"] == "graph"
        assert (await client.get(f"/api/runs/{start['run_id']}/nodes/graph/missing")).status_code == 404
        payload["source_run_id"] = start["run_id"]
        description = (await client.post("/api/projects/debug-demo/debug/plan", json=payload)).json()
        assert description["upstream"] == {"first": {"text": "cached value"}}
        response = await client.post("/api/projects/debug-demo/debug/runs", json={**payload, "input": {"text": "new value"}})
        assert response.status_code == 202, response.text
        for _ in range(100):
            record = (await client.get('/api/runs/' + response.json()['run_id'])).json()
            if record["status"] == "succeeded":
                break
            await asyncio.sleep(0.01)
        assert record["output"] == {"second": {"content": "cached value"}}
        assert not any(e["node_id"] == "graph/first" for e in record["events"])
        debug_id = record["run_id"]
        # Editing a prompt and debugging again preserves both the original inputs
        # and boundary values, instead of wrapping them in another project object.
        repeated = {**payload, "source_run_id": debug_id}
        replay = (await client.post("/api/projects/debug-demo/debug/plan", json=repeated)).json()
        assert replay["previous_input"] == {"text": "new value"}
        assert replay["upstream"] == {"first": {"text": "cached value"}}
        following = (await client.post("/api/projects/debug-demo/debug/plan",
                                       json={**repeated, "nodes": ["third"]})).json()
        assert following["upstream"] == {"second": {"content": "cached value"}}
        assert (await client.post("/api/projects/debug-demo/debug/plan", json={**payload, "revision": 9})).status_code == 409


async def test_debug_cannot_read_another_principals_run(tmp_path, pipeline):
    from evosprig.server.auth import Principal

    app = create_app(tmp_path, principals={"one": Principal("one"), "two": Principal("two")})
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost") as client:
        run_id = None
        for token in ("one", "two"):
            client.headers["Authorization"] = "Bearer " + token
            assert (await client.post("/api/projects", json={"spec": pipeline.model_dump()})).status_code == 201
            if token == "one":
                run_id = (await client.post("/api/projects/debug-demo/runs", json={"revision": 1, "input": {"text": "private"}})).json()["run_id"]
        response = await client.post("/api/projects/debug-demo/debug/plan", json={"revision": 1, "nodes": ["second"], "source_run_id": run_id})
        assert response.status_code == 404
        assert (await client.get(f"/api/runs/{run_id}/nodes/graph/first")).status_code == 404


async def test_failed_nested_step_keeps_its_inputs_and_exact_debug_address(tmp_path):
    inner = {"entry": "check", "nodes": {"check": {
        "type": "transform", "inputs": {"text": {"ref": "input.item"}},
        "output_schema": {"type": "object", "properties": {"text": {"const": "accepted"}}},
    }}, "edges": [], "output": {"text": {"ref": "nodes.check.output.text"}}}
    spec = (Builder("inspect-steps", {"type": "object"}, {"type": "object"}, spec_version="0.3")
            .node("shots", "map", items={"value": ["accepted", "private wrong value"]}, body=inner,
                  carry={"value": {}}, output_schema={"type": "object"})
            .output(shots={"ref": "nodes.shots.output"}).build_spec())
    app = create_app(tmp_path)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost") as client:
        assert (await client.post("/api/projects", json={"spec": spec.model_dump()})).status_code == 201
        run_id = (await client.post("/api/projects/inspect-steps/runs", json={"revision": 1, "input": {}})).json()["run_id"]
        for _ in range(200):
            record = (await client.get("/api/runs/" + run_id)).json()
            if record["status"] == "failed":
                break
            await asyncio.sleep(0.01)
        assert record["status"] == "failed"
        address = "graph/shots/item-1/check"
        assert record["error"]["node_id"] == address
        failures = [event for event in record["events"] if event["type"] == "node.failed"]
        assert [event["node_id"] for event in failures] == [address]
        assert "private wrong value" not in str(failures)
        detail = (await client.get(f"/api/runs/{run_id}/nodes/{address}")).json()
        assert detail["status"] == "failed" and detail["inputs"] == {"text": "private wrong value"}
        assert detail["path"] == ["shots", "body"] and detail["source_prefix"] == "graph/shots/item-1"
        prepared = (await client.post("/api/projects/inspect-steps/debug/plan", json={
            "revision": 1, "nodes": [detail["name"]], "path": detail["path"],
            "source_run_id": run_id, "source_prefix": detail["source_prefix"],
        })).json()
        assert prepared["previous_input"]["item"] == "private wrong value"
        assert prepared["previous_input"]["previous"] == {"text": "accepted"}


async def test_saved_nested_contexts_recover_carry_and_retake_inputs(tmp_path):
    from evosprig.core.debug import saved_debug_context
    from evosprig.plugins.sqlite_journal import SQLiteJournal

    loop_body = {"entry": "add", "nodes": {
        "add": {"type": "tool", "tool": "add", "inputs": {
            "a": {"ref": "input.value"}, "b": {"value": 1}}, "output_schema": {"type": "object"}}},
        "edges": [], "output": {"value": {"ref": "nodes.add.output.value"}}}
    body = {"entry": "first", "nodes": {
        "first": {"type": "tool", "tool": "add", "inputs": {
            "a": {"ref": "input.item"}, "b": {"ref": "input.previous.value"}}, "output_schema": {"type": "object"}},
        "takes": {"type": "loop", "inputs": {"value": {"ref": "nodes.first.output.value"}},
                  "body": loop_body, "max_iterations": 2, "output_schema": {"type": "object"}}},
        "edges": [{"source": "first", "target": "takes"}],
        "output": {"value": {"ref": "nodes.takes.output.value"}}}
    spec = (Builder("nested-debug", {"type": "object"}, {"type": "object"}, spec_version="0.3")
            .tool("add", "builtin.add").map("shots", items={"ref": "input.values"}, body=body,
                 inputs={}, output_schema={"type": "object"}, carry={"value": {"value": 0}})
            .output(results={"ref": "nodes.shots.output.items"}).execution(max_steps=200).build_spec())
    journal = SQLiteJournal(tmp_path / "nested.sqlite")
    result = await Runtime({}, builtin_registry(), journal=journal).run(compile_snapshot(spec, {}), {"values": [3, 7]})
    assert result.status == "succeeded", result.error
    record = journal.get(result.run_id)
    prefix, choices, inputs = saved_debug_context(spec, ["shots", "body"], record["checkpoint"], record["input"])
    assert prefix == "graph/shots/item-1"
    assert choices == ["graph/shots/item-0", "graph/shots/item-1"]
    assert inputs == {"item": 7, "index": 1, "context": {}, "previous": {"value": 5}}
    prefix, choices, inputs = saved_debug_context(spec, ["shots", "body", "takes", "body"],
                                                  record["checkpoint"], record["input"])
    assert inputs == {"value": 13}
    assert prefix == "graph/shots/item-1/takes/iteration-1"
    assert len(choices) == 4
    plan = plan_debug(spec, ["add"], ["shots", "body", "takes", "body"])
    isolated = await Runtime({}, builtin_registry()).run(compile_snapshot(plan.spec, {}), {"project": inputs, "upstream": {}})
    assert isolated.output["add"] == {"value": 14}
    assert isolated.usage["steps"] == 3
    with pytest.raises(ValueError, match="choose a saved"):
        saved_debug_context(spec, ["shots", "body"], record["checkpoint"], record["input"], "graph/shots/item-99")


async def test_inspect_run_node_exposes_trace_metrics_events_and_sanitizes_base64(tmp_path):
    spec = (
        Builder(
            "trace-demo",
            {"type": "object", "properties": {"prompt": {"type": "string"}, "image_base64": {"type": "string"}}},
            {"type": "object"},
            spec_version="0.3",
        )
        .model("main", "main", ["text"])
        .node(
            "writer",
            "model",
            model="main",
            instructions="Summarize the incoming payload clearly.",
            inputs={"prompt": {"ref": "input.prompt"}, "image_base64": {"ref": "input.image_base64"}},
            output_schema={"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]},
        )
        .output(text={"ref": "nodes.writer.output.text"})
        .build_spec()
    )
    big_b64 = "A" * 512
    data_uri = f"data:image/png;base64,{big_b64}"
    long_prompt = "P" * 4000 + " " + data_uri
    app = create_app(tmp_path)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost") as client:
        assert (await client.post("/api/projects", json={"spec": spec.model_dump()})).status_code == 201
        run_id = (
            await client.post(
                "/api/projects/trace-demo/runs",
                json={"revision": 1, "input": {"prompt": long_prompt, "image_base64": big_b64}, "mock": True},
            )
        ).json()["run_id"]
        for _ in range(100):
            record = (await client.get(f"/api/runs/{run_id}")).json()
            if record["status"] == "succeeded":
                break
            await asyncio.sleep(0.01)
        assert record["status"] == "succeeded"
        detail = (await client.get(f"/api/runs/{run_id}/nodes/graph/writer")).json()
        assert detail["status"] == "succeeded"
        assert detail["inputs"]["prompt"] == long_prompt
        event_types = [e["type"] for e in detail["events"]]
        assert "node.started" in event_types and "model.completed" in event_types and "node.completed" in event_types
        assert detail["metrics"]["model_calls"] >= 1
        assert detail["metrics"]["duration_seconds"] is not None
        assert detail["metrics"]["duration_seconds"] >= 0
        roles = [item["role"] for item in detail["trace"]]
        assert roles[:2] == ["system", "user"]
        assert roles[-1] == "assistant"
        user_content = str(detail["trace"][1]["content"])
        assert big_b64 not in user_content
        assert "truncated" in user_content
        assert detail["children"] == []


async def test_inspect_run_node_lists_children_for_compound_map_node(tmp_path):
    inner = {
        "entry": "check",
        "nodes": {
            "check": {
                "type": "transform",
                "inputs": {"text": {"ref": "input.item"}},
                "output_schema": {"type": "object", "properties": {"text": {"type": "string"}}},
            }
        },
        "edges": [],
        "output": {"text": {"ref": "nodes.check.output.text"}},
    }
    spec = (
        Builder("map-children", {"type": "object"}, {"type": "object"}, spec_version="0.3")
        .node("shots", "map", items={"value": ["one", "two"]}, body=inner, inputs={}, output_schema={"type": "object"})
        .output(shots={"ref": "nodes.shots.output"})
        .build_spec()
    )
    app = create_app(tmp_path)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost") as client:
        assert (await client.post("/api/projects", json={"spec": spec.model_dump()})).status_code == 201
        run_id = (await client.post("/api/projects/map-children/runs", json={"revision": 1, "input": {}})).json()["run_id"]
        for _ in range(100):
            record = (await client.get(f"/api/runs/{run_id}")).json()
            if record["status"] == "succeeded":
                break
            await asyncio.sleep(0.01)
        assert record["status"] == "succeeded"
        detail = (await client.get(f"/api/runs/{run_id}/nodes/graph/shots")).json()
        child_ids = [c["node_id"] for c in detail["children"]]
        assert "graph/shots/item-0/check" in child_ids
        assert "graph/shots/item-1/check" in child_ids
        assert all(c["status"] == "succeeded" for c in detail["children"])


async def test_project_media_endpoint_serves_allowed_assets_and_blocks_traversal(tmp_path, pipeline):
    app = create_app(tmp_path)
    media_dir = tmp_path / "media" / "debug-demo"
    media_dir.mkdir(parents=True)
    png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16
    (media_dir / "frame-1.png").write_bytes(png_bytes)
    (media_dir / "secret.txt").write_text("not media")
    (tmp_path / "outside.png").write_bytes(png_bytes)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost") as client:
        assert (await client.post("/api/projects", json={"spec": pipeline.model_dump()})).status_code == 201
        ok = await client.get("/api/projects/debug-demo/media/frame-1.png")
        assert ok.status_code == 200
        assert ok.headers["content-type"] == "image/png"
        assert ok.headers["x-content-type-options"] == "nosniff"
        assert ok.content == png_bytes
        assert (await client.get("/api/projects/debug-demo/media/secret.txt")).status_code == 404
        assert (await client.get("/api/projects/debug-demo/media/missing.png")).status_code == 404
        assert (await client.get("/api/projects/debug-demo/media/..%2Foutside.png")).status_code == 404


async def test_run_exposes_generic_step_signals_and_loop_child_signals(tmp_path):
    body = (
        Builder("pass", {"type": "object"}, {"type": "object"}, spec_version="0.3")
        .node(
            "check",
            "transform",
            inputs={"accepted": {"value": True}, "score": {"value": 0.91}},
            output_schema={"type": "object"},
        )
        .output(accepted={"ref": "nodes.check.output.accepted"}, score={"ref": "nodes.check.output.score"})
        .build_spec()
        .graph.model_dump(mode="json")
    )
    spec = (
        Builder("signal-demo", {"type": "object"}, {"type": "object"}, spec_version="0.3")
        .node(
            "rev_loop",
            "loop",
            body=body,
            max_iterations=2,
            until={"left": {"ref": "input.accepted"}, "op": "truthy"},
            inputs={"accepted": {"value": False}},
            output_schema={"type": "object"},
        )
        .output(result={"ref": "nodes.rev_loop.output"})
        .build_spec()
    )
    app = create_app(tmp_path)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost") as client:
        assert (await client.post("/api/projects", json={"spec": spec.model_dump()})).status_code == 201
        started = (await client.post("/api/projects/signal-demo/runs", json={"input": {}, "revision": 1, "mock": True})).json()
        run_id = started["run_id"]
        for _ in range(40):
            run = (await client.get(f"/api/runs/{run_id}")).json()
            if run["status"] == "succeeded":
                break
            await asyncio.sleep(0.05)
        assert run["status"] == "succeeded"
        assert run["step_signals"]["graph/rev_loop/iteration-0/check"] == {"score": 0.91, "accepted": True}
        detail = (await client.get(f"/api/runs/{run_id}/nodes/graph/rev_loop")).json()
        check_child = next(c for c in detail["children"] if c["name"] == "check")
        assert check_child["signal"] == {"score": 0.91, "accepted": True}
