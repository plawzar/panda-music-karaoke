"""Run the local HTTP server controlled by the desktop launcher."""

import asyncio
import logging
import os
import threading
from pathlib import Path

import uvicorn

from fastapi import Request, Response

from app import app
from update_release import check_release


class DesktopUpdates:
    def __init__(self, shutdown, origin):
        self.shutdown = shutdown
        self.origin = origin
        self.tabs = set()
        self.requests = 0
        self.check_task = None

    async def track_requests(self, scope, receive, send):
        if scope["type"] != "http":
            await app(scope, receive, send)
            return
        self.requests += 1
        try:
            await app(scope, receive, send)
        finally:
            self.requests -= 1

    async def tab(self, tab_id: str, action: str, request: Request):
        if request.headers.get("origin") != self.origin or request.headers.get("x-panda-studio") != "tab":
            return Response(status_code=403)
        if action == "open":
            self.tabs.add(tab_id)
            if self.check_task is not None:
                self.check_task.cancel()
                self.check_task = None
        elif action == "close":
            if tab_id in self.tabs:
                self.tabs.remove(tab_id)
                if not self.tabs:
                    self.check_task = asyncio.create_task(self.check_when_idle())
        else:
            return Response(status_code=404)
        return Response(status_code=204)

    async def check_when_idle(self):
        # Allow refreshes and the draft save triggered by pagehide to finish.
        await asyncio.sleep(3)
        while self.requests or any(thread.name == "studio-job" for thread in threading.enumerate()):
            await asyncio.sleep(1)
        try:
            version = Path(__file__).with_name("VERSION").read_text().strip()
            update = await asyncio.to_thread(check_release, version)
        except Exception as error:
            logging.getLogger(__name__).info("Could not check for a studio update: %s", error)
            return
        if not update:
            return
        while self.requests or any(thread.name == "studio-job" for thread in threading.enumerate()):
            await asyncio.sleep(1)
        if not self.tabs:
            logging.getLogger(__name__).info("Studio %s is available and will install at the next launch.", update[1])
            self.shutdown()


def main():
    port = int(os.environ.get("PANDA_STUDIO_PORT", "8001"))
    def shutdown():
        server.should_exit = True

    app.state.native_shutdown = shutdown
    app.state.native_origin = f"http://127.0.0.1:{port}"
    updates = DesktopUpdates(shutdown, app.state.native_origin)
    app.add_api_route("/api/studio/tabs/{tab_id}/{action}", updates.tab, methods=["POST"], include_in_schema=False)
    config = uvicorn.Config(updates.track_requests, host="127.0.0.1", port=port,
                            interface="asgi3", log_level="info", access_log=False,
                            timeout_graceful_shutdown=10)
    server = uvicorn.Server(config)
    server.run()


if __name__ == "__main__":
    main()
