-- When saving begins. Empty means from the day the plan was made.
alter table plans add column save_from date;
alter table plans add constraint plans_save_from check (save_from < deadline);
