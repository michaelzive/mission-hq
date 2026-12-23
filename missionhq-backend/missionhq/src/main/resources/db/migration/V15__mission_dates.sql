-- First and last day a daily or weekly mission shows, both inclusive; null = open-ended. A bonus mission has its bonus_date.
alter table behaviour add column start_date date;
alter table behaviour add column end_date date;
alter table behaviour add constraint ck_behaviour_dates check (end_date >= start_date);
