-- Mixed into each new refresh token, so asking twice with the same old token gives the same new one.
alter table sessions add column seed text not null default gen_random_uuid()::text || gen_random_uuid()::text;
