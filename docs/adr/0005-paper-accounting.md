# ADR 0005 — Immediate paper settlement

Use six decimal places for USD, prices and quantities. Parse decimal strings into integers. Round products, fees and proportional cost relief half up to one micro-unit. A closing sale releases all remaining basis. Buy fees increase cost basis and sell fees reduce proceeds. Mark open quantities at the latest usable closed minute price.

Each immutable transfer represents equal opposite postings in one asset. Derive balances from transfers and weighted average basis from ordered fills. Reconcile both on each request. Serialize under the same workspace row lock used for membership changes. This favors simple replay over a mutable balance cache. Each portfolio belongs to one workspace and feed source.

A market request either rejects or passes validation, reserves the full debit and settles in one transaction. Assume unlimited liquidity at the last fresh closed minute price, zero slippage and 10 basis points fee. No residual quantity exists to cancel. Store one execution per filled order. Scope retry keys to actor and workspace. Replaying a key returns its original result even after prices change.
