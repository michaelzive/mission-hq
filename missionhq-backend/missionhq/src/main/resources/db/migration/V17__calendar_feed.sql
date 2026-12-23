-- A kid's private calendar link (iCalendar), for a family calendar such as Skylight. The token is the only secret in the
-- link. It is kept readable so parents can copy the link again; it only ever gives read access to mission titles.
create table calendar_feed (
  kid_id bigint primary key references kid(id) on delete cascade,
  token varchar(64) not null unique,
  created_at timestamptz not null default now()
);
