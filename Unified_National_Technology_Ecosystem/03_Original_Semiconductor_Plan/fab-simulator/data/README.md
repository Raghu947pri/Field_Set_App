# Master data

These JSON files are the single source of truth for the simulation, the 3D clients and the generated
drawings. Edit them, then run `python -m fabsim validate` and `python -m pytest`.

| File | Content |
|------|---------|
| `campus_layout.json` | Site, buildings and yards, roads, bridges, pipe racks, tanks, outdoor equipment |
| `fab_layout.json` | AMHS parameters, cleanroom and back-end zones (ISO class, FFU coverage, hosted tool groups), airlocks, cleanroom design values |
| `process_flow.json` | The 18 stages, products, lot parameters, module templates and the flow |
| `equipment.json` | Equipment types: time model, process parameters, footprint, power, reliability, consumption, quality, cost |
| `utilities.json` | Electrical, cooling, HVAC, UPW, water, gases, chemicals, costs |
| `references.json` | Bibliography for REAL parameters (`checked` = cross-checked while preparing this release) |
| `scenario.json` | Run settings: seed, epoch, start rate, tool sizing targets, dispatch rule, warm-up, telemetry |

## Conventions

* **Numbers are provenance tuples:** `[value, unit, code, reference_id?, note?]` with code
  `R` REAL, `E` ESTIMATED, `S` SIMPLIFIED, `F` FICTIONAL. A REAL value must cite a `references.json` id.
* **Coordinates:** metres; x = east, y = north, z = up; origin at the site's south-west corner;
  rectangles are `[x0, y0, x1, y1]`.
* **Templates** in `process_flow.json`: `"$name"` keeps the variable's type, while `"LITHO-$layer"`
  is string-substituted. Multilayer iterations may use a `:V` suffix to expand a module with `via_vars`.
* Run `python tools/format_json.py data/*.json` to keep the compact formatting.
