"""The processed build in data/processed: integrity, provenance and the rules the
dashboard relies on. These run on the committed outputs, so they also guard edits
made by hand."""
from __future__ import annotations

import csv
import hashlib
import json
import re
from datetime import date, timedelta

import pytest

from conftest import DATA
from pmuy_pipeline.db import DOCS, LoadRefused, check_loadable, read_build
from pmuy_pipeline.manual import canonical

P = DATA / "processed"


def doc(name):
    return json.loads((P / f"{name}.json").read_text(encoding="utf-8"))


def observations():
    with (P / "observations.csv").open(newline="", encoding="utf-8") as fh:
        return list(csv.DictReader(fh))


def test_build_has_no_failed_check_and_meta_agrees():
    v, meta = doc("validation"), doc("meta")
    counts = {s: sum(c["status"] == s for c in v) for s in ("pass", "warn", "fail")}
    assert counts["fail"] == 0
    assert meta["checks"] == counts
    assert meta["observations"] == len(observations())
    assert meta["data_mode"] == "historical"


def test_archived_files_match_their_checksums():
    for s in doc("sources"):
        path = DATA / s["local_path"]
        assert path.exists(), s["id"]
        assert hashlib.sha256(path.read_bytes()).hexdigest() == s["sha256"], s["id"]


def test_every_value_cites_a_registered_source():
    ids = {s["id"] for s in doc("sources")}
    cited = {o["source_id"] for o in observations()}
    cited |= {e["source_id"] for e in doc("timeline")} | {b["source_id"] for b in doc("budget")}
    refills, prices = doc("refills"), doc("prices")
    cited |= {r["source_id"] for r in refills["national"] + refills["state"]}
    cited |= {r["source_id"] for r in prices["revisions"] + prices["subsidy_regimes"]}
    cited |= {k["source_id"] for k in doc("national")["kpis"] if k.get("source_id")}
    cited |= {sid for i in doc("indicators") for sid in i["source_ids"]}
    assert cited - ids == set()


def test_sources_document_what_they_cover():
    for s in doc("sources"):
        assert s["title"] and s["publisher"] and (s["url"] or s["landing_page"]), s["id"]
        assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", s["retrieved_on"]), s["id"]
        assert s["geographic_coverage"] and s["methodology"], s["id"]
        assert isinstance(s["limitations"], list), s["id"]


def test_every_timeline_event_is_quoted():
    assert all(e["quote"] and re.fullmatch(r"\d{4}-\d{2}-\d{2}", e["date"]) for e in doc("timeline"))


def test_no_binary_rounding_artefacts():
    """e.g. 311.9 lakh * 1e5 printed as 31189999.999999996."""
    bad = [o for o in observations() if re.search(r"\.\d*(?:99999|00000)\d", o["value"])]
    assert bad == []


def test_subsidy_regimes_are_contiguous_and_do_not_overlap():
    regimes = sorted(doc("prices")["subsidy_regimes"], key=lambda r: r["effective_from"])
    for a, b in zip(regimes, regimes[1:]):
        assert a["effective_to"], a
        assert date.fromisoformat(a["effective_to"]) + timedelta(days=1) == date.fromisoformat(b["effective_from"])
    assert regimes[-1]["effective_to"] is None  # the regime in force


def test_refill_series_are_canonical_full_years():
    r = doc("refills")
    for metric, series in r["series"].items():
        assert series == canonical(r["national"], metric)
        assert all(not x.get("partial") for x in series)
        assert len({x["fiscal_year"] for x in series}) == len(series)


def test_connections_are_not_presented_as_active_users():
    ind = {i["id"]: i for i in doc("indicators")}
    conn = ind["pmuy_connections"]
    assert "cumulative" in conn["label"].lower()
    assert any("not evidence" in c.lower() for c in conn["caveats"])
    assert conn["direction"] == "neutral"  # never ranked as performance
    assert "active_domestic_customers" in ind and ind["active_domestic_customers"]["id"] != conn["id"]


def test_calculated_indicators_state_their_formula():
    assert all(i["formula"] for i in doc("indicators") if i["kind"] in ("calculated", "composite"))


def test_budget_estimates_stay_separate_and_nil_stays_nil():
    b = doc("budget")
    assert {x["estimate_type"] for x in b} == {"BE", "RE", "Actual"}
    keys = [(x["series"], x["fiscal_year"], x["estimate_type"]) for x in b]
    assert len(keys) == len(set(keys))
    nil = [x for x in b if x["amount_rs_crore"] is None]
    assert [(x["series"], x["fiscal_year"], x["estimate_type"]) for x in nil] == [("PMUY", "2021-22", "BE")]
    assert "'...'" in nil[0]["notes"]


def test_build_is_loadable_and_a_failed_one_is_not():
    docs, shas = read_build(DATA)
    assert set(docs) == set(DOCS) and all(re.fullmatch(r"[0-9a-f]{64}", s) for s in shas.values())
    check_loadable(docs)
    broken = {**docs, "validation": docs["validation"] + [{"id": "x", "status": "fail"}]}
    with pytest.raises(LoadRefused, match="1 failed validation check"):
        check_loadable(broken)
