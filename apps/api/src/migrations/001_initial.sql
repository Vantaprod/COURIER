CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TYPE courier_role AS ENUM ('CUSTOMER', 'RIDER', 'DISPATCHER', 'ADMIN');
CREATE TYPE delivery_state AS ENUM (
  'CREATED',
  'PAYMENT_PENDING',
  'CONFIRMED',
  'SEARCHING_FOR_RIDER',
  'RIDER_ASSIGNED',
  'RIDER_EN_ROUTE_TO_PICKUP',
  'RIDER_ARRIVED_AT_PICKUP',
  'PARCEL_PICKED_UP',
  'IN_TRANSIT',
  'RIDER_ARRIVED_AT_DESTINATION',
  'DELIVERED',
  'CANCELLED',
  'FAILED',
  'RETURN_REQUESTED',
  'RETURN_IN_TRANSIT',
  'RETURNED',
  'DELIVERY_DISPUTED'
);

CREATE TABLE app_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  full_name text NOT NULL,
  role courier_role NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE refresh_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_users(id),
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX active_refresh_sessions
  ON refresh_sessions(user_id, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE rider_profiles (
  user_id uuid PRIMARY KEY REFERENCES app_users(id),
  public_name text NOT NULL,
  vehicle_label text,
  available boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES app_users(id),
  tracking_code text NOT NULL UNIQUE,
  external_order_reference text,
  integration_source text,
  parcel_description text,
  pickup_address text NOT NULL,
  pickup_point geometry(Point, 4326) NOT NULL,
  pickup_contact_name text,
  pickup_contact_phone text,
  destination_address text NOT NULL,
  destination_point geometry(Point, 4326) NOT NULL,
  destination_contact_name text,
  destination_contact_phone text,
  delivery_instructions text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL UNIQUE REFERENCES shipments(id),
  state delivery_state NOT NULL DEFAULT 'CREATED',
  current_rider_id uuid REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE delivery_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES deliveries(id),
  rider_id uuid NOT NULL REFERENCES app_users(id),
  assigned_by uuid REFERENCES app_users(id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  ended_at timestamptz,
  tracking_enabled boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX one_active_assignment_per_delivery
  ON delivery_assignments(delivery_id) WHERE ended_at IS NULL;
CREATE INDEX active_assignments_by_rider
  ON delivery_assignments(rider_id) WHERE ended_at IS NULL;

CREATE TABLE delivery_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES deliveries(id),
  actor_id uuid REFERENCES app_users(id),
  event_type text NOT NULL,
  from_state delivery_state,
  to_state delivery_state,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX delivery_events_timeline ON delivery_events(delivery_id, recorded_at);

CREATE TABLE rider_locations (
  id bigserial PRIMARY KEY,
  client_event_id uuid NOT NULL,
  rider_id uuid NOT NULL REFERENCES app_users(id),
  delivery_id uuid REFERENCES deliveries(id),
  point geography(Point, 4326) NOT NULL,
  accuracy_meters real NOT NULL,
  heading_degrees real,
  speed_meters_per_second real,
  recorded_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  device_status text,
  network_status text,
  UNIQUE (rider_id, client_event_id)
);
CREATE INDEX rider_locations_delivery_latest
  ON rider_locations(delivery_id, recorded_at DESC);
CREATE INDEX rider_locations_retention ON rider_locations(recorded_at);

CREATE TABLE tracking_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES deliveries(id),
  customer_id uuid NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX active_tracking_sessions
  ON tracking_sessions(delivery_id, customer_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE parcel_handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES deliveries(id),
  from_rider_id uuid NOT NULL REFERENCES app_users(id),
  to_rider_id uuid NOT NULL REFERENCES app_users(id),
  status text NOT NULL CHECK (status IN ('PENDING', 'CONFIRMED', 'REJECTED')),
  initiated_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  confirmed_by uuid REFERENCES app_users(id),
  notes text
);

CREATE TABLE proof_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL REFERENCES deliveries(id),
  rider_id uuid NOT NULL REFERENCES app_users(id),
  object_key text NOT NULL UNIQUE,
  content_type text NOT NULL,
  expected_checksum text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE TABLE proof_of_delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL UNIQUE REFERENCES deliveries(id),
  uploaded_by uuid NOT NULL REFERENCES app_users(id),
  object_key text NOT NULL UNIQUE,
  content_type text NOT NULL,
  checksum text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE integration_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL,
  external_event_id text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (source, external_event_id)
);
