-- Cauvery Delta Mobility — Extended Core Cauvery Delta PostGIS Schema & Seed Migration
-- Scope: Strictly Thanjavur, Tiruvarur, Nagapattinam, and Mayiladuthurai districts, Tamil Nadu, India
-- Service types: MENS_RIDES | WOMEN_SAFETY_PLUS
-- Vehicle types: GEAR_BIKE | SCOOTY

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS public.cauvery_delta_locations (
  id TEXT PRIMARY KEY,
  name_en TEXT NOT NULL,
  name_ta TEXT NOT NULL,
  category TEXT NOT NULL CHECK (
    category IN ('TOWN', 'VILLAGE', 'STREET', 'LANDMARK', 'TRANSIT', 'HOSPITAL', 'COLLEGE', 'TEMPLE')
  ),
  district TEXT NOT NULL CHECK (
    district IN ('Thanjavur', 'Tiruvarur', 'Nagapattinam', 'Mayiladuthurai')
  ),
  taluk TEXT NOT NULL,
  block TEXT NOT NULL,
  panchayat_or_ward TEXT NOT NULL,
  locality TEXT NOT NULL,
  pin_code TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN 9.0 AND 13.0),
  lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN 77.0 AND 81.0),
  road_class TEXT NOT NULL CHECK (
    road_class IN ('MAIN_ROAD', 'VILLAGE_ROAD', 'INTERNAL_STREET', 'HIGHWAY_CONNECTOR')
  ),
  source TEXT NOT NULL,
  geom GEOGRAPHY(POINT, 4326) GENERATED ALWAYS AS (
    ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cauvery_delta_geom
  ON public.cauvery_delta_locations USING GIST (geom);

CREATE INDEX IF NOT EXISTS idx_cauvery_delta_district_taluk
  ON public.cauvery_delta_locations (district, taluk);

CREATE INDEX IF NOT EXISTS idx_cauvery_delta_name_en_trgm
  ON public.cauvery_delta_locations USING GIN (name_en gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_cauvery_delta_name_ta_trgm
  ON public.cauvery_delta_locations USING GIN (name_ta gin_trgm_ops);

CREATE OR REPLACE FUNCTION public.nearest_cauvery_delta_locations(
  p_lat DOUBLE PRECISION,
  p_lng DOUBLE PRECISION,
  p_limit INTEGER DEFAULT 5
)
RETURNS TABLE (
  id TEXT,
  name_en TEXT,
  name_ta TEXT,
  district TEXT,
  taluk TEXT,
  pin_code TEXT,
  distance_meters DOUBLE PRECISION
)
LANGUAGE SQL
STABLE
AS $$
  SELECT
    l.id,
    l.name_en,
    l.name_ta,
    l.district,
    l.taluk,
    l.pin_code,
    ST_Distance(l.geom, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography) AS distance_meters
  FROM public.cauvery_delta_locations l
  ORDER BY l.geom <-> ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography
  LIMIT GREATEST(1, LEAST(p_limit, 25));
$$;
