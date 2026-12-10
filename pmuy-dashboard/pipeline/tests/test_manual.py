"""Transcribed (manual) data: the rules that keep it tied to the archived documents."""
from __future__ import annotations

import shutil

import pandas as pd
import pytest

from conftest import DATA
from pmuy_pipeline import manual
from pmuy_pipeline.manual import _num, _pmuy_column_problem, canonical, contains_quote, load_all, validate_all

needs_pdftotext = pytest.mark.skipif(not shutil.which("pdftotext"), reason="poppler-utils (pdftotext) not installed")


def row(fy, value, published, partial=None, metric="pmuy_pcc"):
    return {"metric": metric, "fiscal_year": fy, "value": value, "published_on": published, "partial": partial}


def test_canonical_keeps_the_latest_full_year_figure():
    rows = [row("2021-22", 3.66, "2022-03-21", partial="yes"),  # Apr-Feb only: never canonical
            row("2021-22", 3.68, "2022-07-21"),
            row("2021-22", 3.71, "2023-02-08"),                  # later revision wins
            row("2020-21", 4.39, "2021-12-06"),
            row("2019-20", None, "2020-09-14"),                  # no value: ignored
            row(None, 24.0, "2019-02-06"),                       # not a fiscal-year figure
            row("2022-23", 99.0, "2024-01-01", metric="other")]
    got = canonical(rows, "pmuy_pcc")
    assert [(r["fiscal_year"], r["value"]) for r in got] == [("2020-21", 4.39), ("2021-22", 3.71)]


def test_canonical_never_promotes_a_partial_year():
    assert canonical([row("2025-26", 2.1, "2025-12-01", partial="yes")], "pmuy_pcc") == []


@pytest.mark.parametrize("text, value", [("1,234.50", 1234.5), ("0.01", 0.01), ("...", None), ("", None),
                                         ("-", None), ("n/a", None)])
def test_num(text, value):
    assert _num(text) == value


def test_contains_quote_ignores_only_case_whitespace_and_typography(tmp_path):
    page = tmp_path / "release.html"
    page.write_text("<html><body><p>Average refill consumption of PMUY beneficiaries for the year 2019-20 was "
                    "3.01 cylinder of 14.2 kg.</p><script>var x = 'not text';</script>"
                    "<p>Rs.&nbsp;300 per cylinder – up to 12 refills</p></body></html>", encoding="utf-8")
    assert contains_quote(str(page), "average refill consumption of PMUY  beneficiaries\nfor the year 2019-20 was 3.01")
    assert contains_quote(str(page), "for the year 2019-20 ... Rs. 300 per cylinder - up to 12 refills")
    assert not contains_quote(str(page), "for the year 2019-20 was 3.10")      # a changed digit
    assert not contains_quote(str(page), "for the year 2019-20 ... 13 refills")  # every excerpt must occur
    assert not contains_quote(str(page), "not text")                            # scripts are not page text
    assert not contains_quote(str(tmp_path / "missing.html"), "anything")


@pytest.fixture(scope="module")
def manual_data():
    return load_all(DATA / "manual")


@needs_pdftotext
def test_every_manual_check_passes_on_the_archived_documents(manual_data):
    checks = validate_all(manual_data)
    assert checks and [c["id"] for c in checks if not c["ok"]] == []


@needs_pdftotext
def test_an_altered_quote_is_caught(manual_data):
    m = dict(manual_data)
    ns = m["national_stats"].copy()
    i = ns.index[ns["metric"] == "pmuy_pcc"][0]
    ns.loc[i, "quote"] = ns.loc[i, "quote"].replace("3.01", "3.11")
    m["national_stats"] = ns
    failed = {c["id"] for c in validate_all(m) if not c["ok"]}
    assert "manual.national_stats.quotes" in failed


def _pmuy(manual_data, fy, est):
    b = manual_data["budget_lines"]
    r = b[(b["series"] == "PMUY") & (b["fiscal_year"] == fy) & (b["estimate_type"] == est)]
    assert len(r) == 1
    return r.iloc[0].to_dict()


def _path(manual_data, source_id):
    return manual._source_paths(manual_data)[source_id]


@needs_pdftotext
def test_nil_budget_entry_is_read_from_its_own_column(manual_data):
    nil = _pmuy(manual_data, "2021-22", "BE")       # printed "..." in the Budget 2022-23 document
    path = _path(manual_data, nil["source_id"])
    assert nil["amount_rs_crore"] == "..." and _num(nil["amount_rs_crore"]) is None
    assert _pmuy_column_problem(nil, path) is None
    assert "printed 1618.00" in _pmuy_column_problem({**nil, "estimate_type": "RE"} | {"amount_rs_crore": "..."}, path)
    assert _pmuy_column_problem({**nil, "amount_rs_crore": "0.00"}, path) == "printed ..., transcribed 0.00"


@needs_pdftotext
def test_budget_amount_in_the_wrong_column_is_caught(manual_data):
    be = _pmuy(manual_data, "2024-25", "BE")        # 9,094.00 crore
    path = _path(manual_data, be["source_id"])
    assert _pmuy_column_problem(be, path) is None
    # The revised estimate on the same line (12,700.00) must not pass for the budget estimate.
    assert _pmuy_column_problem({**be, "amount_rs_crore": "12700.00"}, path) == "printed 9094.00, transcribed 12700.00"
    assert "not a column" in _pmuy_column_problem({**be, "fiscal_year": "2019-20"}, path)


def test_nil_check_needs_the_printed_name(manual_data):
    """A '...' entry is accepted only when the row names the printed line it was read from."""
    nil = manual_data["budget_lines"].query("series == 'PMUY' and amount_rs_crore == '...'")
    assert len(nil) == 1 and "printed name 'LPG Connection to Poor Households'" in nil.iloc[0]["notes"]
    m = dict(manual_data)
    m["budget_lines"] = pd.DataFrame([{**nil.iloc[0].to_dict(), "notes": "nil"}])
    for key in ("timeline", "national_stats", "subsidy_regimes", "state_refills"):
        m[key] = pd.DataFrame()
    check = next(c for c in validate_all(m) if c["id"] == "manual.budget_lines.values")
    assert not check["ok"]
