-- When a budget item must be paid. Empty means by the plan's deadline.
alter table plan_items add column due date;
