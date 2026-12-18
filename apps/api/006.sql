CREATE TABLE sol_watch (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspace(id),
 network text NOT NULL,
 address text NOT NULL,
 actor text NOT NULL REFERENCES "user"(id),
 alerts boolean NOT NULL DEFAULT true,
 cursor_sig text,
 page_before text,
 next_head text,
 scans integer NOT NULL DEFAULT 0,
 due timestamptz NOT NULL DEFAULT now(),
 checked timestamptz,
 error text,
 UNIQUE(workspace_id, network, address)
);
CREATE INDEX sol_due ON sol_watch(network,due);
CREATE TABLE sol_observation (
 watch_id uuid REFERENCES sol_watch(id) ON DELETE CASCADE,
 signature text NOT NULL,
 slot bigint NOT NULL,
 status text NOT NULL CHECK(status IN ('confirmed','finalized','unresolved')),
 failed boolean NOT NULL,
 observed_at timestamptz NOT NULL DEFAULT now(),
 alerted_at timestamptz,
 read_at timestamptz,
 PRIMARY KEY(watch_id,signature)
);
CREATE INDEX sol_history ON sol_observation(watch_id,slot DESC);
