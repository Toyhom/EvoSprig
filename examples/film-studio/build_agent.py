"""Multi-agent Film Studio built on EvoSprig.

Roles:
  screenwriter -> director -> modeler
  -> production_loop(scene_builder -> renderer -> reviewer -> verdict)
  -> human_gate -> final_cut
"""

from pathlib import Path

from evosprig.core.spec import save_spec
from evosprig.sdk import Builder

INPUT = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "brief": {"type": "string", "minLength": 1},
        "duration_seconds": {"type": "integer", "minimum": 12, "maximum": 300, "default": 60},
        "style": {"type": "string", "default": "architectural-walkthrough"},
    },
    "required": ["brief"],
}

SCRIPT_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "logline": {"type": "string"},
        "factual_anchors": {"type": "array", "items": {"type": "string"}},
        "acts": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "act": {"type": "string"},
                    "headline": {"type": "string"},
                    "narration": {"type": "string"},
                    "duration_seconds": {"type": "number"},
                },
                "required": ["act", "headline", "narration"],
            },
        },
    },
    "required": ["title", "acts"],
}

STORYBOARD_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "hud_policy": {"type": "string"},
        "shots": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "act": {"type": "string"},
                    "duration_seconds": {"type": "number"},
                    "camera": {"type": "string"},
                    "subject": {"type": "string"},
                    "lighting": {"type": "string"},
                    "caption": {"type": "string"},
                    "checks": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["id", "camera", "subject", "caption"],
            },
        },
    },
    "required": ["title", "shots"],
}

SCENE_LAYOUT_SCHEMA = {
    "type": "object",
    "properties": {
        "stage_summary": {"type": "string"},
        "blockout_mode": {"type": "string"},
        "previs": {
            "type": "object",
            "properties": {
                "uri": {"type": "string"},
                "media_type": {"type": "string"},
                "label": {"type": "string"},
            },
            "required": ["uri", "media_type"],
        },
        "landmarks": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "dimensions": {"type": "string"},
                    "elevation": {"type": "string"},
                    "anchor_notes": {"type": "string"},
                },
                "required": ["name", "dimensions"],
            },
        },
        "camera_waypoints": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "shot_id": {"type": "string"},
                    "position": {"type": "string"},
                    "target": {"type": "string"},
                    "clearance": {"type": "string"},
                },
                "required": ["shot_id", "position", "target"],
            },
        },
    },
    "required": ["stage_summary", "landmarks"],
}

SHOT_PACKAGE_SCHEMA = {
    "type": "object",
    "properties": {
        "take": {"type": "integer"},
        "render_profile": {"type": "string"},
        "summary": {"type": "string"},
        "look_dev": {"type": "object"},
        "applied_fixes": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["render_profile", "summary", "look_dev"],
}

RENDER_SCHEMA = {
    "type": "object",
    "properties": {
        "job_id": {"type": "string"},
        "duration_seconds": {"type": "number"},
        "film": {
            "type": "object",
            "properties": {
                "uri": {"type": "string"},
                "media_type": {"type": "string"},
                "poster": {"type": "string"},
                "label": {"type": "string"},
            },
            "required": ["uri", "media_type"],
        },
        "frames": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "uri": {"type": "string"},
                    "media_type": {"type": "string"},
                    "label": {"type": "string"},
                },
                "required": ["uri", "media_type"],
            },
        },
        "metrics": {"type": "object"},
    },
    "required": ["job_id", "film"],
}

REVIEW_SCHEMA = {
    "type": "object",
    "properties": {
        "accepted": {"type": "boolean"},
        "score": {"type": "number"},
        "verdict_summary": {"type": "string"},
        "issues": {"type": "array", "items": {"type": "string"}},
        "revision_notes": {"type": "string"},
    },
    "required": ["accepted", "score", "verdict_summary"],
}

HUMAN_GATE_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "decision": {"enum": ["approve", "revise"]},
        "notes": {"type": "string"},
    },
    "required": ["decision", "notes"],
}

FINAL_OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "film": {"type": "object"},
        "frames": {"type": "array"},
        "script": {"type": "object"},
        "storyboard": {"type": "object"},
        "scene_layout": {"type": "object"},
        "review_summary": {"type": "string"},
        "review_score": {"type": "number"},
        "approval": {"type": "object"},
    },
    "required": ["title", "film", "review_summary", "approval"],
}


def build_spec():
    production_body = (
        Builder("production-pass", {"type": "object"}, {"type": "object"}, spec_version="0.3")
        .model("artist", "artist", ["text", "structured_output"])
        .model("reviewer", "vision", ["text", "structured_output"])
        .resource("scene_builder", "prompts/scene_builder.md")
        .resource("reviewer", "prompts/reviewer.md")
        .tool("render", "film.render")
        .node(
            "scene_builder",
            "model",
            model="artist",
            response_format="json",
            instructions={"resource": "scene_builder"},
            inputs={
                "script": {"ref": "input.script"},
                "storyboard": {"ref": "input.storyboard"},
                "scene_layout": {"ref": "input.scene_layout"},
                "revision_notes": {"ref": "input.revision_notes", "optional": True, "default": ""},
                "previous_issues": {"ref": "input.issues", "optional": True, "default": []},
            },
            output_schema=SHOT_PACKAGE_SCHEMA,
        )
        .node(
            "renderer",
            "tool",
            tool="render",
            inputs={
                "storyboard": {"ref": "input.storyboard"},
                "scene_layout": {"ref": "input.scene_layout"},
                "shot_package": {"ref": "nodes.scene_builder.output"},
            },
            output_schema=RENDER_SCHEMA,
        )
        .node(
            "reviewer",
            "model",
            model="reviewer",
            response_format="json",
            instructions={"resource": "reviewer"},
            inputs={
                "script": {"ref": "input.script"},
                "storyboard": {"ref": "input.storyboard"},
                "scene_layout": {"ref": "input.scene_layout"},
                "shot_package": {"ref": "nodes.scene_builder.output"},
                "render_output": {"ref": "nodes.renderer.output"},
            },
            output_schema=REVIEW_SCHEMA,
        )
        .node(
            "verdict",
            "transform",
            inputs={
                "accepted": {"ref": "nodes.reviewer.output.accepted"},
                "score": {"ref": "nodes.reviewer.output.score"},
                "verdict_summary": {"ref": "nodes.reviewer.output.verdict_summary"},
                "issues": {"ref": "nodes.reviewer.output.issues", "optional": True, "default": []},
                "revision_notes": {
                    "ref": "nodes.reviewer.output.revision_notes",
                    "optional": True,
                    "default": "",
                },
                "shot_package": {"ref": "nodes.scene_builder.output"},
                "render_output": {"ref": "nodes.renderer.output"},
                "script": {"ref": "input.script"},
                "storyboard": {"ref": "input.storyboard"},
                "scene_layout": {"ref": "input.scene_layout"},
            },
            output_schema={"type": "object"},
        )
        .edge("scene_builder", "renderer")
        .edge("renderer", "reviewer")
        .edge("reviewer", "verdict")
        .output(
            accepted={"ref": "nodes.verdict.output.accepted"},
            score={"ref": "nodes.verdict.output.score"},
            verdict_summary={"ref": "nodes.verdict.output.verdict_summary"},
            issues={"ref": "nodes.verdict.output.issues"},
            revision_notes={"ref": "nodes.verdict.output.revision_notes"},
            shot_package={"ref": "nodes.verdict.output.shot_package"},
            render_output={"ref": "nodes.verdict.output.render_output"},
            script={"ref": "nodes.verdict.output.script"},
            storyboard={"ref": "nodes.verdict.output.storyboard"},
            scene_layout={"ref": "nodes.verdict.output.scene_layout"},
        )
        .build_spec()
        .graph.model_dump(mode="json")
    )

    return (
        Builder("film-studio", INPUT, FINAL_OUTPUT_SCHEMA, spec_version="0.3")
        .model("writer", "main", ["text", "structured_output"])
        .model("director", "main", ["text", "structured_output"])
        .model("modeler", "main", ["text", "structured_output"])
        .model("artist", "artist", ["text", "structured_output"])
        .model("reviewer", "vision", ["text", "structured_output"])
        .resource("screenwriter", "prompts/screenwriter.md", role="prompt")
        .resource("director", "prompts/director.md", role="prompt")
        .resource("modeler", "prompts/modeler.md", role="prompt")
        .resource("scene_builder", "prompts/scene_builder.md", role="prompt")
        .resource("reviewer", "prompts/reviewer.md", role="prompt")
        .resource("narrative_craft", "skills/narrative_craft.md", role="skill")
        .resource("visual_direction", "skills/visual_direction.md", role="skill")
        .resource("spatial_staging", "skills/spatial_staging.md", role="skill")
        .tool("render", "film.render")
        .node(
            "screenwriter",
            "model",
            model="writer",
            response_format="json",
            instructions={"resource": "screenwriter"},
            skills=["narrative_craft"],
            inputs={
                "brief": {"ref": "input.brief"},
                "duration_seconds": {"ref": "input.duration_seconds", "optional": True, "default": 60},
                "style": {"ref": "input.style", "optional": True, "default": "architectural-walkthrough"},
            },
            output_schema=SCRIPT_SCHEMA,
        )
        .node(
            "director",
            "model",
            model="director",
            response_format="json",
            instructions={"resource": "director"},
            skills=["visual_direction"],
            inputs={
                "brief": {"ref": "input.brief"},
                "script": {"ref": "nodes.screenwriter.output"},
            },
            output_schema=STORYBOARD_SCHEMA,
        )
        .node(
            "modeler",
            "model",
            model="modeler",
            response_format="json",
            instructions={"resource": "modeler"},
            skills=["spatial_staging"],
            inputs={
                "script": {"ref": "nodes.screenwriter.output"},
                "storyboard": {"ref": "nodes.director.output"},
            },
            output_schema=SCENE_LAYOUT_SCHEMA,
        )
        .node(
            "production_loop",
            "loop",
            body=production_body,
            max_iterations=3,
            until={"left": {"ref": "input.accepted"}, "op": "truthy"},
            inputs={
                "script": {"ref": "nodes.screenwriter.output"},
                "storyboard": {"ref": "nodes.director.output"},
                "scene_layout": {"ref": "nodes.modeler.output"},
                "accepted": {"value": False},
                "issues": {"value": []},
                "revision_notes": {"value": ""},
            },
            output_schema={"type": "object"},
        )
        .node(
            "human_gate",
            "human",
            inputs={
                "title": {"ref": "nodes.screenwriter.output.title"},
                "film": {"ref": "nodes.production_loop.output.render_output.film"},
                "frames": {"ref": "nodes.production_loop.output.render_output.frames"},
                "review": {
                    "ref": "nodes.production_loop.output.verdict_summary",
                    "optional": True,
                    "default": "",
                },
                "score": {"ref": "nodes.production_loop.output.score"},
            },
            output_schema=HUMAN_GATE_SCHEMA,
        )
        .node(
            "final_cut",
            "transform",
            inputs={
                "title": {"ref": "nodes.screenwriter.output.title"},
                "film": {"ref": "nodes.production_loop.output.render_output.film"},
                "frames": {"ref": "nodes.production_loop.output.render_output.frames"},
                "script": {"ref": "nodes.screenwriter.output"},
                "storyboard": {"ref": "nodes.director.output"},
                "scene_layout": {"ref": "nodes.modeler.output"},
                "review_summary": {
                    "ref": "nodes.production_loop.output.verdict_summary",
                    "optional": True,
                    "default": "",
                },
                "review_score": {
                    "ref": "nodes.production_loop.output.score",
                    "optional": True,
                    "default": 0.0,
                },
                "approval": {"ref": "nodes.human_gate.output"},
            },
            output_schema=FINAL_OUTPUT_SCHEMA,
        )
        .edge("screenwriter", "director")
        .edge("director", "modeler")
        .edge("modeler", "production_loop")
        .edge("production_loop", "human_gate")
        .edge("human_gate", "final_cut")
        .output(
            title={"ref": "nodes.final_cut.output.title"},
            film={"ref": "nodes.final_cut.output.film"},
            frames={"ref": "nodes.final_cut.output.frames"},
            script={"ref": "nodes.final_cut.output.script"},
            storyboard={"ref": "nodes.final_cut.output.storyboard"},
            scene_layout={"ref": "nodes.final_cut.output.scene_layout"},
            review_summary={"ref": "nodes.final_cut.output.review_summary"},
            review_score={"ref": "nodes.final_cut.output.review_score"},
            approval={"ref": "nodes.final_cut.output.approval"},
        )
        .execution(
            allow_side_effects=True,
            max_steps=56,
            max_model_calls=28,
            max_total_tokens=180000,
            max_output_tokens=8192,
            timeout_seconds=3600.0,
        )
        .build_spec()
    )


if __name__ == "__main__":
    save_spec(build_spec(), Path(__file__).with_name("agent.yaml"))
