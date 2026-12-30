# orca-eda-regression

Simulation, synthesis, and STA regression dashboard plugin for Orca.

> **Manifest ID Note**: Per Orca `manifestVersion: 2` rules, `"id"` in `orca-plugin.json` is `"eda-regression"` (avoiding the reserved `orca-` prefix).

## Planned Scope
- Parse VCS / Xcelium / Verilator / Spectre simulation logs (`UVM_ERROR`, `UVM_FATAL`, `$finish`, pass/fail)
- Parse PrimeTime / Design Compiler STA & synthesis reports (`WNS`, `TNS`, failing endpoints, area)
- Present an interactive pass/fail & timing summary panel in Orca's sidebar with failure log snippet export

## Orca plugin

Install this repository as an Orca plugin, open **EDA Regression** in the sidebar, and paste a named log. Select digital simulation (VCS, Verilator or Xcelium), Spectre, or PrimeTime/DC timing before analyzing. Runs are retained in plugin storage; the dashboard shows status, timing values, messages, and a selectable failure summary. Clear runs removes the retained results.

A run without an explicit passing signal remains unknown; `$finish` alone is not a pass. Parsing is based on common textual report formats, so review the original log for unsupported tool-specific formats. Timing values are displayed as reported, without unit conversion. The worker accepts up to 500,000 characters per log and retains the latest 50 results.

Run `orca plugin validate . --json`, `orca plugin check . --json`, and `orca plugin test . --json` to verify the plugin.
