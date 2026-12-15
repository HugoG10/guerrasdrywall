CREATE TABLE users (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);

CREATE TABLE business_settings (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  company_name TEXT NOT NULL DEFAULT 'Guerras Drywall Inc',
  address_line1 TEXT NOT NULL DEFAULT '',
  address_line2 TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  postal_code TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT 'US',
  phone TEXT NOT NULL DEFAULT '(909) 761-1858',
  email TEXT NOT NULL DEFAULT 'guerrasdrywallinc@gmail.com',
  website TEXT NOT NULL DEFAULT 'https://guerrasdrywall.com',
  license_number TEXT NOT NULL DEFAULT '',
  payment_terms_days INT NOT NULL DEFAULT 15 CHECK (payment_terms_days >= 0 AND payment_terms_days <= 365),
  estimate_valid_days INT NOT NULL DEFAULT 30 CHECK (estimate_valid_days >= 1 AND estimate_valid_days <= 365),
  invoice_prefix TEXT NOT NULL DEFAULT 'INV-',
  estimate_prefix TEXT NOT NULL DEFAULT 'EST-',
  next_invoice_seq INT NOT NULL DEFAULT 1001 CHECK (next_invoice_seq > 0),
  next_estimate_seq INT NOT NULL DEFAULT 1001 CHECK (next_estimate_seq > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  timezone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  tax_label TEXT NOT NULL DEFAULT 'Tax',
  payment_instructions TEXT NOT NULL DEFAULT 'Pay by Zelle, check, cash, or ACH as arranged. Contact Guerras Drywall Inc. for payment details. Do not send credit card numbers by email.',
  default_terms TEXT NOT NULL DEFAULT 'This document is an estimate or invoice for drywall services. Accepting an estimate is not a construction contract. Work is scheduled after approval. Payment is due by the date shown.',
  logo_path TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO business_settings (id) VALUES (1);

CREATE TABLE customers (
  id BIGSERIAL PRIMARY KEY,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  company_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  billing_line1 TEXT NOT NULL DEFAULT '',
  billing_line2 TEXT NOT NULL DEFAULT '',
  billing_city TEXT NOT NULL DEFAULT '',
  billing_state TEXT NOT NULL DEFAULT '',
  billing_postal TEXT NOT NULL DEFAULT '',
  billing_country TEXT NOT NULL DEFAULT 'US',
  notes TEXT NOT NULL DEFAULT '',
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (length(trim(first_name || last_name || company_name)) > 0)
);

CREATE INDEX customers_active_idx ON customers (archived_at, company_name, last_name);

CREATE TABLE job_sites (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES customers (id),
  label TEXT NOT NULL DEFAULT '',
  line1 TEXT NOT NULL DEFAULT '',
  line2 TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  postal_code TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT 'US',
  notes TEXT NOT NULL DEFAULT '',
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX job_sites_customer_idx ON job_sites (customer_id);

CREATE TABLE services (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL CHECK (unit IN ('sq_ft', 'lin_ft', 'sheet', 'hour', 'day', 'flat', 'each')),
  unit_price_cents INT CHECK (unit_price_cents IS NULL OR unit_price_cents >= 0),
  taxable BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO services (name, description, unit, unit_price_cents, taxable, sort_order)
SELECT name, description, unit, NULL, FALSE, sort_order
FROM (VALUES
  ('Drywall installation', 'Hang and finish drywall for the areas described in the scope.', 'sq_ft', 10),
  ('Drywall hanging', 'Hang drywall only. Finishing is quoted separately unless noted.', 'sq_ft', 20),
  ('Taping and mudding', 'Tape and coat joints and fasteners.', 'sq_ft', 30),
  ('Drywall finishing', 'Finish drywall ready for primer or texture.', 'sq_ft', 40),
  ('Level 4 finish', 'Standard painted-wall finish. Confirm the level in the scope.', 'sq_ft', 50),
  ('Level 5 finish', 'Skim coat for critical light. Confirm the level in the scope.', 'sq_ft', 60),
  ('Texture matching', 'Match the existing wall or ceiling texture as closely as practical.', 'sq_ft', 70),
  ('Smooth wall finishing', 'Smooth finish ready for primer.', 'sq_ft', 80),
  ('Drywall patching', 'Patch described damage.', 'flat', 90),
  ('Ceiling repair', 'Repair the described ceiling area.', 'sq_ft', 100),
  ('Water damage repair', 'Remove and replace damaged drywall described in the scope.', 'sq_ft', 110),
  ('Demolition', 'Remove existing drywall or finishes described in the scope.', 'sq_ft', 120),
  ('Material delivery', 'Deliver drywall materials to the job site.', 'flat', 130),
  ('Labor', 'Labor billed by the hour.', 'hour', 140)
) AS seed(name, description, unit, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM services);

CREATE TABLE estimates (
  id BIGSERIAL PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  customer_id BIGINT NOT NULL REFERENCES customers (id),
  job_site_id BIGINT REFERENCES job_sites (id),
  project_name TEXT NOT NULL DEFAULT '',
  estimate_date DATE NOT NULL,
  expiration_date DATE,
  scope_of_work TEXT NOT NULL DEFAULT '',
  customer_notes TEXT NOT NULL DEFAULT '',
  internal_notes TEXT NOT NULL DEFAULT '',
  terms TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none', 'percent', 'fixed')),
  discount_bps INT CHECK (discount_bps IS NULL OR (discount_bps >= 0 AND discount_bps <= 10000)),
  discount_fixed_cents INT CHECK (discount_fixed_cents IS NULL OR discount_fixed_cents >= 0),
  tax_bps INT CHECK (tax_bps IS NULL OR (tax_bps >= 0 AND tax_bps <= 10000)),
  subtotal_cents INT NOT NULL DEFAULT 0,
  discount_cents INT NOT NULL DEFAULT 0,
  tax_cents INT NOT NULL DEFAULT 0,
  total_cents INT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'viewed', 'accepted', 'declined', 'converted')),
  public_token TEXT NOT NULL UNIQUE,
  link_disabled_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  viewed_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  accepted_by_name TEXT,
  accepted_version INT,
  acceptance_text TEXT,
  acceptance_ip TEXT,
  declined_at TIMESTAMPTZ,
  declined_reason TEXT,
  version INT NOT NULL DEFAULT 1,
  customer_snapshot JSONB NOT NULL,
  converted_invoice_id BIGINT,
  created_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX estimates_customer_idx ON estimates (customer_id);
CREATE INDEX estimates_status_idx ON estimates (status, estimate_date DESC);

CREATE TABLE estimate_items (
  id BIGSERIAL PRIMARY KEY,
  estimate_id BIGINT NOT NULL REFERENCES estimates (id) ON DELETE CASCADE,
  sort_order INT NOT NULL,
  service_id BIGINT REFERENCES services (id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  quantity NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL,
  unit_price_cents INT NOT NULL,
  line_total_cents INT NOT NULL,
  taxable BOOLEAN NOT NULL DEFAULT FALSE,
  labor_cost_cents INT CHECK (labor_cost_cents IS NULL OR labor_cost_cents >= 0),
  material_cost_cents INT CHECK (material_cost_cents IS NULL OR material_cost_cents >= 0),
  show_costs BOOLEAN NOT NULL DEFAULT FALSE,
  kind TEXT NOT NULL DEFAULT 'item' CHECK (kind IN ('item', 'deduction'))
);

CREATE TABLE estimate_schedules (
  id BIGSERIAL PRIMARY KEY,
  estimate_id BIGINT NOT NULL REFERENCES estimates (id) ON DELETE CASCADE,
  sort_order INT NOT NULL,
  label TEXT NOT NULL,
  percent_bps INT CHECK (percent_bps IS NULL OR (percent_bps >= 0 AND percent_bps <= 10000)),
  amount_cents INT CHECK (amount_cents IS NULL OR amount_cents >= 0)
);

CREATE TABLE invoices (
  id BIGSERIAL PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  customer_id BIGINT NOT NULL REFERENCES customers (id),
  job_site_id BIGINT REFERENCES job_sites (id),
  estimate_id BIGINT REFERENCES estimates (id),
  parent_invoice_id BIGINT REFERENCES invoices (id),
  billing_type TEXT NOT NULL DEFAULT 'standard' CHECK (billing_type IN ('standard', 'deposit', 'progress', 'change_order', 'final')),
  project_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  invoice_date DATE NOT NULL,
  due_date DATE,
  customer_notes TEXT NOT NULL DEFAULT '',
  internal_notes TEXT NOT NULL DEFAULT '',
  terms TEXT NOT NULL DEFAULT '',
  payment_instructions TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none', 'percent', 'fixed')),
  discount_bps INT CHECK (discount_bps IS NULL OR (discount_bps >= 0 AND discount_bps <= 10000)),
  discount_fixed_cents INT CHECK (discount_fixed_cents IS NULL OR discount_fixed_cents >= 0),
  tax_bps INT CHECK (tax_bps IS NULL OR (tax_bps >= 0 AND tax_bps <= 10000)),
  subtotal_cents INT NOT NULL DEFAULT 0,
  discount_cents INT NOT NULL DEFAULT 0,
  tax_cents INT NOT NULL DEFAULT 0,
  total_cents INT NOT NULL DEFAULT 0,
  amount_paid_cents INT NOT NULL DEFAULT 0 CHECK (amount_paid_cents >= 0),
  balance_cents INT NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'viewed', 'partially_paid', 'paid', 'void')),
  public_token TEXT NOT NULL UNIQUE,
  link_disabled_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  viewed_at TIMESTAMPTZ,
  voided_at TIMESTAMPTZ,
  void_reason TEXT,
  version INT NOT NULL DEFAULT 1,
  customer_snapshot JSONB NOT NULL,
  created_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX invoices_customer_idx ON invoices (customer_id);
CREATE INDEX invoices_estimate_idx ON invoices (estimate_id);
CREATE INDEX invoices_status_idx ON invoices (status, invoice_date DESC);
CREATE INDEX invoices_due_idx ON invoices (due_date);

ALTER TABLE estimates
  ADD CONSTRAINT estimates_converted_invoice_fk
  FOREIGN KEY (converted_invoice_id) REFERENCES invoices (id);

CREATE TABLE invoice_items (
  id BIGSERIAL PRIMARY KEY,
  invoice_id BIGINT NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  sort_order INT NOT NULL,
  service_id BIGINT REFERENCES services (id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  quantity NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL,
  unit_price_cents INT NOT NULL,
  line_total_cents INT NOT NULL,
  taxable BOOLEAN NOT NULL DEFAULT FALSE,
  labor_cost_cents INT CHECK (labor_cost_cents IS NULL OR labor_cost_cents >= 0),
  material_cost_cents INT CHECK (material_cost_cents IS NULL OR material_cost_cents >= 0),
  show_costs BOOLEAN NOT NULL DEFAULT FALSE,
  kind TEXT NOT NULL DEFAULT 'item' CHECK (kind IN ('item', 'deduction'))
);

CREATE TABLE payments (
  id BIGSERIAL PRIMARY KEY,
  invoice_id BIGINT NOT NULL REFERENCES invoices (id),
  amount_cents INT NOT NULL CHECK (amount_cents <> 0),
  method TEXT NOT NULL CHECK (method IN ('cash', 'check', 'zelle', 'ach', 'credit_card', 'other')),
  reference TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  paid_on DATE NOT NULL,
  processor TEXT,
  processor_reference TEXT,
  created_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX payments_invoice_idx ON payments (invoice_id);
CREATE INDEX payments_paid_on_idx ON payments (paid_on);

CREATE TABLE attachments (
  id BIGSERIAL PRIMARY KEY,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('estimate', 'invoice')),
  doc_id BIGINT NOT NULL,
  stored_name TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INT NOT NULL CHECK (byte_size > 0),
  visibility TEXT NOT NULL CHECK (visibility IN ('internal', 'customer')),
  created_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX attachments_doc_idx ON attachments (doc_type, doc_id);

CREATE TABLE document_versions (
  id BIGSERIAL PRIMARY KEY,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('estimate', 'invoice')),
  doc_id BIGINT NOT NULL,
  version INT NOT NULL,
  snapshot JSONB NOT NULL,
  created_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (doc_type, doc_id, version)
);

CREATE TABLE email_messages (
  id BIGSERIAL PRIMARY KEY,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('estimate', 'invoice')),
  doc_id BIGINT NOT NULL,
  to_address TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_preview TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  provider TEXT,
  provider_id TEXT,
  error TEXT,
  created_by BIGINT REFERENCES users (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX email_messages_doc_idx ON email_messages (doc_type, doc_id, created_at DESC);

CREATE TABLE audit_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users (id),
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id BIGINT,
  details JSONB NOT NULL DEFAULT '{}',
  ip TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);

CREATE TABLE form_submissions (
  idempotency_key TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users (id),
  resource_type TEXT NOT NULL,
  resource_id BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
