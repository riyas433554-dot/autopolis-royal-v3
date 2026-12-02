import os
import time
from urllib.parse import urlparse

import requests


class DurableQueueClient:
    def __init__(self, api_url=None, token=None, http=requests, feature_enabled=None):
        if api_url is None:
            base_url = os.getenv("AUTOPOLIS_PUBLIC_URL", "").strip().rstrip("/")
            api_url = base_url + "/api/video-render-queue" if base_url else ""
        self.api_url = str(api_url).strip().rstrip("/")
        self.token = str(token if token is not None else os.getenv("VIDEO_RENDERER_TOKEN", "")).strip()
        self.http = http
        self.feature_enabled = (
            str(os.getenv('VIDEO_RENDER_PGMQ_ENABLED', '')).strip().lower() == 'true'
            if feature_enabled is None else bool(feature_enabled)
        )

    @property
    def enabled(self):
        if not self.feature_enabled or not self.api_url or not self.token:
            return False
        try:
            parsed = urlparse(self.api_url)
        except ValueError:
            return False
        local_http = parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1"}
        return bool(parsed.netloc and (parsed.scheme == "https" or local_http))

    def _request(self, action, **payload):
        if not self.enabled:
            raise RuntimeError("Durable render queue is not configured")
        request = {
            "headers": {
                "authorization": "Bearer " + self.token,
                "content-type": "application/json",
            },
            "json": {"action": action, **payload},
            "timeout": 30,
        }
        response = None
        for attempt in range(3):
            try:
                response = self.http.post(self.api_url, **request)
                break
            except requests.exceptions.RequestException:
                if attempt == 2:
                    raise
                # Render's public TLS edge can occasionally close a connection
                # before a response is read. Retry the queue poll so one
                # transient EOF does not stall the worker's durable queue loop.
                time.sleep(0.25 * (2 ** attempt)
                )
        if not response.ok:
            raise RuntimeError(f"Durable render queue returned HTTP {response.status_code}")
        body = response.json()
        if not isinstance(body, dict) or body.get("ok") is not True:
            raise RuntimeError("Durable render queue returned an invalid response")
        return body

    def claim(self):
        body = self._request("claim")
        message = body.get("message")
        if message is None:
            return None
        if (
            not isinstance(message, dict)
            or not isinstance(message.get("msg_id"), int)
            or message["msg_id"] <= 0
            or not isinstance(message.get("message"), dict)
        ):
            raise RuntimeError("Durable render queue returned an invalid queue message")
        return message

    def heartbeat(self, message_id):
        body = self._request("heartbeat", message_id=int(message_id))
        return body.get("extended") is True

    def ack(self, message_id):
        body = self._request("ack", message_id=int(message_id))
        return body.get("acknowledged") is True
