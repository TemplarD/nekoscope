"""Entry point: `nekoscope` console script / `python -m nekoscope.main`."""

from __future__ import annotations

import uvicorn

from . import config
from .api import create_app
from .settings import get_store

app = create_app()


def main() -> None:
    server = get_store().current().server
    uvicorn.run(app, host=server.host, port=server.port, log_level=config.LOG_LEVEL)


if __name__ == "__main__":
    main()
