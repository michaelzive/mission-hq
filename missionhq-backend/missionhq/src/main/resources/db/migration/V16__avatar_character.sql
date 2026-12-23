-- The kid's 3D character. Null character = the classic drawn avatar; a null colour = the character's original paint.
-- Characters ship with the kid app (character-manifest.ts), so the id is not checked against a table here.
alter table avatar
  add column character_id varchar(40),
  add column main_colour int,
  add column trim_colour int,
  add column accent_colour int;
