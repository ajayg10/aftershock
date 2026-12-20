-- Synthetic schema & seed data for AFTERSHOCK isolated Chaos Lab
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('standard', 'pro', 'enterprise')),
  credit_limit_cents INTEGER NOT NULL CHECK (credit_limit_cents >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  sku TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  total_cents INTEGER NOT NULL CHECK (total_cents > 0),
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'pending', 'cancelled')),
  correlation_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_correlation_id ON orders(correlation_id);

INSERT INTO users (id, email, full_name, tier, credit_limit_cents) VALUES
  ('u-1001', 'ada.lovelace@synthetic.local', 'Ada Lovelace', 'enterprise', 500000),
  ('u-1002', 'grace.hopper@synthetic.local', 'Grace Hopper', 'enterprise', 500000),
  ('u-1003', 'alan.turing@synthetic.local', 'Alan Turing', 'pro', 250000),
  ('u-1004', 'margaret.hamilton@synthetic.local', 'Margaret Hamilton', 'pro', 250000),
  ('u-1005', 'barbara.liskov@synthetic.local', 'Barbara Liskov', 'standard', 100000),
  ('u-1006', 'donald.knuth@synthetic.local', 'Donald Knuth', 'standard', 100000)
ON CONFLICT (id) DO NOTHING;

INSERT INTO orders (id, user_id, sku, quantity, total_cents, status, correlation_id) VALUES
  ('ord-seed-001', 'u-1001', 'sensor-node', 2, 9800, 'confirmed', 'seed-corr-001'),
  ('ord-seed-002', 'u-1002', 'gateway-unit', 1, 14900, 'confirmed', 'seed-corr-002'),
  ('ord-seed-003', 'u-1003', 'edge-relay', 3, 8700, 'confirmed', 'seed-corr-003')
ON CONFLICT (id) DO NOTHING;
