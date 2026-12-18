CREATE TABLE strategy_version (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspace(id),
 actor text NOT NULL REFERENCES "user"(id),
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 version integer NOT NULL CHECK(version > 0),
 parent uuid,
 config jsonb NOT NULL,
 dataset jsonb NOT NULL,
 signals jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,id),
 UNIQUE(workspace_id,name,version),
 FOREIGN KEY(workspace_id,parent) REFERENCES strategy_version(workspace_id,id)
);
CREATE FUNCTION immutable_strategy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Strategy versions are immutable';
END $$;
CREATE TRIGGER immutable_strategy_version BEFORE UPDATE OR DELETE ON strategy_version
 FOR EACH ROW EXECUTE FUNCTION immutable_strategy();
