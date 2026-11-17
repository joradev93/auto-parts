-- A negative markup would quote below the dealer price. Markups are set by
-- hand-written SQL (no admin panel), so guard against typos in the DB.
ALTER TABLE dealers
  ADD CONSTRAINT chk_dealers_markup_percent CHECK (markup_percent >= 0);
