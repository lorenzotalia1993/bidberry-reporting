-- Migration: add Perion provider support
-- Run this against your database before deploying the Perion integration

-- Tracking table for Perion fetches (same pattern as nexify_fetches)
CREATE TABLE IF NOT EXISTS perion_fetches (
  id          bigserial PRIMARY KEY,
  date        date NOT NULL,
  breakdown   text NOT NULL,  -- 'daily' | 'hourly'
  status      text NOT NULL DEFAULT 'SUCCESS',
  records     integer,
  fetched_at  timestamptz DEFAULT now(),
  UNIQUE (date, breakdown)
);

CREATE INDEX IF NOT EXISTS idx_perion_fetches_date ON perion_fetches(date);
