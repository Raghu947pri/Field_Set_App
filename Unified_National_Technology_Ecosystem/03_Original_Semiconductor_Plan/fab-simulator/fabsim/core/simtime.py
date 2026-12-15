"""Simulation clock helpers: sim seconds <-> calendar time, sun position."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from ..physics.solar import solar_position


class SimClock:
    """Maps simulation seconds (float, from 0) onto a calendar epoch (UTC).

    The fictional site keeps solar time equal to UTC so that noon is at 12:00 in
    the UI; this is a deliberate simplification for the day/night cycle.
    """

    def __init__(self, epoch_iso: str, latitude_deg: float) -> None:
        self.epoch = datetime.fromisoformat(epoch_iso.replace("Z", "+00:00")).astimezone(timezone.utc)
        self.latitude_deg = latitude_deg

    def datetime(self, sim_s: float) -> datetime:
        return self.epoch + timedelta(seconds=sim_s)

    def iso(self, sim_s: float) -> str:
        return self.datetime(sim_s).strftime("%Y-%m-%dT%H:%M:%SZ")

    def hour_of_day(self, sim_s: float) -> float:
        dt = self.datetime(sim_s)
        return dt.hour + dt.minute / 60.0 + dt.second / 3600.0

    def day_of_year(self, sim_s: float) -> int:
        return self.datetime(sim_s).timetuple().tm_yday

    def sun(self, sim_s: float) -> dict[str, float]:
        elev, azim = solar_position(self.day_of_year(sim_s), self.hour_of_day(sim_s), self.latitude_deg)
        return {"elevation_deg": round(elev, 2), "azimuth_deg": round(azim, 2)}
