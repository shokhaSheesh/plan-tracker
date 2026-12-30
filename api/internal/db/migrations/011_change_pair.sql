-- Moving money changes two plans. Each of the two changes points at the other, and they are undone together.
alter table changes add column pair bigint;
