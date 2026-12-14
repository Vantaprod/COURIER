-- Migration 004: Add photo_url for partner-submitted proof photos

ALTER TABLE proof_of_delivery
  ADD COLUMN photo_url text;