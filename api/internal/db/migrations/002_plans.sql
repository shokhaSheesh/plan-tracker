-- Every row carries its user, and every key starts with it. The app makes its own ids,
-- so two people restoring the same backup must not collide.
-- Money is in whole minor units: so'm for UZS, cents for USD.
create table plans (
  user_id    uuid not null references users on delete cascade,
  id         text not null,
  title      text not null check (title <> ''),
  category   text not null default '',
  note       text not null default '',
  currency   text not null check (currency in ('UZS', 'USD')),
  budget     bigint not null check (budget >= 0),
  priority   smallint not null check (priority between 1 and 3),
  status     text not null check (status in ('idea', 'active', 'paused', 'done', 'cancelled')),
  created_on date not null,
  deadline   date,
  primary key (user_id, id)
);

create table plan_steps (
  user_id  uuid not null,
  plan_id  text not null,
  id       text not null,
  position integer not null,
  title    text not null,
  done     boolean not null default false,
  primary key (user_id, plan_id, id),
  foreign key (user_id, plan_id) references plans on delete cascade
);

create table plan_items (
  user_id  uuid not null,
  plan_id  text not null,
  id       text not null,
  position integer not null,
  title    text not null,
  planned  bigint not null check (planned >= 0),
  primary key (user_id, plan_id, id),
  foreign key (user_id, plan_id) references plans on delete cascade
);

create table plan_links (
  user_id  uuid not null,
  plan_id  text not null,
  id       text not null,
  position integer not null,
  url      text not null,
  primary key (user_id, plan_id, id),
  foreign key (user_id, plan_id) references plans on delete cascade
);

create table transactions (
  user_id  uuid not null,
  plan_id  text not null,
  id       text not null,
  position integer not null,
  kind     text not null check (kind in ('deposit', 'withdraw', 'spend')),
  date     date not null,
  amount   bigint not null check (amount > 0),
  note     text not null default '',
  item_id  text,
  primary key (user_id, plan_id, id),
  foreign key (user_id, plan_id) references plans on delete cascade,
  -- Deleting a budget item keeps the spending, just without an item.
  foreign key (user_id, plan_id, item_id) references plan_items on delete set null (item_id)
);
