-- breinhap#156, decisions of 2027-01-01:
--
-- 1. A parent may add their own child. That is the only case in which somebody may be linked by themself:
--    to one learner (never a group) whose profile they made.
-- Marks the profiles parents made; one an administrator made is never anybody's "own child".
ALTER TABLE learners ADD COLUMN added_by_parent boolean NOT NULL DEFAULT false;
DO $$
DECLARE
  old text;
BEGIN
  SELECT conname INTO STRICT old FROM pg_constraint
   WHERE conrelid = 'adult_links'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%granted_by <> adult_sub%';
  EXECUTE format('ALTER TABLE adult_links DROP CONSTRAINT %I', old);
END;
$$;
CREATE FUNCTION own_child_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.granted_by = NEW.adult_sub AND NOT EXISTS (
    SELECT 1 FROM learners l
     WHERE l.id = NEW.learner_id AND l.workspace_id = NEW.workspace_id AND l.created_by = NEW.adult_sub
       AND l.added_by_parent
  ) THEN
    RAISE EXCEPTION 'self-link check: only a parent who added a child is linked to it by themself'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER adult_links_own_child BEFORE INSERT OR UPDATE ON adult_links
  FOR EACH ROW EXECUTE FUNCTION own_child_link();

-- 2. A parent may give their own, unreviewed mission to their own child. Such a private release is a frozen
--    delivery pack for exactly one learner. It is NOT a publication: everything that serves the public
--    catalogue, groups, practice packs or other adults reads content_publications and never sees it.
CREATE TABLE private_releases (
  workspace_id text NOT NULL REFERENCES workspaces (id),
  id uuid NOT NULL,
  learning_object_id text NOT NULL,
  learner_id uuid NOT NULL REFERENCES learners (id),
  -- the clean delivery projection, as in content_publications
  pack jsonb NOT NULL CHECK (jsonb_typeof(pack) = 'object'),
  pack_hash text NOT NULL CHECK (pack_hash ~ '^[A-Za-z0-9_-]{43}$'),
  given_by text NOT NULL CHECK (char_length(given_by) BETWEEN 1 AND 400),
  given_at timestamptz NOT NULL DEFAULT now(),
  -- when the adult confirmed that they had read all of this exact pack
  read_confirmed_at timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, learning_object_id) REFERENCES learning_objects (workspace_id, id),
  CHECK (pack ->> 'schemaVersion' = '1'),
  CHECK (pack ->> 'id' = learning_object_id),
  CHECK (jsonb_typeof(pack -> 'objects') = 'array' AND jsonb_array_length(pack -> 'objects') = 1),
  CHECK (pack -> 'objects' -> 0 ->> 'id' = learning_object_id),
  CHECK (NOT (pack -> 'objects' -> 0 ? 'review')),
  CHECK (NOT (pack -> 'objects' -> 0 ? 'sources'))
);
CREATE INDEX private_releases_object ON private_releases (workspace_id, learning_object_id);

CREATE FUNCTION private_release_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a private release never changes' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM learning_objects lo
     WHERE lo.workspace_id = NEW.workspace_id AND lo.id = NEW.learning_object_id
       AND lo.owner_sub = NEW.given_by AND lo.archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'only the owner gives a mission privately' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM adult_links a JOIN learners l ON l.id = a.learner_id AND l.archived_at IS NULL
     WHERE a.workspace_id = NEW.workspace_id AND a.adult_sub = NEW.given_by
       AND a.learner_id = NEW.learner_id AND a.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'a private release needs a direct link to the learner' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER private_releases_guard BEFORE INSERT OR UPDATE OR DELETE ON private_releases
  FOR EACH ROW EXECUTE FUNCTION private_release_guard();

-- An assignment now points at a publication or at a private release, never at both. Withdrawing, periods and
-- the student's progress work the same for the two.
ALTER TABLE content_assignments ALTER COLUMN publication_id DROP NOT NULL;
ALTER TABLE content_assignments ADD COLUMN private_release_id uuid;
ALTER TABLE content_assignments ADD CONSTRAINT content_assignments_private_release
  FOREIGN KEY (workspace_id, private_release_id) REFERENCES private_releases (workspace_id, id);
ALTER TABLE content_assignments ADD CONSTRAINT content_assignments_one_source
  CHECK ((publication_id IS NULL) <> (private_release_id IS NULL));
ALTER TABLE content_assignments ADD CONSTRAINT content_assignments_private_to_learner
  CHECK (private_release_id IS NULL OR (learner_id IS NOT NULL AND group_id IS NULL));
-- a release is given once; giving it again makes a new release
CREATE UNIQUE INDEX content_assignments_private ON content_assignments (workspace_id, private_release_id)
  WHERE private_release_id IS NOT NULL;

CREATE FUNCTION content_assignment_private_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.private_release_id IS DISTINCT FROM OLD.private_release_id THEN
      RAISE EXCEPTION 'an assignment keeps its private release' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.private_release_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM private_releases r
     WHERE r.workspace_id = NEW.workspace_id AND r.id = NEW.private_release_id
       AND r.learner_id = NEW.learner_id AND r.given_by = NEW.assigned_by
  ) THEN
    RAISE EXCEPTION 'a private release is only for its own learner, from its own giver'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER content_assignments_private_guard BEFORE INSERT OR UPDATE ON content_assignments
  FOR EACH ROW EXECUTE FUNCTION content_assignment_private_guard();

-- The existing guard asked every new assignment for an active publication; a private one has none.
DROP TRIGGER content_assignments_guard ON content_assignments;
CREATE TRIGGER content_assignments_guard BEFORE UPDATE ON content_assignments
  FOR EACH ROW EXECUTE FUNCTION content_assignment_guard();
CREATE TRIGGER content_assignments_guard_publication BEFORE INSERT ON content_assignments
  FOR EACH ROW WHEN (NEW.private_release_id IS NULL) EXECUTE FUNCTION content_assignment_guard();

-- What an assignment gives, whichever of the two it is. Only the assignment and progress stores read this.
CREATE VIEW assignment_sources AS
  SELECT p.workspace_id, p.id, p.learning_object_id, p.revision, p.pack, p.pack_version, p.pack_hash,
         p.state, p.state_changed_at, false AS private
    FROM content_publications p
  UNION ALL
  SELECT r.workspace_id, r.id, r.learning_object_id, NULL, r.pack, 1, r.pack_hash,
         'active', NULL, true
    FROM private_releases r;
