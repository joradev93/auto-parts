-- A car search for the customer's VIN car remembers that car, so an order from
-- its cards is linked to the VIN car only when the search was for it
-- (docs/superpowers/specs/2026-11-19-vin-decoding-design.md, section 7).
ALTER TABLE search_log
  ADD COLUMN chat_vehicle_id INT UNSIGNED NULL;
