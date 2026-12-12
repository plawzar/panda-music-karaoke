import asyncio
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, Mock, patch

from fastapi import WebSocketDisconnect

from studio_server import DesktopSession


class DesktopSessionTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.shutdown = Mock()
        self.session = DesktopSession(self.shutdown, "http://127.0.0.1:8001")
        self.addAsyncCleanup(self.cancel_timer)

    async def cancel_timer(self):
        task = self.session.idle_task
        if task is not None:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    def connect(self, origin="http://127.0.0.1:8001"):
        closed = asyncio.Event()
        socket = Mock(headers={"origin": origin})
        socket.accept = AsyncMock()
        socket.close = AsyncMock()

        async def receive():
            await closed.wait()
            raise WebSocketDisconnect()

        socket.receive_text = receive
        task = asyncio.create_task(self.session.tab(socket))
        async def disconnect():
            closed.set()
            await task

        self.addAsyncCleanup(disconnect)
        return closed, task, socket

    async def test_only_last_tab_stops_a_session(self):
        with patch("studio_server.TAB_CLOSE_GRACE", 0):
            first, first_task, _ = self.connect()
            second, second_task, _ = self.connect("http://localhost:8001")
            await asyncio.sleep(0)
            first.set()
            await first_task
            self.shutdown.assert_not_called()
            self.assertIsNone(self.session.idle_task)
            second.set()
            await second_task
            await self.session.idle_task
        self.shutdown.assert_called_once()

    async def test_reopened_tab_cancels_pending_shutdown(self):
        first, first_task, _ = self.connect()
        await asyncio.sleep(0)
        first.set()
        await first_task
        pending = self.session.idle_task
        self.connect()
        with self.assertRaises(asyncio.CancelledError):
            await pending
        self.shutdown.assert_not_called()

    async def test_waits_for_current_requests_and_worker_jobs(self):
        self.session.requests = 1
        job = Mock(name="worker")
        job.name = "studio-job"
        with patch("studio_server.threading.enumerate", return_value=[job]) as threads:
            self.session.start_idle_timer(0)
            await asyncio.sleep(.01)
            self.shutdown.assert_not_called()
            self.session.requests = 0
            await asyncio.sleep(.3)
            self.shutdown.assert_not_called()
            threads.return_value = []
            await asyncio.wait_for(self.session.idle_task, timeout=1)
        self.shutdown.assert_called_once()

    async def test_rejects_another_site(self):
        _, task, socket = self.connect("https://example.com")
        await task
        socket.accept.assert_not_called()
        socket.close.assert_awaited_once_with(code=1008)
        self.assertFalse(self.session.tabs)

    async def test_exits_if_the_browser_never_connects(self):
        self.session.start_idle_timer(0)
        await self.session.idle_task
        self.shutdown.assert_called_once()
