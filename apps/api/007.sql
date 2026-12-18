CREATE TABLE research_project (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspace(id),
 name text NOT NULL,
 created timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,name)
);
CREATE TABLE research_entry (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 project uuid NOT NULL REFERENCES research_project(id),
 actor text NOT NULL REFERENCES "user"(id),
 request uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('message','revision','comment','task','file')),
 body text NOT NULL,
 target text REFERENCES "user"(id),
 done boolean NOT NULL DEFAULT false,
 snapshot bytea,
 content bytea,
 created timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project,actor,request)
);
CREATE INDEX research_history ON research_entry(project,kind,seq DESC);
CREATE INDEX research_text ON research_entry USING gin(to_tsvector('simple',body));
CREATE TABLE research_ticket (
 token uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor text NOT NULL,
 entry bigint NOT NULL REFERENCES research_entry(seq),
 expires timestamptz NOT NULL DEFAULT now()+interval '60 seconds'
);
