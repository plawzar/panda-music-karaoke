"""Run the local HTTP server controlled by the desktop launcher."""

import os

import uvicorn

from app import app


def main():
    port = int(os.environ.get("PANDA_STUDIO_PORT", "8001"))
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="info",
                            access_log=False, timeout_graceful_shutdown=10)
    server = uvicorn.Server(config)

    def shutdown():
        server.should_exit = True

    app.state.native_shutdown = shutdown
    app.state.native_origin = f"http://127.0.0.1:{port}"
    server.run()


if __name__ == "__main__":
    main()
