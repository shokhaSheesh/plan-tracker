-- The agent key that made the change, so an agent can undo only its own. Names aren't unique, and the key may be gone.
-- Empty for older changes: only the user can undo those.
alter table changes add column agent_key uuid;
