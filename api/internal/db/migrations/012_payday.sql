-- The day of the month the user's income comes on. Empty means payments are counted from any day.
alter table settings add column payday smallint check (payday between 1 and 31);
