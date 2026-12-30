-- What was changed in the plans, by whom, and the whole plan before and after, so it can be undone.
create table changes (
	id bigint generated always as identity primary key,
	user_id uuid not null references users (id) on delete cascade,
	-- Empty when a backup replaced everything
	plan_id text,
	-- The name of the agent key, or empty when the user did it
	agent text,
	at timestamptz not null default now(),
	-- Empty when the plan didn't exist
	before jsonb,
	after jsonb,
	undone boolean not null default false
);
create index changes_user on changes (user_id, id desc);
