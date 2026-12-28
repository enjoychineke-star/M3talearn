-- Phase 5: Payment Gateway Transactions & Invoicing
CREATE TABLE payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE CHECK (char_length(reference) BETWEEN 3 AND 120),
  subscriber_type text NOT NULL CHECK (subscriber_type IN ('school', 'student')),
  subscriber_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('paystack', 'flutterwave', 'manual')),
  amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
  currency text NOT NULL DEFAULT 'NGN' CHECK (char_length(currency) BETWEEN 2 AND 10),
  plan text NOT NULL CHECK (plan IN ('pro', 'school', 'campus')),
  seats int NOT NULL DEFAULT 1 CHECK (seats >= 1),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'successful', 'failed')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_transactions_subscriber ON payment_transactions (subscriber_type, subscriber_id);
CREATE INDEX payment_transactions_reference ON payment_transactions (reference);
