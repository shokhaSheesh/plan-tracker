-- Photos are stored under a hash of their content. A deleted plan leaves its photo for a day,
-- so Undo works, and copies of a plan share one photo.
create table photos (
  user_id    uuid not null references users on delete cascade,
  hash       text not null,
  type       text not null,
  data       bytea not null,
  created_at timestamptz not null default now(),
  primary key (user_id, hash)
);

alter table plans add column photo text;
alter table plans add constraint plans_photo foreign key (user_id, photo) references photos;
create index on plans (user_id, photo);

create table settings (
  user_id  uuid primary key references users on delete cascade,
  capacity jsonb,
  rate     jsonb
);
