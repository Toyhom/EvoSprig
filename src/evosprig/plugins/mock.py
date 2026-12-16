"""Deterministic offline provider; reports mock identity in every response."""

import json
from collections import deque

from evosprig.core.protocols import ModelRequest, ModelResponse, Usage


_SCHEMA_MARKER = "\nReturn a JSON object matching this JSON Schema: "


def _mock_value(schema: dict, depth: int = 0):
    if depth > 4 or not isinstance(schema, dict):
        return "mock"
    if "enum" in schema and schema["enum"]:
        return schema["enum"][0]
    if "default" in schema:
        return schema["default"]
    kind = schema.get("type")
    if isinstance(kind, list):
        kind = next((item for item in kind if item != "null"), "string")
    if kind == "object" or "properties" in schema:
        props = schema.get("properties") or {}
        if not props:
            return {"answer": "mock"}
        required = [k for k in props if k in set(schema.get("required") or [])]
        extras = [k for k in props if k not in required][: max(0, 8 - len(required))]
        return {k: _mock_value(props[k], depth + 1) for k in required + extras}
    if kind == "array":
        min_items = int(schema.get("minItems") or 0)
        item_schema = schema.get("items") if isinstance(schema.get("items"), dict) else {}
        return [_mock_value(item_schema, depth + 1) for _ in range(min(min_items, 2))]
    if kind == "boolean":
        return True
    if kind in {"integer", "number"}:
        minimum = schema.get("minimum")
        return minimum if isinstance(minimum, (int, float)) else (1 if kind == "integer" else 0.5)
    return "mock"


class MockProvider:
    capabilities = frozenset({"text", "tool_calling", "structured_output", "vision"})
    model_id = "mock/offline"

    def __init__(self, responses: list[ModelResponse] | None = None, *, conform_schema: bool = False):
        self.responses = deque(responses or [])
        self.conform_schema = conform_schema
        self.requests: list[ModelRequest] = []

    async def complete(self, request: ModelRequest) -> ModelResponse:
        self.requests.append(request)
        if self.responses:
            return self.responses.popleft()
        system_text = str(request.messages[0].get("content") or "")
        if request.json_output and system_text.startswith(
            "Optimize the editable instruction texts"
        ):
            payload = json.loads(request.messages[-1]["content"])
            history = payload.get("history", [])
            previous = history[-1]["resources"] if history else {}
            text = json.dumps(
                {
                    name: previous.get(name, "Answer clearly.")
                    + "\nMock proposal: keep the answer concise."
                    for name in payload["editable_resources"]
                }
            )
            return ModelResponse(text=text, model=self.model_id, usage=Usage(8, 8))
        if system_text.startswith(
            "I provided an assistant with the following instructions"
        ):
            return ModelResponse(
                text="```\nMock proposal: answer clearly and concisely.\n```",
                model=self.model_id,
                usage=Usage(8, 8),
            )
        if system_text.startswith("You are an independent task evaluator"):
            return ModelResponse(
                text=json.dumps(
                    {
                        "score": 0.5,
                        "feedback": "Offline judge placeholder",
                        "confidence": 0.0,
                        "evidence": [],
                        "limitations": "No model quality assessment in mock mode",
                    }
                ),
                model=self.model_id,
                usage=Usage(8, 8),
            )
        text = "Mock: " + str(request.messages[-1]["content"])
        if request.json_output:
            payload = {"answer": "mock"}
            if self.conform_schema and _SCHEMA_MARKER in system_text:
                raw_schema = system_text.rsplit(_SCHEMA_MARKER, 1)[-1].strip()
                try:
                    parsed = json.loads(raw_schema)
                    if isinstance(parsed, dict) and (parsed.get("required") or parsed.get("properties")):
                        candidate = _mock_value(parsed)
                        if isinstance(candidate, dict):
                            payload = candidate
                except ValueError:
                    pass
            text = json.dumps(payload)
        return ModelResponse(text=text, model=self.model_id, usage=Usage(8, 8))
