# orca-eda-regression

Simulation, synthesis, and STA regression dashboard plugin for Orca.

> **Manifest ID Note**: Per Orca `manifestVersion: 2` rules, `"id"` in `orca-plugin.json` is `"eda-regression"` (avoiding the reserved `orca-` prefix).

## Supported Tools & Reports
- **Digital Simulation (`digital`)**:
  - **Synopsys VCS / UVM**: `UVM_ERROR`, `UVM_FATAL`, `UVM_WARNING`, UVM Report Summary & catcher summary handling, `Error-[...]`, `Warning-[...]`, `Fatal-[...]`, SVA assertions, VCS Simulation Report
  - **Cadence Xcelium (`xrun` / `xmsim` / `xmelab`)**: `*E,`, `*F,`, `*W,`, `*N,` diagnostics, `RNQUIE` simulation completion, UVM summaries
  - **Verilator**: `%Error`, `%Warning-*`, `%Fatal`, `Exiting due to N error(s)`, `*-* All Finished *-*`, `Verilog $finish` / `$fatal`
- **Analog / SPICE (`spectre`)**:
  - **Cadence Spectre**: `ERROR (SPECTRE-...)`, `FATAL (SPECTRE-...)`, `WARNING (CMI-...)`, convergence / timestep failures, `spectre completes with ...` summaries (ignoring `Notice from spectre` info lines)
- **STA & Synthesis (`timing`)**:
  - **Synopsys PrimeTime / Design Compiler & MCMM**: multi-corner / multi-mode scenario tables and section reports (`report_qor`, `report_global_timing`, `report_timing`), per-scenario WNS / TNS / failing endpoints, worst-case aggregation across setup and hold, critical path extraction (`Startpoint → Endpoint`), and `slack (MET|VIOLATED)` parsing
- **Python Regression (`pytest`)**: pass/fail/skipped/warning counts, duration, and assertion failures

## Large Log Handling
Files loaded from the workspace (`.log`, `.rpt`, `.qor`, `.sta`, `.timing`) and pasted logs larger than 500,000 bytes/characters are safely **head + tail sampled** in O(1) memory (`src/log-reader.ts`) so startup/compile diagnostics and end-of-run summaries are preserved without stalling the worker. Truncated runs are flagged with `truncated: true`.

## Orca Plugin Usage

Install this repository as an Orca plugin, open **EDA Regression** in the sidebar, and either scan/load a workspace report or paste a named log. Select digital simulation (VCS, Verilator, or Xcelium), Spectre, PrimeTime/DC timing, or pytest before analyzing. Runs are retained in plugin storage (latest 50 results); the dashboard shows status, detected tool, timing & MCMM scenario summaries, filtered diagnostics, and a copyable failure summary.

A digital run without an explicit passing signal or clean UVM/error summary remains `unknown`; `$finish` alone is not treated as a pass. Timing values are displayed as reported, without unit conversion.

## Verification

Run locally with Orca CLI:
```sh
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
```
