"""Canonical master list of India's 36 States/UTs and name normalisation.

Codes are the ISO 3166-2:IN subdivision suffixes (``IN-UP`` -> ``UP``). Regions follow
the five-region grouping used by PPAC/PSU oil marketing companies in the LPG Profile
reports (North, North-East, East, West, South), so regional sub-totals published by
PPAC can be re-derived and validated.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass


@dataclass(frozen=True)
class State:
    code: str
    name: str
    kind: str  # "State" | "UT"
    region: str  # PPAC/OMC region
    aliases: tuple[str, ...] = ()


STATES: tuple[State, ...] = (
    State("AN", "Andaman and Nicobar Islands", "UT", "East", ("Andaman & Nicobar Islands", "Andaman & Nicobar", "A & N Islands", "A&N Islands")),
    State("AP", "Andhra Pradesh", "State", "South"),
    State("AR", "Arunachal Pradesh", "State", "North-East"),
    State("AS", "Assam", "State", "North-East"),
    State("BR", "Bihar", "State", "East"),
    State("CH", "Chandigarh", "UT", "North"),
    State("CT", "Chhattisgarh", "State", "West", ("Chhatisgarh", "Chattisgarh")),
    State("DH", "Dadra and Nagar Haveli and Daman and Diu", "UT", "West", (
        "Dadra & Nagar Haveli and Daman & Diu", "Dadra & Nagar Haveli & Daman & Diu",
        "Dadra & Nagar Haveli", "Dadra and Nagar Haveli", "Dadra Nagar-Haveli Daman & Diu",
        "DNH & DD", "DNH and DD", "Daman & Diu", "Daman and Diu",
    )),
    State("DL", "Delhi", "UT", "North", ("NCT of Delhi", "National Capital Territory of Delhi")),
    State("GA", "Goa", "State", "West"),
    State("GJ", "Gujarat", "State", "West"),
    State("HR", "Haryana", "State", "North"),
    State("HP", "Himachal Pradesh", "State", "North"),
    State("JK", "Jammu and Kashmir", "UT", "North", ("Jammu & Kashmir", "J&K", "UT of Jammu and Kashmir", "UT of Jammu & Kashmir")),
    State("JH", "Jharkhand", "State", "East"),
    State("KA", "Karnataka", "State", "South"),
    State("KL", "Kerala", "State", "South", ("Keralam",)),
    State("LA", "Ladakh", "UT", "North"),
    State("LD", "Lakshadweep", "UT", "South", ("Lakshwadeep", "Lakshdweep")),
    State("MP", "Madhya Pradesh", "State", "West"),
    State("MH", "Maharashtra", "State", "West"),
    State("MN", "Manipur", "State", "North-East"),
    State("ML", "Meghalaya", "State", "North-East"),
    State("MZ", "Mizoram", "State", "North-East"),
    State("NL", "Nagaland", "State", "North-East"),
    State("OD", "Odisha", "State", "East", ("Orissa",)),
    State("PY", "Puducherry", "UT", "South", ("Pondicherry",)),
    State("PB", "Punjab", "State", "North"),
    State("RJ", "Rajasthan", "State", "North"),
    State("SK", "Sikkim", "State", "North-East"),
    State("TN", "Tamil Nadu", "State", "South", ("Tamilnadu",)),
    State("TG", "Telangana", "State", "South"),
    State("TR", "Tripura", "State", "North-East"),
    State("UP", "Uttar Pradesh", "State", "North"),
    State("UT", "Uttarakhand", "State", "North", ("Uttaranchal",)),
    State("WB", "West Bengal", "State", "East"),
)

REGIONS = ("North", "North-East", "East", "West", "South")

BY_CODE = {s.code: s for s in STATES}


def _key(name: str) -> str:
    """Normalise a name for matching: strip accents, case, punctuation, '&'->'and'."""
    s = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode()
    s = s.lower().replace("&", " and ")
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


_LOOKUP: dict[str, str] = {}
for _s in STATES:
    for _n in (_s.name, *_s.aliases, _s.code):
        _LOOKUP[_key(_n)] = _s.code


class UnknownStateError(KeyError):
    pass


def state_code(name: str) -> str:
    """Map any published spelling of a State/UT name to its canonical code."""
    k = _key(name)
    if k in _LOOKUP:
        return _LOOKUP[k]
    # Long names are sometimes wrapped onto two lines in PDF tables, leaving a truncated
    # first line such as "Dadra & Nagar Haveli & Daman &".
    if k.startswith("dadra") or k.startswith("daman"):
        return "DH"
    if k.startswith("andaman"):
        return "AN"
    raise UnknownStateError(name)


def is_aggregate_row(name: str) -> bool:
    """True for sub-total / total rows in published tables."""
    k = _key(name)
    return k.startswith("sub total") or k.startswith("subtotal") or k in {
        "all india", "total", "grand total", "india",
    }
