CREATE TABLE paper_portfolio (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspace(id),
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
 source text NOT NULL,
 UNIQUE(workspace_id,id),
 UNIQUE(workspace_id,name)
);
CREATE TABLE paper_event (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL,
 portfolio_id uuid NOT NULL,
 actor text NOT NULL REFERENCES "user"(id),
 retry_key uuid NOT NULL,
 payload jsonb NOT NULL,
 result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(workspace_id,portfolio_id) REFERENCES paper_portfolio(workspace_id,id),
 UNIQUE(workspace_id,actor,retry_key)
);
CREATE INDEX paper_history ON paper_event(portfolio_id,seq);
CREATE TABLE paper_transfer (
 event_id uuid REFERENCES paper_event(id),
 line integer NOT NULL,
 asset text NOT NULL,
 debit text NOT NULL,
 credit text NOT NULL,
 amount numeric(36,0) NOT NULL CHECK(amount>0),
 CHECK(debit<>credit),
 PRIMARY KEY(event_id,line)
);
CREATE FUNCTION immutable_paper() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Append-only paper history';
END $$;
CREATE TRIGGER immutable_event BEFORE UPDATE OR DELETE ON paper_event FOR EACH ROW EXECUTE FUNCTION immutable_paper();
CREATE TRIGGER immutable_transfer BEFORE UPDATE OR DELETE ON paper_transfer FOR EACH ROW EXECUTE FUNCTION immutable_paper();
