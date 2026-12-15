# Original brief of the Semiconductor Manufacturing Complex plan (verbatim)

> **Do not edit.** These are the exact messages you typed to the Claude Code session that produced this plan, copied from that session's record. Together with the code and documents in this folder they define the plan's complete original scope. `<escape>` tags around list numbers are how the app stored the text; they are kept as stored.

| Item | Value |
|------|-------|
| Session | "Semiconductor fabrication simulator" (`session_01F54mbixZfnaKzpHHWjw3Uc`) |
| Retrieved | 2026-12-15, 11:24–11:41 UTC, with the Claude Code session-events API (read only) |
| Human messages | 4 (system notices and tool output excluded) |

## Message 1 · 2026-12-15T01:18:11.552836Z · 8758 characters · SHA-256 `d229dc3456380ce9…`

````text
PROJECT: SEMICONDUCTOR FABRICATION MEGA-FACTORY SIMULATOR

1. Project Vision

Develop a large-scale, highly detailed, interactive 3D simulation of a modern semiconductor fabrication facility (Semiconductor Fab).

The project must operate at an industrial engineering and scientific visualization level.

The ambition is to create a virtual semiconductor manufacturing complex comparable in scale and technical depth to a real-world advanced semiconductor fabrication plant.

This is not a simple factory-building game. It is an engineering-grade digital twin and industrial process simulator.

The simulation must allow users to explore the entire facility, understand semiconductor manufacturing, observe production processes, operate virtual machinery, and monitor factory performance.

2. Factory Scale and Architecture

Design a large industrial campus containing:

- Main semiconductor fabrication building.
- Multiple cleanroom production zones.
- Wafer manufacturing and preparation areas.
- Photolithography departments.
- Etching and deposition departments.
- Ion implantation facilities.
- Chemical mechanical planarization (CMP) areas.
- Wafer inspection and metrology laboratories.
- Wafer testing facilities.
- Assembly and packaging facilities.
- Research and development laboratories.
- Chemical storage and distribution facilities.
- Industrial water purification systems.
- Ultrapure water (UPW) plant.
- Industrial cooling systems.
- HVAC and air filtration infrastructure.
- Electrical substations and backup power.
- Wastewater treatment facilities.
- Gas supply and distribution systems.
- Automated warehouse and logistics systems.
- Administrative and engineering buildings.

Create realistic industrial layouts with appropriate connections between buildings and departments.

3. Semiconductor Manufacturing Simulation

Simulate the complete wafer manufacturing workflow.

Include the following manufacturing stages:

1. Silicon wafer preparation.
2. Wafer cleaning.
3. Oxidation.
4. Thin-film deposition.
5. Photoresist coating.
6. Photolithography.
7. Mask alignment and exposure.
8. Development.
9. Etching.
10. Ion implantation.
11. Annealing.
12. Chemical mechanical planarization.
13. Metrology and inspection.
14. Repeated multilayer processing.
15. Wafer electrical testing.
16. Dicing.
17. Packaging.
18. Final quality inspection.

Each stage must have its own production equipment, process parameters, material inputs, outputs, and quality checkpoints.

Use technically credible process models. Do not pretend to reproduce proprietary semiconductor manufacturing recipes.

4. Industrial Machinery and Equipment

Create detailed 3D representations of:

- Photolithography scanners.
- Wafer steppers.
- Deposition chambers.
- Plasma etching machines.
- Ion implantation equipment.
- Furnace systems.
- Wafer cleaning stations.
- CMP machines.
- Automated inspection systems.
- Wafer handling robots.
- Vacuum systems.
- Chemical distribution equipment.
- Industrial pumps.
- Air handling units.
- Cooling towers.
- Water purification equipment.

Machinery should have interactive components.

Users should be able to inspect equipment, observe its operating status, and access technical information.

5. Factory Automation

Implement a realistic factory automation system.

Include:

- Automated Material Handling Systems (AMHS).
- Overhead transport vehicles.
- Automated guided vehicles.
- Robotic wafer handling.
- Manufacturing execution system (MES).
- Equipment monitoring.
- Production scheduling.
- Inventory management.
- Equipment maintenance.
- Factory alarms.
- Quality management.

Simulate wafer movement between production departments.

Display production progress and identify manufacturing bottlenecks.

6. Engineering and Physics Simulation

Implement simplified but scientifically grounded models for:

- Heat transfer.
- Fluid dynamics.
- Industrial ventilation.
- Cleanroom air circulation.
- Vacuum systems.
- Chemical fluid distribution.
- Electrical power consumption.
- Water consumption.
- Cooling requirements.
- Equipment operating cycles.
- Production throughput.

Where full computational fluid dynamics is too expensive, use simplified numerical models with clearly identified assumptions.

7. Cleanroom Visualization

Create highly detailed cleanroom environments.

Include:

- ISO Class 1–8 cleanroom zones where appropriate.
- HEPA and ULPA filtration.
- Raised flooring.
- Ceiling air distribution.
- Personnel airlocks.
- Material transfer airlocks.
- Pressure differential monitoring.
- Temperature and humidity controls.
- Cleanroom personnel and protective clothing.
- Automated wafer transport.

Allow users to switch between normal visualization and technical airflow visualization.

8. Interactive Control Centre

Build a central industrial operations dashboard.

Display:

- Total wafers in production.
- Manufacturing throughput.
- Equipment utilization.
- Production yield.
- Defect rates.
- Cleanroom conditions.
- Water consumption.
- Electricity consumption.
- Chemical consumption.
- Equipment downtime.
- Manufacturing costs.
- Production efficiency.

Create interactive charts, live production statistics, alerts, and equipment status indicators.

9. Interactive 3D Experience

The user must be able to:

- Explore the factory campus.
- Walk inside buildings.
- Enter cleanrooms.
- Inspect individual machines.
- Follow a wafer through manufacturing.
- View production from above.
- Switch between building-level and machine-level views.
- Activate cutaway building visualization.
- Display equipment labels.
- View industrial process animations.
- Switch between normal, technical, and engineering visualization modes.

Include a realistic day/night cycle and dynamic factory lighting.

10. Technical Architecture

Use a modular development architecture.

Preferred technologies:

- Unreal Engine 5 for high-fidelity industrial visualization, or Unity if appropriate.
- C++ or C# for simulation logic.
- Python for scientific and numerical simulation.
- Blender for industrial equipment modelling.
- PostgreSQL for structured factory data.
- WebSocket or an equivalent mechanism for live telemetry.
- REST APIs for system integration.

Evaluate the technology choices before development.

The project should support local execution on Windows 11 and allow future cloud deployment.

11. Simulation Modes

Create five operating modes:

MODE 1: EXPLORATION
Explore the complete semiconductor manufacturing campus.

MODE 2: MANUFACTURING
Observe the wafer manufacturing process from beginning to end.

MODE 3: ENGINEERING
Inspect equipment, industrial utilities, process parameters, and engineering systems.

MODE 4: FACTORY OPERATIONS
Manage production schedules, machine utilization, inventory, and maintenance.

MODE 5: DIGITAL TWIN
Monitor the entire facility using live simulation data, engineering dashboards, and industrial telemetry.

12. Realism Requirements

Use actual semiconductor manufacturing terminology.

Research real semiconductor fabrication facilities and their publicly documented architectures.

Use publicly available technical references from semiconductor equipment manufacturers, engineering publications, research papers, and industrial standards.

Do not invent technical specifications and present them as real-world facts.

Clearly distinguish:

- Real engineering data.
- Estimated engineering parameters.
- Simplified simulation assumptions.
- Fictional demonstration data.

13. Development Roadmap

Develop the project in stages.

PHASE 1: Factory campus and master layout.

PHASE 2: Main fabrication building and cleanroom architecture.

PHASE 3: Industrial equipment modelling.

PHASE 4: Semiconductor manufacturing workflow.

PHASE 5: Factory automation and wafer transportation.

PHASE 6: Industrial utilities and infrastructure.

PHASE 7: Physics and engineering simulation.

PHASE 8: Operations dashboard and digital twin.

PHASE 9: Performance optimization and high-fidelity visualization.

PHASE 10: Testing, validation, and final deployment.

14. Final Objective

The final product should resemble a virtual industrial semiconductor fabrication complex.

It must combine:

- Industrial architecture.
- Semiconductor engineering.
- Manufacturing science.
- Industrial automation.
- Physics-based simulation.
- Scientific visualization.
- Digital twin technology.

Prioritize engineering accuracy, industrial scale, realistic equipment, and meaningful interaction over decorative graphics.

Begin by preparing the complete system architecture, factory master plan, technology selection, and development roadmap.

Do not attempt to build the entire factory in one step. Develop a functional foundation first and expand it module by module.
````

## Message 2 · 2026-12-15T03:44:02.963430Z · 46 characters · SHA-256 `fb140e3bfd92ec23…`

````text
Start Phase 2: detailed cleanroom architecture
````

## Message 3 · 2026-12-15T06:51:46.987670Z · 8 characters · SHA-256 `31fbef162594de01…`

````text
Continue
````

## Message 4 · 2026-12-15T11:21:02.223929Z · 8 characters · SHA-256 `31fbef162594de01…`

````text
Continue
````
