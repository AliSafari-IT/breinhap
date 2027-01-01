-- breinhap#156: the content studio.
--
-- 1. Periods run in Belgian days. Until now a last day ended at 23:59:59.999 UTC, which is one or two
--    hours into the next Belgian day. Current assignments keep the day the adult chose; revoked rows are
--    final history and stay as they are. First days started a little late and need no change.
UPDATE content_assignments
   SET available_until = (available_until AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Brussels',
       updated_at = greatest(updated_at, now()),
       version = version + 1
 WHERE revoked_at IS NULL
   AND to_char(available_until AT TIME ZONE 'UTC', 'HH24:MI:SS.MS') = '23:59:59.999'
   -- given in the last hours of its own last day: nothing would be left of it, so it ends as it was
   AND (available_until AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Brussels' > not_before;

-- 2. A mission being made step by step. It is not a learning object yet: it may be incomplete, so only its
--    maker reads it and nothing else in the workspace refers to it. Finishing it creates (or updates) the
--    learning object and deletes the row.
CREATE TABLE studio_drafts (
  workspace_id text NOT NULL REFERENCES workspaces (id),
  id uuid NOT NULL,
  owner_sub text NOT NULL CHECK (char_length(owner_sub) BETWEEN 1 AND 400),
  -- set when an existing learning object is being changed, with the version it was opened at
  learning_object_id text,
  object_version integer CHECK (object_version >= 1),
  -- the form fields as typed, by their editor names ("missions.0.warmup.text")
  fields jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(fields) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, learning_object_id) REFERENCES learning_objects (workspace_id, id),
  CHECK ((learning_object_id IS NULL) = (object_version IS NULL))
);
CREATE INDEX studio_drafts_owner ON studio_drafts (workspace_id, owner_sub, updated_at DESC);
-- one step-by-step change of an object at a time
CREATE UNIQUE INDEX studio_drafts_object ON studio_drafts (workspace_id, learning_object_id)
  WHERE learning_object_id IS NOT NULL;
