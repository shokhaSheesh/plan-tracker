-- Logins now use a short-lived access token and a refresh token that changes on every use.
drop table sessions;

create table sessions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users on delete cascade,
  -- Only hashes of the refresh tokens are stored, so a leaked database can't be used to log in.
  token_hash    bytea not null unique,
  previous_hash bytea unique,
  rotated_at    timestamptz not null default now(),
  expires_at    timestamptz not null
);
create index on sessions (user_id);
