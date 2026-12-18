CREATE TABLE stream_head (
 aggregate text PRIMARY KEY,
 seq bigint NOT NULL
);
CREATE TABLE event_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid REFERENCES workspace(id),
 aggregate text NOT NULL REFERENCES stream_head(aggregate),
 seq bigint NOT NULL,
 kind text NOT NULL,
 version integer NOT NULL DEFAULT 1,
 correlation text NOT NULL,
 causation text NOT NULL,
 created timestamptz NOT NULL DEFAULT clock_timestamp(),
 available timestamptz NOT NULL DEFAULT now(),
 attempts integer NOT NULL DEFAULT 0,
 lease uuid,
 published timestamptz,
 parked boolean NOT NULL DEFAULT false,
 UNIQUE(aggregate,seq)
);
CREATE INDEX relay_due ON event_outbox(available,created) WHERE published IS NULL AND NOT parked;
CREATE INDEX relay_order ON event_outbox(aggregate,seq) WHERE published IS NULL;
CREATE TABLE processed_event (
 id uuid PRIMARY KEY REFERENCES event_outbox(id),
 received timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE activity_count (
 channel text NOT NULL,
 kind text NOT NULL,
 total bigint NOT NULL,
 latest timestamptz NOT NULL,
 PRIMARY KEY(channel,kind)
);
CREATE TABLE stream_reject (
 digest text PRIMARY KEY,
 reason text NOT NULL,
 created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE relay_health (
 name text PRIMARY KEY,
 mode text NOT NULL,
 cache text NOT NULL,
 state text NOT NULL,
 updated timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION emit_event(tenant uuid,stream text,event_type text,trace text,cause text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE n bigint; result uuid;
BEGIN
 INSERT INTO stream_head VALUES(stream,1) ON CONFLICT(aggregate) DO UPDATE SET seq=stream_head.seq+1 RETURNING seq INTO n;
 INSERT INTO event_outbox(workspace_id,aggregate,seq,kind,correlation,causation)
 VALUES(tenant,stream,n,event_type,trace,cause) RETURNING id INTO result;
 RETURN result;
END $$;

CREATE FUNCTION capture_domain_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE channel text; event_type text; tenant uuid; parent text; execution jsonb;
BEGIN
 IF TG_TABLE_NAME='paper_event' THEN
  channel:='portfolio:'||NEW.portfolio_id;
  event_type:=CASE NEW.result->>'status' WHEN 'open' THEN 'OrderAccepted' WHEN 'filled' THEN 'FillSettled'
   WHEN 'rejected' THEN 'OrderRejected' WHEN 'cancelled' THEN 'OrderCancelled' ELSE 'PortfolioChanged' END;
  PERFORM emit_event(NEW.workspace_id,channel,event_type,NEW.retry_key::text,NEW.id::text);
 ELSIF TG_TABLE_NAME='exchange_event' THEN
  channel:='exchange:'||NEW.workspace_id;
  parent:=emit_event(NEW.workspace_id,channel,CASE WHEN NEW.command ? 'cancel' THEN 'OrderCancelled' ELSE 'OrderAccepted' END,NEW.request::text,NEW.seq::text);
  FOR execution IN SELECT value FROM jsonb_array_elements(NEW.settlement->'fills') LOOP
    PERFORM emit_event(NEW.workspace_id,channel,'OrderMatched',NEW.request::text,parent);
    PERFORM emit_event(NEW.workspace_id,channel,'FillSettled',NEW.request::text,execution->>'id');
  END LOOP;
 ELSIF TG_TABLE_NAME='backtest_run' THEN
  IF TG_OP='INSERT' OR (NEW.state<>OLD.state AND NEW.state IN ('failed','succeeded','cancelled')) THEN
   PERFORM emit_event(NEW.workspace_id,'job:'||NEW.id,CASE WHEN TG_OP='INSERT' THEN 'BacktestQueued' ELSE 'BacktestCompleted' END,NEW.request_id::text,NEW.id::text);
  END IF;
 ELSIF TG_TABLE_NAME='sol_observation' THEN
  IF TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.slot IS DISTINCT FROM OLD.slot THEN
   SELECT workspace_id INTO tenant FROM sol_watch WHERE id=NEW.watch_id;
   PERFORM emit_event(tenant,'watch:'||NEW.watch_id,'ChainEventObserved',NEW.watch_id::text,NEW.slot::text);
  END IF;
 ELSIF TG_TABLE_NAME='workflow_run' THEN
  SELECT workspace_id INTO tenant FROM workflow WHERE id=NEW.rule;
  PERFORM emit_event(tenant,'rule:'||NEW.rule,'WorkflowTriggered',NEW.id::text,NEW.rule::text);
 ELSIF TG_TABLE_NAME='inbox_item' THEN
  SELECT w.workspace_id INTO tenant FROM workflow_run r JOIN workflow w ON w.id=r.rule WHERE r.id=NEW.run;
  PERFORM emit_event(tenant,'notification:'||NEW.run,'NotificationCreated',NEW.run::text,NEW.run::text);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER capture_paper AFTER INSERT ON paper_event FOR EACH ROW EXECUTE FUNCTION capture_domain_event();
CREATE TRIGGER capture_exchange AFTER INSERT ON exchange_event FOR EACH ROW EXECUTE FUNCTION capture_domain_event();
CREATE TRIGGER capture_job AFTER INSERT OR UPDATE OF state ON backtest_run FOR EACH ROW EXECUTE FUNCTION capture_domain_event();
CREATE TRIGGER capture_watch AFTER INSERT OR UPDATE ON sol_observation FOR EACH ROW EXECUTE FUNCTION capture_domain_event();
CREATE TRIGGER capture_workflow AFTER INSERT ON workflow_run FOR EACH ROW EXECUTE FUNCTION capture_domain_event();
CREATE TRIGGER capture_inbox AFTER INSERT ON inbox_item FOR EACH ROW EXECUTE FUNCTION capture_domain_event();
