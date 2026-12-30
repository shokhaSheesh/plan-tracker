-- Keys that let an agent use the account without its password. Only a hash of each key is kept.
create table agent_keys (
	id uuid primary key default gen_random_uuid(),
	user_id uuid not null references users (id) on delete cascade,
	name text not null,
	key_hash bytea not null unique,
	can_write boolean not null,
	created_at timestamptz not null default now(),
	last_used_at timestamptz
);
create index agent_keys_user on agent_keys (user_id);
