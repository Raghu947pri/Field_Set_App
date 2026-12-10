"""Print the source registry (data/processed/sources.json) as a Markdown table, for
docs/DATA_SOURCES.md. Usage: python -I pipeline/scripts/source_table.py data/processed/sources.json"""
from __future__ import annotations

import json
import sys


def cell(v) -> str:
    return "" if v in (None, "") else str(v).replace("|", "\\|").replace("\n", " ")


def main(path: str) -> None:
    sources = sorted(json.load(open(path, encoding="utf-8")), key=lambda s: (s["publisher"], s["id"]))
    print("| id | title | publisher | period / as on | published | retrieved | status | link |")
    print("|---|---|---|---|---|---|---|---|")
    for s in sources:
        when = " / ".join(x for x in (cell(s.get("reporting_period")), cell(s.get("as_on"))) if x)
        link = s.get("url") or s.get("landing_page")
        print(f"| `{s['id']}` | {cell(s['title'])} | {cell(s['publisher'])} | {when} | {cell(s.get('published_on'))}"
              f" | {cell(s.get('retrieved_on'))} | {cell(s.get('status'))} | [{s.get('file_format', 'link')}]({link}) |")


if __name__ == "__main__":
    main(sys.argv[1])
