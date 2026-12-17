# Milestone 2 — Responsive app shell

The Overview uses deterministic illustrations. The other research and trading pages explain their availability. Operations exposes public liveness only. Private operator tools, authentication, persisted preferences, live data and order execution remain future work.

## Design system

Use the semantic CSS variables in the shell for canvas, panels, borders, text, secondary text, positive and negative values. The light theme overrides the palette. Use signed changes alongside color. Inter uses tabular digits for prices. Panels use 16px corners and controls use 8px corners. The sidebar becomes a modal drawer at 1080px and the dashboard stacks at 800px.

## Learning notes

Native dialogs handle focus containment and Escape. Hash navigation supports browser history. Both the chart and its table use the same samples. The Operations request has a timeout and cancels on unmount. Browser tests use controlled health responses to exercise denial and recovery independently of server availability.
