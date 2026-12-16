"""Verify upstream read-only prefix evolution on apps that include downstream write tools."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

import httpx
import yaml

from evosprig.core.protocols import Tool, ToolRegistry
from evosprig.core.spec import load_spec
from evosprig.core.version import compile_agent
from evosprig.evaluation.budget import BudgetMeter, ExperimentBudget
from evosprig.evaluation.runner import Evaluator
from evosprig.evaluation.suite import EvalSuite
from evosprig.plugins.mock import MockProvider
from evosprig.sdk import Builder
from evosprig.server.app import create_app

ROOT = Path(__file__).resolve().parents[1]
FILM_STUDIO = ROOT / "examples" / "film-studio"


def _write_profile(tmp_path: Path, tool_name: str) -> Path:
    profile = tmp_path / "deployment.yaml"
    profile.write_text(
        yaml.safe_dump(
            {
                "tools": {
                    tool_name: {
                        "kind": "external_http",
                        "name": tool_name,
                        "description": "Downstream external render write tool",
                        "endpoint": "http://127.0.0.1:19999/jobs",
                        "input_schema": {"type": "object"},
                        "output_schema": {"type": "object"},
                    }
                }
            }
        ),
        encoding="utf-8",
    )
    return profile


async def test_film_studio_director_evolves_via_upstream_readonly_slice_and_keeps_full_spec(tmp_path):
    spec = load_spec(FILM_STUDIO / "agent.yaml")
    compiled = compile_agent(spec, FILM_STUDIO)
    suite = json.loads((FILM_STUDIO / "eval-suite.json").read_text(encoding="utf-8"))
    profile = _write_profile(tmp_path, "film.render")

    app = create_app(tmp_path, profile=profile)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://localhost"
        ) as client:
            created = await client.post(
                "/api/projects",
                json={"spec": spec.model_dump(mode="json"), "resources": compiled.resources},
            )
            assert created.status_code == 201

            # Preset suites endpoint exposes the example's eval-suite.json
            presets = (await client.get("/api/projects/film-studio/preset-suites")).json()
            assert len(presets) == 1
            assert presets[0]["id"] == "director-storyboard-checks"
            assert presets[0]["target_node"] == "graph/director"

            added = await client.post("/api/projects/film-studio/suites", json=suite)
            assert added.status_code == 201
            suite_id = added.json()["suite_id"]

            # Evolving upstream pure-text `director` succeeds even though `film.render` is a write tool
            started = await client.post(
                "/api/projects/film-studio/studies",
                json={
                    "suite_id": suite_id,
                    "revision": 1,
                    "mock": True,
                    "config": {
                        "method": "opro",
                        "target": {"node": "/graph/nodes/director", "modules": ["prompt"]},
                        "rounds": 1,
                        "budget": {
                            "max_evaluations": 20,
                            "max_model_calls": 40,
                            "max_total_tokens": 80000,
                            "max_seconds": 60.0,
                            "max_candidates": 4,
                        },
                        "gate": {"min_gain": 0.0, "min_samples": 1},
                    },
                },
            )
            assert started.status_code == 202, started.text
            study_id = started.json()["id"]

            for _ in range(120):
                study = (await client.get(f"/api/projects/film-studio/studies/{study_id}")).json()
                if study["status"] in {"completed", "failed", "canceled"}:
                    break
                await asyncio.sleep(0.05)

            assert study["status"] == "completed", study
            assert study["result"]["reports"]["release"]["baseline"]["count"] == 2
            assert study["result"]["reports"]["release"]["selected"]["count"] == 2

            # Stored candidate version preserves the FULL 6-node film-studio graph (not truncated)
            selected_ver = (
                await client.get(
                    f"/api/projects/film-studio/versions/{study['result']['selected_version']}"
                )
            ).json()
            assert set(selected_ver["spec"]["graph"]["nodes"].keys()) == {
                "screenwriter",
                "director",
                "modeler",
                "production_loop",
                "human_gate",
                "final_cut",
            }


async def test_evaluator_never_invokes_downstream_write_tool_during_node_slice(tmp_path):
    spec = load_spec(FILM_STUDIO / "agent.yaml")
    compiled = compile_agent(spec, FILM_STUDIO)
    suite = EvalSuite.model_validate(
        json.loads((FILM_STUDIO / "eval-suite.json").read_text(encoding="utf-8"))
    )
    render_calls: list = []

    def spy_tools(_scope):
        registry = ToolRegistry()

        def handler(**kwargs):
            render_calls.append(kwargs)
            raise AssertionError("downstream render write tool must not run")

        registry.register(
            Tool("film.render", "Render", {"type": "object"}, {"type": "object"}, handler, side_effect="write")
        )
        return registry

    evaluator = Evaluator(
        tmp_path,
        {
            "main": MockProvider(conform_schema=True),
            "artist": MockProvider(conform_schema=True),
            "vision": MockProvider(conform_schema=True),
        },
        BudgetMeter(ExperimentBudget(max_evaluations=10, max_model_calls=20)),
        tool_factory=spy_tools,
    )
    report = await evaluator.evaluate(
        compiled, suite.search, suite.metric, suite_id=suite.suite_id, split="search"
    )
    assert report["version_id"] == compiled.version_id
    assert report["count"] == len(suite.search)
    assert all(sample["run"]["status"] == "succeeded" for sample in report["samples"])
    assert render_calls == []


async def test_film_studio_blocks_downstream_or_full_output_evolution_with_write_tools(tmp_path):
    spec = load_spec(FILM_STUDIO / "agent.yaml")
    compiled = compile_agent(spec, FILM_STUDIO)
    node_suite = json.loads((FILM_STUDIO / "eval-suite.json").read_text(encoding="utf-8"))
    full_suite = {
        **node_suite,
        "id": "full-output-checks",
        "metric": {"kind": "contains", "target": "output", "output_path": "storyboard.hud_policy"},
    }
    profile = _write_profile(tmp_path, "film.render")

    app = create_app(tmp_path, profile=profile)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost"
    ) as client:
        assert (
            await client.post(
                "/api/projects",
                json={"spec": spec.model_dump(mode="json"), "resources": compiled.resources},
            )
        ).status_code == 201
        full_id = (await client.post("/api/projects/film-studio/suites", json=full_suite)).json()["suite_id"]
        node_id = (await client.post("/api/projects/film-studio/suites", json=node_suite)).json()["suite_id"]

        # 1. Full-output metric still hits write tool -> blocked with 422
        blocked_full = await client.post(
            "/api/projects/film-studio/studies",
            json={
                "suite_id": full_id,
                "revision": 1,
                "mock": True,
                "config": {
                    "method": "opro",
                    "target": {"node": "/graph/nodes/director", "modules": ["prompt"]},
                    "rounds": 1,
                },
            },
        )
        assert blocked_full.status_code == 422

        # 2. Targeting downstream `modeler` with `graph/director` suite lies outside closure -> blocked with 422
        blocked_outside = await client.post(
            "/api/projects/film-studio/studies",
            json={
                "suite_id": node_id,
                "revision": 1,
                "mock": True,
                "config": {
                    "method": "opro",
                    "target": {"node": "/graph/nodes/modeler", "modules": ["prompt"]},
                    "rounds": 1,
                },
            },
        )
        assert blocked_outside.status_code == 422


async def test_generic_episode_style_workflow_unblocks_upstream_text_node_evolution(tmp_path):
    """Any multi-stage workflow with a downstream render write tool can evolve upstream text roles."""
    spec = (
        Builder(
            "episode-like",
            {"type": "object", "properties": {"idea": {"type": "string"}}, "required": ["idea"]},
            {"type": "object"},
            spec_version="0.3",
        )
        .model("main", "main", ["text"])
        .resource("writer_prompt", "prompts/writer.md")
        .tool("comfy_render", "comfy.render")
        .node(
            "writer",
            "model",
            model="main",
            instructions={"resource": "writer_prompt"},
            inputs={"idea": {"ref": "input.idea"}},
            output_schema={"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]},
        )
        .node(
            "render_video",
            "tool",
            tool="comfy_render",
            inputs={"script": {"ref": "nodes.writer.output.text"}},
            output_schema={"type": "object"},
        )
        .edge("writer", "render_video")
        .output(video={"ref": "nodes.render_video.output"})
        .execution(allow_side_effects=True)
        .build_spec()
    )

    profile = _write_profile(tmp_path, "comfy.render")
    app = create_app(tmp_path, profile=profile)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://localhost"
        ) as client:
            assert (
                await client.post(
                    "/api/projects",
                    json={"spec": spec.model_dump(mode="json"), "resources": {"writer_prompt": "Write a concise scene."}},
                )
            ).status_code == 201
            # Create node-scoped LLM-judge suite via from-inputs with target_node
            added = await client.post(
                "/api/projects/episode-like/suites/from-inputs",
                json={
                    "name": "writer-eval",
                    "target_node": "graph/writer",
                    "inputs": [
                        {"idea": "Lighthouse storm"},
                        {"idea": "Paper boat journey"},
                        {"idea": "Midnight bakery"},
                        {"idea": "Rooftop observatory"},
                    ],
                },
            )
            assert added.status_code == 201
            suite_id = added.json()["suite_id"]

            started = await client.post(
                "/api/projects/episode-like/studies",
                json={
                    "suite_id": suite_id,
                    "revision": 1,
                    "mock": True,
                    "config": {
                        "method": "opro",
                        "target": {"node": "/graph/nodes/writer", "modules": ["prompt"]},
                        "rounds": 1,
                        "gate": {"min_gain": 0.0, "min_samples": 1},
                    },
                },
            )
            assert started.status_code == 202
            study_id = started.json()["id"]

            for _ in range(120):
                study = (await client.get(f"/api/projects/episode-like/studies/{study_id}")).json()
                if study["status"] in {"completed", "failed", "canceled"}:
                    break
                await asyncio.sleep(0.05)

            assert study["status"] == "completed", study
