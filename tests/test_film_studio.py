"""End-to-end verification of examples/film-studio and its offline demo seed."""

from __future__ import annotations

import asyncio
import re
import sys
from pathlib import Path

import httpx

from evosprig.core.journal import Scope
from evosprig.core.runtime import Runtime
from evosprig.core.spec import load_spec
from evosprig.core.version import compile_agent
from evosprig.plugins.sqlite_journal import SQLiteJournal
from evosprig.server.app import create_app

ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "examples" / "film-studio"


def _load_seed_module():
    if str(EXAMPLE) not in sys.path:
        sys.path.insert(0, str(EXAMPLE))
    import seed_demo

    return seed_demo


async def test_film_studio_seed_serves_modeler_previs_revision_run_and_suite(tmp_path):
    seed_demo = _load_seed_module()
    summary = await seed_demo.seed_workspace(tmp_path, reset=True)

    assert summary["project_id"] == "film-studio"
    assert summary["suite_id"]
    assert summary["study_id"] == ""  # No fabricated evolution scores seeded offline
    run_id = summary["run_id"]

    app = create_app(tmp_path)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost"
    ) as client:
        runs = (await client.get("/api/projects/film-studio/runs")).json()
        assert len(runs) == 1
        run = runs[0]
        assert run["run_id"] == run_id
        assert run["status"] == "succeeded"

        # Verify Modeler outputs 3D white-box previs reference
        modeler = (await client.get(f"/api/runs/{run_id}/nodes/graph/modeler")).json()
        assert modeler["status"] == "succeeded"
        assert modeler["output"]["previs"]["uri"].endswith("/previs-blockout.png")

        # Verify both Take 1 (rejected 0.64) and Take 2 (approved 0.92) executed in the loop
        rev1 = (
            await client.get(f"/api/runs/{run_id}/nodes/graph/production_loop/iteration-0/reviewer")
        ).json()
        rev2 = (
            await client.get(f"/api/runs/{run_id}/nodes/graph/production_loop/iteration-1/reviewer")
        ).json()
        assert rev1["output"]["accepted"] is False
        assert rev1["output"]["score"] == 0.64
        assert rev2["output"]["accepted"] is True
        assert rev2["output"]["score"] == 0.92
        # Verify reviewer actually received multimodal review_images input
        assert rev1["inputs"]["review_images"]
        assert rev2["inputs"]["review_images"]

        # Verify media endpoint serves 3D white-box previs, render frames, and final MP4
        for fname, mime in [
            ("previs-blockout.png", "image/png"),
            ("take1-frame.png", "image/png"),
            ("take2-frame.png", "image/png"),
            ("poster.png", "image/png"),
            ("final-cut.mp4", "video/mp4"),
        ]:
            resp = await client.get(f"/api/projects/film-studio/media/{fname}")
            assert resp.status_code == 200
            assert resp.headers["content-type"] == mime
            assert len(resp.content) > 1000

        # Real eval-suite.json is registered; no fake studies exist
        suites = (await client.get("/api/projects/film-studio/suites")).json()
        assert len(suites) == 1
        assert suites[0]["suite"]["id"] == "director-storyboard-checks"
        studies = (await client.get("/api/projects/film-studio/studies")).json()
        assert studies == []


async def test_film_studio_cross_process_resume_at_human_gate(tmp_path):
    """Paused offline demo run must cleanly resume in a fresh server process when approved."""
    seed_demo = _load_seed_module()
    summary = await seed_demo.seed_workspace(tmp_path, reset=True, pause_at_gate=True)
    run_id = summary["run_id"]

    # Create a completely fresh FastAPI server instance pointing only at tmp_path
    app = create_app(tmp_path)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://localhost"
        ) as client:
            paused = (await client.get(f"/api/runs/{run_id}")).json()
            assert paused["status"] == "waiting_input"
            assert len(paused["waiting"]) == 1
            wait_path = paused["waiting"][0]["path"]
            assert wait_path == "graph/production_loop/iteration-1/human_gate"
            assert paused["waiting"][0]["kind"] == "human"
            assert paused["waiting"][0]["schema"]["title"] == "成片人工审片"

            # Submit approval through the live API (triggers restore_runtime + background resume)
            resumed = await client.post(
                f"/api/runs/{run_id}/input",
                json={
                    "path": wait_path,
                    "response": {"decision": "approve", "notes": "核验通过，批准成片。"},
                },
            )
            assert resumed.status_code == 202, resumed.text

            for _ in range(120):
                current = (await client.get(f"/api/runs/{run_id}")).json()
                if current["status"] in {"succeeded", "failed", "canceled"}:
                    break
                await asyncio.sleep(0.05)

            assert current["status"] == "succeeded", current
            assert current["output"]["film"]["uri"].endswith("/final-cut.mp4")
            assert current["output"]["approval"]["decision"] == "approve"


async def test_film_studio_human_revise_loops_with_notes_and_blocks_final_cut_at_cap(tmp_path):
    """Choosing 'revise' carries notes into the next take and prevents final_cut when cap hits."""
    seed_demo = _load_seed_module()
    spec = load_spec(EXAMPLE / "agent.yaml")
    compiled = compile_agent(spec, EXAMPLE)
    providers = seed_demo._build_demo_providers("film-studio")
    # Append one extra Take 3 response for artist & vision so 3 loop iterations can complete
    providers["artist"].responses.append(providers["artist"].responses[-1])
    providers["vision"].responses.append(providers["vision"].responses[-1])
    demo_assets = seed_demo.ensure_demo_assets(tmp_path / "media")
    registry = seed_demo._make_demo_render_tool("film-studio", demo_assets)

    journal = SQLiteJournal(tmp_path / "runs.sqlite")
    scope = Scope("film-studio")
    runtime = Runtime(providers, registry, journal=journal, allow_writes=True)
    first = await runtime.run(
        compiled,
        {"brief": "河套科研片", "duration_seconds": 60, "style": "architectural-walkthrough"},
        scope=scope,
    )
    assert first.status == "waiting_input"
    assert first.waiting[0]["path"] == "graph/production_loop/iteration-1/human_gate"

    # Human requests revision with concrete notes -> triggers iteration-2!
    journal.respond(
        first.run_id,
        first.waiting[0]["path"],
        {"decision": "revise", "notes": "主楼夜景色调再暖一点"},
    )
    second = await runtime.resume(first.run_id)
    assert second.status == "waiting_input"
    assert second.waiting[0]["path"] == "graph/production_loop/iteration-2/human_gate"

    # Verify iteration-2 scene_builder received the human revision notes
    rec2 = journal.get(first.run_id)
    scene2_input = rec2["checkpoint"]["nodes"]["graph/production_loop/iteration-2/scene_builder"]["inputs"]
    assert scene2_input["human_notes"] == "主楼夜景色调再暖一点"

    # Human rejects again at max_iterations=3 cap -> approval_gate=False, final_cut skipped, run fails!
    journal.respond(
        first.run_id,
        second.waiting[0]["path"],
        {"decision": "revise", "notes": "仍未达到交付标准"},
    )
    final = await runtime.resume(first.run_id)
    assert final.status == "failed", final
    rec_final = journal.get(first.run_id)
    assert rec_final["checkpoint"]["nodes"]["graph/approval_gate"]["output"] == {"value": False}
    assert rec_final["checkpoint"]["nodes"]["graph/final_cut"]["status"] == "skipped"


def test_film_studio_contains_no_forbidden_terms():
    forbidden = re.compile(
        r"(code2video|code[-_\s]to[-_\s]video|代码生成视频|gpt[-.\s]?6\.?3|\bgpt\b|\bastra\b|\bopenai\b|\bswarm\b)",
        re.IGNORECASE,
    )
    for path in EXAMPLE.rglob("*"):
        if (
            not path.is_file()
            or path.name == ".DS_Store"
            or path.suffix.lower() in {".png", ".mp4", ".pyc"}
            or "__pycache__" in path.parts
        ):
            continue
        text = path.read_text(encoding="utf-8")
        match = forbidden.search(text)
        assert match is None, f"Unexpected forbidden term {match.group(0)!r} in {path}"


def test_ensure_demo_assets_preserves_existing_files(tmp_path):
    seed_demo = _load_seed_module()
    sentinels = {
        "previs-blockout.png": b"custom-previs-bytes",
        "take1-frame.png": b"custom-take1-bytes",
        "take2-frame.png": b"custom-take2-bytes",
        "poster.png": b"custom-poster-bytes",
        "final-cut.mp4": b"custom-film-bytes",
    }
    for name, payload in sentinels.items():
        (tmp_path / name).write_bytes(payload)

    paths = seed_demo.ensure_demo_assets(tmp_path)
    assert set(paths.keys()) == {"previs", "take1", "take2", "poster", "film"}
    for name, payload in sentinels.items():
        assert (tmp_path / name).read_bytes() == payload
