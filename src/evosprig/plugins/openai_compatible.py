"""OpenAI-compatible chat adapter, with bounded requests and sanitized errors."""

from __future__ import annotations

import json
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from copy import deepcopy
from typing import Literal
from urllib.parse import urlsplit

import httpx
from pydantic import Field, model_validator

from evosprig.core.protocols import ModelRequest, ModelResponse, ProviderError, ToolCall, Usage
from evosprig.core.spec import Contract


class Connection(Contract):
    base_url: str
    model: str
    api_key_env: str | None = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]*$")
    allow_http: bool = False
    local_service: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    api_mode: Literal["chat_completions", "responses"] = "chat_completions"
    timeout_seconds: float = Field(default=45.0, gt=0, le=86400)
    max_connections: int = Field(default=32, ge=1, le=1024)
    max_keepalive_connections: int = Field(default=8, ge=0, le=1024)
    token_limit_field: Literal["max_tokens", "max_completion_tokens"] = "max_tokens"
    send_sampling_parameters: bool = True
    json_mode: Literal["always", "without_tools", "off"] = "always"
    capabilities: list[str] = Field(
        default_factory=lambda: ["text", "tool_calling", "structured_output"]
    )
    options: dict = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_endpoint(self):
        if self.max_keepalive_connections > self.max_connections:
            raise ValueError("keepalive connections cannot exceed the connection limit")
        url = urlsplit(self.base_url)
        if self.local_service and url.hostname not in {"localhost", "127.0.0.1", "::1"}:
            raise ValueError("local_service requires a loopback model endpoint")
        if url.username or url.password or url.query or url.fragment or not url.hostname:
            raise ValueError("base_url must be an endpoint without credentials, query or fragment")
        if url.scheme != "https" and not (
            url.scheme == "http" and (self.allow_http or url.hostname in {"localhost", "127.0.0.1", "::1"})
        ):
            raise ValueError("use HTTPS, loopback HTTP, or explicitly set allow_http for your inference server")
        if set(self.options) - {"thinking", "reasoning_effort", "reasoning", "chat_template_kwargs"}:
            raise ValueError("unsupported provider option")
        effort = self.options.get("reasoning_effort")
        if effort is not None and (not isinstance(effort, str) or not effort.strip()):
            raise ValueError("reasoning_effort must be a non-empty string")
        reasoning = self.options.get("reasoning")
        if reasoning is not None:
            if not isinstance(reasoning, dict) or set(reasoning) - {"effort", "summary"}:
                raise ValueError("reasoning supports only effort and summary keys")
            for key in ("effort", "summary"):
                if key in reasoning and (
                    not isinstance(reasoning[key], str) or not reasoning[key].strip()
                ):
                    raise ValueError(f"reasoning.{key} must be a non-empty string")
        template = self.options.get("chat_template_kwargs")
        if template is not None and (
            not isinstance(template, dict)
            or set(template) != {"enable_thinking"}
            or not isinstance(template["enable_thinking"], bool)
        ):
            raise ValueError("chat_template_kwargs supports only boolean enable_thinking")
        return self


class OpenAICompatibleProvider:
    def __init__(
        self, connection: Connection, *, transport: httpx.AsyncBaseTransport | None = None
    ):
        self.connection = connection
        self.model_id = connection.model
        self.capabilities = frozenset(connection.capabilities)
        self.transport = transport
        self._shared_client = None
        self._sessions = 0

    def _headers(self) -> dict[str, str]:
        if self.connection.api_key_env is None:
            return {}
        return {"Authorization": "Bearer " + self._key()}

    def _key(self) -> str:
        key = os.environ.get(self.connection.api_key_env or "")
        if not key:
            raise ProviderError(
                "configuration", f"missing environment variable {self.connection.api_key_env}"
            )
        return key

    @staticmethod
    def _responses_content(content, role: str):
        if isinstance(content, str):
            return content
        if not isinstance(content, list):
            return "" if content is None else str(content)
        parts = []
        text_type = "output_text" if role == "assistant" else "input_text"
        for item in content:
            if not isinstance(item, dict):
                parts.append({"type": text_type, "text": str(item)})
                continue
            kind = item.get("type")
            if kind == "text":
                parts.append({"type": text_type, "text": str(item.get("text") or "")})
            elif kind == "image_url":
                img = item.get("image_url")
                url = img.get("url") if isinstance(img, dict) else img
                if isinstance(url, str) and url:
                    parts.append({"type": "input_image", "image_url": url})
            elif kind in {"input_text", "output_text", "input_image"}:
                parts.append(item)
        return parts

    def _responses_payload(self, request: ModelRequest, stream: bool = False) -> dict:
        instructions: list[str] = []
        items: list[dict] = []
        for message in request.messages:
            role = message.get("role", "user")
            if role == "system":
                content = message.get("content")
                if isinstance(content, str) and content:
                    instructions.append(content)
                elif isinstance(content, list):
                    instructions.extend(
                        str(part.get("text") or "")
                        for part in content
                        if isinstance(part, dict) and part.get("type") == "text"
                    )
                continue
            if role == "tool":
                raw = message.get("content")
                output = raw if isinstance(raw, str) else json.dumps(raw, ensure_ascii=False)
                items.append(
                    {
                        "type": "function_call_output",
                        "call_id": str(message.get("tool_call_id") or ""),
                        "output": output,
                    }
                )
                continue
            if role == "assistant" and message.get("tool_calls"):
                content = message.get("content")
                if content:
                    items.append(
                        {
                            "role": "assistant",
                            "content": self._responses_content(content, "assistant"),
                        }
                    )
                for call in message["tool_calls"]:
                    fn = call.get("function") or {}
                    args = fn.get("arguments", "{}")
                    if not isinstance(args, str):
                        args = json.dumps(args, ensure_ascii=False)
                    items.append(
                        {
                            "type": "function_call",
                            "call_id": str(call.get("id") or ""),
                            "name": str(fn.get("name") or ""),
                            "arguments": args,
                        }
                    )
                continue
            items.append(
                {
                    "role": role,
                    "content": self._responses_content(message.get("content"), role),
                }
            )

        payload: dict = {
            "model": self.model_id,
            "input": items,
            "max_output_tokens": request.max_output_tokens,
            "stream": stream,
        }
        if instructions:
            payload["instructions"] = "\n\n".join(instructions)
        reasoning_opt = deepcopy(self.connection.options.get("reasoning"))
        if reasoning_opt is None and "reasoning_effort" in self.connection.options:
            reasoning_opt = {"effort": self.connection.options["reasoning_effort"]}
        if reasoning_opt:
            payload["reasoning"] = reasoning_opt
        if self.connection.send_sampling_parameters:
            payload["temperature"] = request.temperature
            if request.top_p is not None:
                payload["top_p"] = request.top_p
        if request.tools:
            converted = []
            for tool in request.tools:
                if tool.get("type") == "function" and isinstance(tool.get("function"), dict):
                    fn = tool["function"]
                    entry = {
                        "type": "function",
                        "name": fn["name"],
                        "parameters": fn.get("parameters", {"type": "object", "properties": {}}),
                    }
                    if fn.get("description"):
                        entry["description"] = fn["description"]
                    converted.append(entry)
                else:
                    converted.append(tool)
            payload["tools"] = converted
        if request.json_output and self.connection.json_mode != "off" and (
            self.connection.json_mode == "always" or not request.tools
        ):
            payload["text"] = {"format": {"type": "json_object"}}
        return payload

    def _payload(self, request: ModelRequest, stream: bool = False) -> dict:
        if self.connection.api_mode == "responses":
            return self._responses_payload(request, stream=stream)
        options = deepcopy(self.connection.options)
        if "reasoning" in options and "reasoning_effort" not in options:
            effort = options.pop("reasoning").get("effort")
            if effort:
                options["reasoning_effort"] = effort
        payload = {
            "model": self.model_id,
            "messages": request.messages,
            self.connection.token_limit_field: request.max_output_tokens,
            "stream": stream,
            **options,
        }
        if self.connection.send_sampling_parameters:
            payload["temperature"] = request.temperature
        if request.tools:
            payload["tools"] = request.tools
        if request.top_p is not None and self.connection.send_sampling_parameters:
            payload["top_p"] = request.top_p
        if request.json_output and self.connection.json_mode != "off" and (
            self.connection.json_mode == "always" or not request.tools
        ):
            payload["response_format"] = {"type": "json_object"}
        if stream:
            payload["stream_options"] = {"include_usage": True}
        return payload

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            timeout=self.connection.timeout_seconds,
            transport=self.transport,
            follow_redirects=False,
            trust_env=False,
            limits=httpx.Limits(
                max_connections=self.connection.max_connections,
                max_keepalive_connections=self.connection.max_keepalive_connections,
            ),
        )

    @asynccontextmanager
    async def session(self):
        """Nested and concurrent runs share the pool until the last user exits."""
        if self._shared_client is None:
            self._shared_client = self._client()
        client = self._shared_client
        self._sessions += 1
        try:
            yield client
        finally:
            self._sessions -= 1
            if self._sessions == 0:
                self._shared_client = None
                await client.aclose()

    @property
    def endpoint(self) -> str:
        suffix = "/responses" if self.connection.api_mode == "responses" else "/chat/completions"
        return self.connection.base_url.rstrip("/") + suffix

    @staticmethod
    def _check_status(response: httpx.Response):
        if response.status_code >= 300:
            status = response.status_code
            code = (
                "authentication"
                if status in (401, 403)
                else "rate_limit"
                if status == 429
                else "upstream"
            )
            raise ProviderError(code, f"model endpoint returned HTTP {status}")

    @staticmethod
    def _parse(body: dict) -> ModelResponse:
        usage = None
        try:
            raw_usage = body.get("usage")
            if raw_usage is not None:
                usage = Usage(int(raw_usage["prompt_tokens"]), int(raw_usage["completion_tokens"]))
            choice = body["choices"][0]
            if choice.get("finish_reason") == "length":
                raise ProviderError(
                    "output_limit", "model response reached its output limit", usage=usage
                )
            if choice.get("finish_reason") == "content_filter":
                raise ProviderError("content_filter", "provider filtered the response", usage=usage)
            message = choice["message"]
            calls = []
            for call in message.get("tool_calls") or []:
                arguments = json.loads(call["function"]["arguments"])
                if not isinstance(arguments, dict) or not call["id"]:
                    raise ValueError("invalid tool call")
                calls.append(ToolCall(call["id"], call["function"]["name"], arguments))
            if usage is None:
                raise ValueError("model response omitted usage")
            return ModelResponse(
                text=message.get("content") or "",
                tool_calls=tuple(calls),
                usage=usage,
                model=body.get("model", "unknown"),
                assistant_message={**deepcopy(message), "role": "assistant"},
            )
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise ProviderError(
                "invalid_response", "model response did not satisfy the chat contract", usage=usage
            ) from exc

    @staticmethod
    def _parse_responses(body: dict) -> ModelResponse:
        usage = None
        try:
            raw_usage = body.get("usage")
            if raw_usage is not None:
                in_tok = raw_usage.get("input_tokens", raw_usage.get("prompt_tokens"))
                out_tok = raw_usage.get("output_tokens", raw_usage.get("completion_tokens"))
                if in_tok is None or out_tok is None:
                    raise ValueError("incomplete usage")
                usage = Usage(int(in_tok), int(out_tok))
            status = body.get("status")
            if status == "failed":
                err = body.get("error")
                msg = (
                    str(err.get("message") or err.get("code") or "model response failed")
                    if isinstance(err, dict)
                    else "model response failed"
                )
                raise ProviderError("upstream", msg, usage=usage)
            if status in {"cancelled", "canceled"}:
                raise ProviderError("upstream", "model response was cancelled", usage=usage)
            if status == "incomplete":
                reason = (body.get("incomplete_details") or {}).get("reason")
                if reason == "max_output_tokens":
                    raise ProviderError(
                        "output_limit", "model response reached its output limit", usage=usage
                    )
                if reason == "content_filter":
                    raise ProviderError("content_filter", "provider filtered the response", usage=usage)
                raise ProviderError(
                    "invalid_response",
                    f"model response ended incomplete ({reason or 'unknown'})",
                    usage=usage,
                )
            if status is not None and status != "completed":
                raise ProviderError(
                    "invalid_response", f"unexpected responses status: {status}", usage=usage
                )
            texts: list[str] = []
            calls: list[ToolCall] = []
            raw_tool_calls: list[dict] = []
            output_items = body.get("output")
            if not isinstance(output_items, list):
                if isinstance(body.get("output_text"), str):
                    output_items = []
                    texts.append(body["output_text"])
                else:
                    raise ValueError("missing output array")
            for item in output_items:
                if not isinstance(item, dict):
                    continue
                kind = item.get("type")
                if kind == "message":
                    for part in item.get("content") or []:
                        if isinstance(part, dict) and part.get("type") in {"output_text", "text"}:
                            texts.append(str(part.get("text") or ""))
                elif kind == "function_call":
                    call_id = str(item.get("call_id") or item.get("id") or "")
                    name = str(item.get("name") or "")
                    raw_args = item.get("arguments", "{}")
                    arguments = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
                    if not isinstance(arguments, dict) or not call_id or not name:
                        raise ValueError("invalid tool call")
                    calls.append(ToolCall(call_id, name, arguments))
                    raw_tool_calls.append(
                        {
                            "id": call_id,
                            "type": "function",
                            "function": {
                                "name": name,
                                "arguments": raw_args
                                if isinstance(raw_args, str)
                                else json.dumps(arguments, ensure_ascii=False),
                            },
                        }
                    )
            if not texts and isinstance(body.get("output_text"), str):
                texts.append(body["output_text"])
            if usage is None:
                raise ValueError("model response omitted usage")
            text = "".join(texts)
            assistant_message: dict = {"role": "assistant", "content": text if text else None}
            if raw_tool_calls:
                assistant_message["tool_calls"] = raw_tool_calls
            return ModelResponse(
                text=text,
                tool_calls=tuple(calls),
                usage=usage,
                model=body.get("model", "unknown"),
                assistant_message=assistant_message,
            )
        except ProviderError:
            raise
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise ProviderError(
                "invalid_response", "model response did not satisfy the responses contract", usage=usage
            ) from exc

    async def complete(self, request: ModelRequest) -> ModelResponse:
        try:
            async with self.session() as client:
                response = await client.post(
                    self.endpoint,
                    json=self._payload(request),
                    headers=self._headers(),
                )
                self._check_status(response)
                body = response.json()
                if self.connection.api_mode == "responses":
                    return self._parse_responses(body)
                return self._parse(body)
        except httpx.TimeoutException as exc:
            raise ProviderError("timeout", "model request timed out") from exc
        except httpx.HTTPError as exc:
            raise ProviderError("network", "model transport failed") from exc
        except (ValueError, TypeError) as exc:
            raise ProviderError("invalid_response", "model response was not valid JSON") from exc

    async def stream(self, request: ModelRequest) -> AsyncIterator[dict]:
        """Yield public text/tool deltas and usage, excluding private reasoning fields."""
        try:
            async with self.session() as client:
                async with client.stream(
                    "POST",
                    self.endpoint,
                    json=self._payload(request, True),
                    headers=self._headers(),
                ) as response:
                    self._check_status(response)
                    if self.connection.api_mode == "responses":
                        async for line in response.aiter_lines():
                            if not line.startswith("data:"):
                                continue
                            data = line[5:].strip()
                            if not data:
                                continue
                            if data == "[DONE]":
                                return
                            body = json.loads(data)
                            etype = body.get("type")
                            if etype == "response.output_text.delta" and body.get("delta"):
                                yield {"type": "text", "text": str(body["delta"])}
                            elif etype == "response.function_call_arguments.delta" and body.get("delta"):
                                yield {
                                    "type": "tool_delta",
                                    "tool_calls": [
                                        {
                                            "id": body.get("item_id") or body.get("call_id") or "",
                                            "arguments_delta": str(body["delta"]),
                                        }
                                    ],
                                }
                            elif etype in {"response.failed", "error"}:
                                err = (body.get("response") or {}).get("error") or body.get("error")
                                msg = (
                                    str(err.get("message") or err.get("code") or "model stream failed")
                                    if isinstance(err, dict)
                                    else "model stream failed"
                                )
                                raise ProviderError("upstream", msg)
                            elif etype in {"response.cancelled", "response.canceled"}:
                                raise ProviderError("upstream", "model stream was cancelled")
                            elif etype == "response.incomplete":
                                reason = ((body.get("response") or {}).get("incomplete_details") or {}).get(
                                    "reason"
                                )
                                if reason == "max_output_tokens":
                                    raise ProviderError(
                                        "output_limit", "model stream reached its output limit"
                                    )
                                if reason == "content_filter":
                                    raise ProviderError(
                                        "content_filter", "provider filtered the response"
                                    )
                                raise ProviderError(
                                    "incomplete_stream",
                                    f"model stream ended incomplete ({reason or 'unknown'})",
                                )
                            elif etype == "response.completed":
                                completed_resp = body.get("response") or {}
                                resp_status = completed_resp.get("status")
                                if resp_status == "failed":
                                    raise ProviderError("upstream", "model stream failed")
                                if resp_status in {"cancelled", "canceled"}:
                                    raise ProviderError("upstream", "model stream was cancelled")
                                if resp_status == "incomplete":
                                    raise ProviderError(
                                        "incomplete_stream", "model stream ended incomplete"
                                    )
                                raw_usage = completed_resp.get("usage")
                                if isinstance(raw_usage, dict):
                                    in_tok = int(
                                        raw_usage.get("input_tokens", raw_usage.get("prompt_tokens", 0))
                                    )
                                    out_tok = int(
                                        raw_usage.get(
                                            "output_tokens", raw_usage.get("completion_tokens", 0)
                                        )
                                    )
                                    total_tok = int(raw_usage.get("total_tokens", in_tok + out_tok))
                                    yield {
                                        "type": "usage",
                                        "usage": {
                                            "prompt_tokens": in_tok,
                                            "completion_tokens": out_tok,
                                            "total_tokens": total_tok,
                                        },
                                    }
                                return
                        raise ProviderError(
                            "incomplete_stream", "model stream ended without a completion marker"
                        )
                    async for line in response.aiter_lines():
                        if not line.startswith("data:"):
                            continue
                        data = line[5:].strip()
                        if data == "[DONE]":
                            return
                        body = json.loads(data)
                        if body.get("usage"):
                            yield {
                                "type": "usage",
                                "usage": {
                                    key: body["usage"].get(key, 0)
                                    for key in (
                                        "prompt_tokens",
                                        "completion_tokens",
                                        "total_tokens",
                                    )
                                },
                            }
                        for choice in body.get("choices", []):
                            if choice.get("finish_reason") == "length":
                                raise ProviderError(
                                    "output_limit", "model stream reached its output limit"
                                )
                            delta = choice.get("delta", {})
                            if delta.get("content"):
                                yield {"type": "text", "text": delta["content"]}
                            if delta.get("tool_calls"):
                                yield {"type": "tool_delta", "tool_calls": delta["tool_calls"]}
                    raise ProviderError(
                        "incomplete_stream", "model stream ended without a completion marker"
                    )
        except ProviderError:
            raise
        except httpx.TimeoutException as exc:
            raise ProviderError("timeout", "model stream timed out") from exc
        except httpx.HTTPError as exc:
            raise ProviderError("network", "model stream transport failed") from exc
        except (ValueError, KeyError, TypeError) as exc:
            raise ProviderError("invalid_response", "model stream contained invalid data") from exc
