-- Payments module tables. payer_id and subscriber_id are ids of other modules, deliberately not foreign keys.

-- One attempt to pay. Written before anyone is sent to Paystack. Amounts are in kobo.
CREATE TABLE payment_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE,
  payer_id uuid NOT NULL,
  subscriber_type text NOT NULL CHECK (subscriber_type IN ('school', 'student')),
  subscriber_id uuid NOT NULL,
  -- renew: starts when the time already paid for ends. add: more places for a school, from now until its plan ends.
  kind text NOT NULL CHECK (kind IN ('renew', 'add')),
  seats int NOT NULL CHECK (seats BETWEEN 1 AND 5000),
  days int NOT NULL CHECK (days BETWEEN 1 AND 400),
  amount_kobo bigint NOT NULL CHECK (amount_kobo > 0),
  -- review: Paystack took a different amount from the one asked for. A person has to look.
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired', 'refunded', 'review')),
  test_mode boolean NOT NULL,
  checkout_url text,
  channel text,
  created_at timestamptz NOT NULL,
  checked_at timestamptz,
  paid_at timestamptz,
  CONSTRAINT payment_orders_paid_date CHECK (status NOT IN ('paid', 'refunded') OR paid_at IS NOT NULL)
);
CREATE INDEX payment_orders_pending ON payment_orders (created_at) WHERE status = 'pending';
CREATE INDEX payment_orders_recent ON payment_orders (created_at DESC);
CREATE INDEX payment_orders_payer ON payment_orders (payer_id, created_at DESC);

-- The time each paid order bought. An order can only ever buy one.
CREATE TABLE access_periods (
  order_id uuid PRIMARY KEY REFERENCES payment_orders (id) ON DELETE CASCADE,
  subscriber_type text NOT NULL,
  subscriber_id uuid NOT NULL,
  seats int NOT NULL,
  amount_kobo bigint NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  revoked boolean NOT NULL DEFAULT false,
  reminded boolean NOT NULL DEFAULT false,
  CHECK (ends_at > starts_at)
);
CREATE INDEX access_periods_subscriber ON access_periods (subscriber_type, subscriber_id, ends_at);
CREATE INDEX access_periods_ends ON access_periods (ends_at);

-- When each student's free days began: the first time they opened the app after payments were switched on.
CREATE TABLE payment_trials (
  user_id uuid PRIMARY KEY,
  started_at timestamptz NOT NULL
);
