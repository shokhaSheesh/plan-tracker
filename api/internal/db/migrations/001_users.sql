create table users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique check (email = lower(email)),
  password_hash text not null,
  created_at    timestamptz not null default now()
);

-- Only a hash of the cookie is stored, so a leaked database can't be used to log in.
create table sessions (
  token_hash bytea primary key,
  user_id    uuid not null references users on delete cascade,
  expires_at timestamptz not null
);
create index on sessions (user_id);

create table login_attempts (
  id    bigint generated always as identity primary key,
  email text not null,
  at    timestamptz not null default now()
);
create index on login_attempts (email, at);
