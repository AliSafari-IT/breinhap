-- breinhap#156: a student starts with only the code from an adult. The code stays valid until an adult
-- replaces or stops it, and it is all a student needs: no account, no e-mail address.
--
-- Only a keyed tag of the code is stored (HMAC with the server's key), so reading the database gives no
-- usable code, also not by trying them all. At most one code per learner works at any time. A stopped code
-- keeps its row and stays stopped.
--
-- learner_accounts and learner_link_codes (011) belonged to the earlier design, in which a student linked an
-- account of their own. Nothing reads or writes them any more; codes waiting there do not work.

CREATE TABLE learner_codes (
  workspace_id text NOT NULL REFERENCES workspaces (id),
  id uuid NOT NULL,
  learner_id uuid NOT NULL REFERENCES learners (id),
  code_tag text NOT NULL CHECK (code_tag ~ '^[A-Za-z0-9_-]{43}$'),
  created_by text NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 400),
  created_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz,
  PRIMARY KEY (workspace_id, id),
  CHECK (stopped_at IS NULL OR stopped_at >= created_at)
);

CREATE UNIQUE INDEX learner_codes_one_active
  ON learner_codes (workspace_id, learner_id) WHERE stopped_at IS NULL;
CREATE UNIQUE INDEX learner_codes_tag ON learner_codes (workspace_id, code_tag);
CREATE INDEX learner_codes_learner ON learner_codes (workspace_id, learner_id);

CREATE FUNCTION learner_code_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  learner_workspace text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT workspace_id INTO learner_workspace
      FROM learners WHERE id = NEW.learner_id AND archived_at IS NULL;
    IF learner_workspace IS DISTINCT FROM NEW.workspace_id THEN
      RAISE EXCEPTION 'the learner belongs to another workspace or is archived'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.workspace_id, NEW.id, NEW.learner_id, NEW.code_tag, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.workspace_id, OLD.id, OLD.learner_id, OLD.code_tag, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'a learner code keeps its learner and its tag' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.stopped_at IS NOT NULL THEN
    RAISE EXCEPTION 'a stopped learner code is final' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER learner_codes_guard
  BEFORE INSERT OR UPDATE ON learner_codes
  FOR EACH ROW EXECUTE FUNCTION learner_code_guard();

CREATE FUNCTION reject_learner_code_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'learner codes keep their history' USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER learner_codes_immutable
  BEFORE DELETE ON learner_codes
  FOR EACH ROW EXECUTE FUNCTION reject_learner_code_delete();
