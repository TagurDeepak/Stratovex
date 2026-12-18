CREATE TABLE backtest_run (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL,
 strategy_id uuid NOT NULL,
 actor text NOT NULL REFERENCES "user"(id),
 request_id uuid NOT NULL,
 payload jsonb NOT NULL,
 fee integer NOT NULL CHECK(fee BETWEEN 0 AND 100),
 slip integer NOT NULL CHECK(slip BETWEEN 0 AND 100),
 engine text NOT NULL,
 bars jsonb NOT NULL,
 state text NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','running','succeeded','failed','cancelled')),
 attempt integer NOT NULL DEFAULT 0,
 lease_until timestamptz,
 report jsonb,
 error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id, actor, request_id),
 FOREIGN KEY(workspace_id,strategy_id) REFERENCES strategy_version(workspace_id,id),
 CHECK((state='succeeded')=(report IS NOT NULL))
);
CREATE INDEX backtest_queue ON backtest_run(created_at) WHERE state IN ('waiting','running');
CREATE INDEX backtest_history ON backtest_run(workspace_id,created_at DESC);
