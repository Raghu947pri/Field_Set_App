"""Validation rules. Every check is recorded (pass / warn / fail) in validation.json and
in the audit log, so the dashboard can show users how the data was checked."""
from __future__ import annotations

from dataclasses import asdict, dataclass

import pandas as pd

from .states import BY_CODE, REGIONS


# States/UTs that a published table genuinely does not list (not a parsing problem).
KNOWN_GAPS: dict[tuple[str, str], str] = {
    ("ppac_lpg_profile_h1.waiting_list", "LA"): "Ladakh is not listed in PPAC Table 10 (LPG waiting list)",
}


@dataclass
class Check:
    id: str
    dataset: str
    description: str
    status: str  # pass | warn | fail
    details: str

    def to_dict(self) -> dict:
        return asdict(self)


class Validator:
    def __init__(self) -> None:
        self.checks: list[Check] = []

    def add(self, id: str, dataset: str, description: str, ok: bool, details: str, warn_only: bool = False) -> None:
        status = "pass" if ok else ("warn" if warn_only else "fail")
        self.checks.append(Check(id, dataset, description, status, details))

    @property
    def failures(self) -> list[Check]:
        return [c for c in self.checks if c.status == "fail"]

    # ------------------------------------------------------------------ generic rules
    def state_coverage(self, dataset: str, df: pd.DataFrame) -> None:
        codes = set(df.loc[~df["is_aggregate"], "state_code"].dropna())
        missing = sorted(set(BY_CODE) - codes)
        unexplained = [c for c in missing if (dataset, c) not in KNOWN_GAPS]
        details = "36/36 present"
        if missing:
            details = "missing: " + ", ".join(f"{c} ({KNOWN_GAPS.get((dataset, c), 'unexplained')})" for c in missing)
        self.add(f"{dataset}.coverage", dataset, "All 36 States/UTs present", not missing, details,
                 warn_only=not unexplained)

    def totals(self, dataset: str, df: pd.DataFrame, col: str, tol: float) -> None:
        states = df[~df["is_aggregate"]]
        total_row = df[df["row_label"].str.replace(" ", "").str.lower().isin({"allindia", "grandtotal", "total"})]
        if total_row.empty:
            self.add(f"{dataset}.{col}.total", dataset, f"Sum of States equals published total ({col})", False, "no total row")
            return
        published = float(total_row[col].iloc[0])
        computed = float(states[col].sum())
        diff = computed - published
        self.add(f"{dataset}.{col}.total", dataset, f"Sum of States equals published All-India total ({col})",
                 abs(diff) <= tol, f"sum={computed:,.2f} published={published:,.2f} diff={diff:,.2f} (tolerance {tol})",
                 warn_only=abs(diff) <= max(tol * 10, 1))

    def region_subtotals(self, dataset: str, df: pd.DataFrame, col: str, tol: float) -> None:
        states = df[~df["is_aggregate"]].copy()
        states["region"] = states["state_code"].map(lambda c: BY_CODE[c].region)
        sums = states.groupby("region")[col].sum()
        bad = []
        for _, row in df[df["is_aggregate"]].iterrows():
            label = row["row_label"].lower().replace("-", " ")
            region = next((r for r in REGIONS if label.endswith(r.lower().replace("-", " "))), None)
            if region is None:
                continue
            if abs(sums.get(region, 0) - row[col]) > tol:
                bad.append(f"{region}: sum={sums.get(region, 0):,.2f} published={row[col]:,.2f}")
        self.add(f"{dataset}.{col}.regions", dataset, f"Regional sub-totals reproduce from States ({col})", not bad,
                 "; ".join(bad) if bad else "all regional sub-totals match")

    def non_negative(self, dataset: str, df: pd.DataFrame, cols: list[str]) -> None:
        neg = {c: int((df[c] < 0).sum()) for c in cols if c in df}
        self.add(f"{dataset}.nonneg", dataset, "No negative values", not any(neg.values()), str(neg))

    def cross_source(self, id: str, description: str, a_label: str, a: float, b_label: str, b: float, rel_tol: float) -> None:
        rel = abs(a - b) / max(abs(b), 1)
        self.add(id, "cross-source", description, rel <= rel_tol,
                 f"{a_label}={a:,.0f}; {b_label}={b:,.0f}; difference={a - b:+,.0f} ({rel:.4%}); tolerance {rel_tol:.2%}",
                 warn_only=True)
