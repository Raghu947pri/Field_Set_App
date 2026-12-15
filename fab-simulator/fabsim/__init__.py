"""fabsim - semiconductor fab digital-twin simulation core.

The package is engine-agnostic: it owns the authoritative factory state (layout,
equipment, lots, MES, AMHS, utilities, KPIs) and exposes it through a Python API,
a REST/WebSocket service (``fabsim.api``) and optional PostgreSQL persistence.
Visual clients (the bundled web client, a future Unreal Engine client) only render
what this core publishes.
"""

__version__ = "0.2.0"
TELEMETRY_SCHEMA_VERSION = 1
