CREATE TABLE exchange_event (
 workspace_id uuid NOT NULL REFERENCES workspace(id),
 seq integer NOT NULL CHECK(seq>0),
 actor text NOT NULL REFERENCES "user"(id),
 request uuid NOT NULL,
 version integer NOT NULL DEFAULT 1,
 command jsonb NOT NULL,
 settlement jsonb NOT NULL,
 digest text NOT NULL,
 engine text NOT NULL,
 queue_ms double precision NOT NULL,
 created timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(workspace_id,seq),
 UNIQUE(workspace_id,actor,request)
);
CREATE FUNCTION protect_exchange_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Exchange journal is append only';
END $$;
CREATE TRIGGER exchange_append_only BEFORE UPDATE OR DELETE ON exchange_event
 FOR EACH ROW EXECUTE FUNCTION protect_exchange_event();
CREATE TABLE exchange_checkpoint (
 workspace_id uuid PRIMARY KEY,
 seq integer NOT NULL,
 state jsonb NOT NULL,
 FOREIGN KEY(workspace_id,seq) REFERENCES exchange_event(workspace_id,seq)
);
