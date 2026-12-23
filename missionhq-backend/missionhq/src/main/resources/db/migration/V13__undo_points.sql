-- An undo is a CORRECTION row pointing at the entry it cancels; the ledger itself stays append-only. Unique, so two
-- parents tapping undo at the same moment can't take the points back twice.
alter table point_entry add column reverses_id bigint unique references point_entry(id);
