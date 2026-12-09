"""Entry point: `nekoscope` console script / `python -m nekoscope.main`."""

from __future__ import annotations

import uvicorn

from . import config
from .api import create_app

app = create_app()


def main() -> None:
    uvicorn.run(app, host=config.HOST, port=config.PORT, log_level=config.LOG_LEVEL)


if __name__ == "__main__":
    main()
