CREATE TABLE workspace (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 owner_id text NOT NULL REFERENCES "user"(id),
 personal boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX personal_owner ON workspace(owner_id) WHERE personal;
CREATE TABLE membership (
 workspace_id uuid REFERENCES workspace(id),
 user_id text REFERENCES "user"(id),
 role text NOT NULL CHECK(role IN ('admin','researcher','viewer')),
 PRIMARY KEY(workspace_id,user_id)
);
CREATE INDEX memberships_by_user ON membership(user_id);
CREATE TABLE invitation (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspace(id),
 email text NOT NULL,
 role text NOT NULL CHECK(role IN ('admin','researcher','viewer')),
 digest text UNIQUE NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '48 hours',
 UNIQUE(workspace_id,email)
);
CREATE TABLE workspace_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 workspace_id uuid NOT NULL REFERENCES workspace(id),
 actor text NOT NULL REFERENCES "user"(id),
 action text NOT NULL,
 target text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION personal_workspace() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO workspace(name,owner_id,personal) VALUES ('Personal',NEW.id,true);
 RETURN NEW;
END $$;
CREATE TRIGGER create_personal AFTER INSERT ON "user" FOR EACH ROW EXECUTE FUNCTION personal_workspace();
INSERT INTO workspace(name,owner_id,personal) SELECT 'Personal',id,true FROM "user";
