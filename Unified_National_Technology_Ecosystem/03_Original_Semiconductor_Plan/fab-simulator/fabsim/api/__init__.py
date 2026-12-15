"""REST + WebSocket service exposing the digital twin."""

from .app import create_app

__all__ = ["create_app"]
