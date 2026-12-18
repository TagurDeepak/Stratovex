ALTER TABLE workspace ADD COLUMN tier text NOT NULL DEFAULT 'starter' CHECK(tier IN ('starter','plus')),
 ADD COLUMN api_cap integer CHECK(api_cap>=0),
 ADD COLUMN job_cap integer CHECK(job_cap>=0);

CREATE TABLE test_checkout (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspace(id),
 actor text NOT NULL REFERENCES "user"(id),
 tier text NOT NULL CHECK(tier IN ('starter','plus')),
 created timestamptz NOT NULL DEFAULT now(),
 expires timestamptz NOT NULL DEFAULT now()+interval '10 minutes',
 applied timestamptz,
 event_id uuid UNIQUE,
 cancelled boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX one_pending_checkout ON test_checkout(workspace_id) WHERE applied IS NULL AND NOT cancelled;
CREATE TABLE access_key (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspace(id),
 actor text NOT NULL REFERENCES "user"(id),
 verifier text UNIQUE NOT NULL,
 scope text NOT NULL CHECK(scope IN ('usage','backtests')),
 created timestamptz NOT NULL DEFAULT now(),
 revoked timestamptz,
 last_used timestamptz,
 calls bigint NOT NULL DEFAULT 0
);
CREATE INDEX workspace_keys ON access_key(workspace_id,created DESC);
CREATE TABLE daily_usage (
 workspace_id uuid REFERENCES workspace(id),
 day date DEFAULT (now() AT TIME ZONE 'UTC')::date,
 api integer NOT NULL DEFAULT 0,
 jobs integer NOT NULL DEFAULT 0,
 PRIMARY KEY(workspace_id,day)
);
CREATE TABLE closed_account (
 actor text PRIMARY KEY REFERENCES "user"(id),
 closed timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE closure_challenge (
 actor text PRIMARY KEY REFERENCES "user"(id),
 session_id text NOT NULL,
 verifier text NOT NULL,
 issued timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE operator_log (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor text REFERENCES "user"(id) NOT NULL,
 action text NOT NULL,
 created timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION immutable_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Audit history is append only'; END $$;
CREATE TRIGGER immutable_workspace_audit BEFORE UPDATE OR DELETE ON workspace_audit FOR EACH ROW EXECUTE FUNCTION immutable_audit();
CREATE TRIGGER immutable_operator_log BEFORE UPDATE OR DELETE ON operator_log FOR EACH ROW EXECUTE FUNCTION immutable_audit();
CREATE INDEX audit_history ON workspace_audit(workspace_id,id DESC);

CREATE FUNCTION ownership_reset() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE access_key SET revoked=now() WHERE workspace_id=NEW.id AND revoked IS NULL;
 UPDATE test_checkout SET cancelled=true WHERE workspace_id=NEW.id AND applied IS NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER invalidate_owner_access AFTER UPDATE OF owner_id ON workspace FOR EACH ROW EXECUTE FUNCTION ownership_reset();

CREATE FUNCTION closed_session_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM closed_account WHERE actor=NEW."userId") THEN RAISE EXCEPTION 'Account closed'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER prevent_closed_session BEFORE INSERT ON session FOR EACH ROW EXECUTE FUNCTION closed_session_guard();
