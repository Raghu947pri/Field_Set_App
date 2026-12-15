"""Optional PostgreSQL persistence of master data and telemetry."""

from .recorder import PostgresRecorder

__all__ = ["PostgresRecorder"]
