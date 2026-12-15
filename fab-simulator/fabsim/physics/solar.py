"""Approximate solar position for the day/night lighting cycle.

Declination after Cooper (1969) (SOLAR_DECLINATION):
    delta = 23.45 deg * sin(360/365 * (284 + n))
Hour angle H = 15 deg/h * (solar_hour - 12). Elevation and azimuth (from north,
clockwise) follow from spherical trigonometry. Accuracy is about a degree, which
is ample for lighting (SIMPLIFIED: no equation-of-time or refraction).
"""

from __future__ import annotations

import math


def solar_position(day_of_year: int, solar_hour: float, latitude_deg: float) -> tuple[float, float]:
    decl = math.radians(23.45 * math.sin(math.radians(360.0 / 365.0 * (284 + day_of_year))))
    lat = math.radians(latitude_deg)
    hour_angle = math.radians(15.0 * (solar_hour - 12.0))
    sin_el = math.sin(lat) * math.sin(decl) + math.cos(lat) * math.cos(decl) * math.cos(hour_angle)
    sin_el = max(-1.0, min(1.0, sin_el))
    el = math.asin(sin_el)
    cos_el = max(math.cos(el), 1e-9)
    sin_az = -math.cos(decl) * math.sin(hour_angle) / cos_el
    cos_az = (math.sin(decl) - sin_el * math.sin(lat)) / (cos_el * math.cos(lat))
    az = math.degrees(math.atan2(sin_az, cos_az)) % 360.0
    return math.degrees(el), az
