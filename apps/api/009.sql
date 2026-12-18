CREATE TABLE workflow (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspace(id),
 actor text NOT NULL REFERENCES "user"(id),
 request uuid NOT NULL,
 name text NOT NULL,
 source text NOT NULL CHECK(source IN ('manual','schedule','fill','backtest')),
 effect text NOT NULL CHECK(effect IN ('notify','paper','simulate','webhook')),
 config jsonb NOT NULL,
 enabled boolean NOT NULL DEFAULT true,
 due timestamptz,
 created timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,actor,request)
);
CREATE INDEX workflow_due ON workflow(due) WHERE enabled;
CREATE INDEX workflow_source ON workflow(workspace_id,actor,source) WHERE enabled;
CREATE TABLE workflow_run (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 rule uuid NOT NULL REFERENCES workflow(id),
 event text NOT NULL,
 status text NOT NULL DEFAULT 'waiting' CHECK(status IN ('waiting','running','retry','succeeded','dead','cancelled')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
 due timestamptz NOT NULL DEFAULT now(),
 detail text,
 created timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(rule,event)
);
CREATE INDEX workflow_queue ON workflow_run(due) WHERE status IN ('waiting','running','retry');
CREATE INDEX workflow_active ON workflow_run(rule) WHERE status IN ('waiting','running','retry');
CREATE FUNCTION bound_workflow_queue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM workflow WHERE id=NEW.rule AND enabled FOR UPDATE) THEN
   NEW.status='cancelled';
   NEW.detail='Rule paused';
 ELSIF (SELECT count(*) FROM workflow_run WHERE rule=NEW.rule AND status IN ('waiting','running','retry'))>=25 THEN
   NEW.status='dead';
   NEW.detail='Queue limit reached';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER workflow_capacity BEFORE INSERT ON workflow_run FOR EACH ROW EXECUTE FUNCTION bound_workflow_queue();
CREATE TABLE alert_preferences (
 workspace_id uuid REFERENCES workspace(id),
 actor text REFERENCES "user"(id),
 inbox boolean NOT NULL DEFAULT true,
 email boolean NOT NULL DEFAULT false,
 PRIMARY KEY(workspace_id,actor)
);
CREATE TABLE inbox_item (
 run uuid PRIMARY KEY REFERENCES workflow_run(id),
 summary text NOT NULL,
 created timestamptz NOT NULL DEFAULT clock_timestamp(),
 seen timestamptz
);

CREATE FUNCTION queue_workflow() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE amount integer;
BEGIN
 IF TG_TABLE_NAME='exchange_event' THEN
   SELECT sum((value->>'qty')::integer) INTO amount FROM jsonb_array_elements(NEW.settlement->'fills');
   IF amount>0 THEN
     INSERT INTO workflow_run(rule,event)
       SELECT id,'fill:'||NEW.seq FROM workflow
       WHERE workspace_id=NEW.workspace_id AND actor=NEW.actor AND enabled AND source='fill'
       AND (config->>'threshold')::integer<=amount ON CONFLICT DO NOTHING;
   END IF;
 ELSIF NEW.state IN ('succeeded','failed','cancelled') AND OLD.state<>NEW.state THEN
   INSERT INTO workflow_run(rule,event)
     SELECT id,'backtest:'||NEW.id||':'||NEW.state FROM workflow
     WHERE workspace_id=NEW.workspace_id AND actor=NEW.actor AND enabled AND source='backtest'
     AND config->>'outcome' IN ('any',NEW.state) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER workflow_fill AFTER INSERT ON exchange_event FOR EACH ROW EXECUTE FUNCTION queue_workflow();
CREATE TRIGGER workflow_backtest AFTER UPDATE OF state ON backtest_run FOR EACH ROW EXECUTE FUNCTION queue_workflow();

CREATE FUNCTION pause_workflows() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR NEW.role='viewer' THEN
   UPDATE workflow SET enabled=false WHERE actor=OLD.user_id AND workspace_id=OLD.workspace_id;
   UPDATE workflow_run SET status='cancelled',detail='Access revoked'
     WHERE rule IN (SELECT id FROM workflow WHERE actor=OLD.user_id AND workspace_id=OLD.workspace_id)
     AND status IN ('waiting','retry','running');
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER workflow_revoked AFTER DELETE OR UPDATE OF role ON membership FOR EACH ROW EXECUTE FUNCTION pause_workflows();
