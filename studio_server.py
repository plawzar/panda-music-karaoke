"""Run the local HTTP server controlled by the desktop launcher."""

import asyncio
import logging
import os
import threading
from contextlib import suppress

import uvicorn
from fastapi import WebSocket, WebSocketDisconnect

from app import app
from lyrics_tools import stop_editor_model

STARTUP_GRACE = 90
TAB_CLOSE_GRACE = 4


class DesktopSession:
    def __init__(self, shutdown, origin):
        self.shutdown = shutdown
        self.origin = origin
        self.browser_origins = {origin, origin.replace("127.0.0.1", "localhost")}
        self.tabs = set()
        self.requests = 0
        self.idle_task = None
        self.stopping = False

    async def track_requests(self, scope, receive, send):
        if scope["type"] == "lifespan":
            try:
                await app(scope, receive, send)
            finally:
                stop_editor_model()
            return
        if scope["type"] != "http":
            await app(scope, receive, send)
            return
        self.requests += 1
        try:
            await app(scope, receive, send)
        finally:
            self.requests -= 1

    def start_idle_timer(self, grace):
        self.idle_task = asyncio.create_task(self.stop_when_idle(grace))

    async def tab(self, socket: WebSocket):
        if socket.headers.get("origin") not in self.browser_origins or self.stopping:
            await socket.close(code=1008)
            return
        if self.idle_task is not None:
            self.idle_task.cancel()
            self.idle_task = None
        self.tabs.add(socket)
        try:
            await socket.accept()
            while True:
                await socket.receive_text()
        except WebSocketDisconnect:
            pass
        finally:
            self.tabs.remove(socket)
            if not self.tabs and not self.stopping:
                self.start_idle_timer(TAB_CLOSE_GRACE)

    async def stop_when_idle(self, grace):
        # A reload or another Studio window can reconnect before shutdown.
        await asyncio.sleep(grace)
        while self.requests or any(thread.name == "studio-job" for thread in threading.enumerate()):
            await asyncio.sleep(.25)
        self.stop()

    def stop(self):
        self.stopping = True
        self.shutdown()


async def serve(port, launcher_pid):
    session = DesktopSession(lambda: setattr(server, "should_exit", True), f"http://127.0.0.1:{port}")
    app.state.native_shutdown = session.stop
    app.state.native_origin = session.origin
    app.add_api_websocket_route("/api/studio/session", session.tab)
    config = uvicorn.Config(session.track_requests, host="127.0.0.1", port=port, interface="asgi3",
                            ws="websockets", ws_ping_interval=15, ws_ping_timeout=30,
                            log_level="info", access_log=False, timeout_graceful_shutdown=10)
    server = uvicorn.Server(config)

    async def watch_launcher():
        while os.getppid() == launcher_pid:
            await asyncio.sleep(1)
        logging.getLogger(__name__).info("Studio launcher exited. Stopping its server.")
        session.stop()

    watchdog = asyncio.create_task(watch_launcher()) if launcher_pid else None
    session.start_idle_timer(STARTUP_GRACE)
    try:
        await server.serve()
    finally:
        for task in (watchdog, session.idle_task):
            if task is not None:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
        stop_editor_model()


if __name__ == "__main__":
    asyncio.run(serve(int(os.environ.get("PANDA_STUDIO_PORT", "8001")),
                      int(os.environ.get("PANDA_STUDIO_LAUNCHER_PID", "0"))))
