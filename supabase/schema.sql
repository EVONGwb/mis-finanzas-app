-- BORRADOR LOCAL: esquema objetivo para la primera migracion de Mis Finanzas.
-- No ejecutar en produccion sin validar el inventario real, los datos y el plan de corte.
-- Fuente revisada: backend/src/models y backend/src/routes. No se consulto MongoDB.
--
-- El codigo define 19 modelos Mongoose. Atlas confirma 18 colecciones reales
-- en la base activa; IncomeReceipt aun no tiene coleccion fuente.
-- Home exporta cinco modelos. Las tablas de pagos y home_members son tablas
-- relacionales nuevas, no colecciones fuente adicionales.
-- Los nombres de coleccion fuente deben contrastarse con listCollections antes
-- de importar; la lista confirmada esta documentada en el plan de migracion.
--
-- Los IDs del origen se conservan como text. La autenticacion sigue siendo
-- gestionada por la API: users conserva password_hash/google_id; no se usa
-- auth.users ni se definen tablas de Open Banking/tarjetas.
-- La API de confianza usa exclusivamente la clave de servidor (service_role).

begin;

create schema if not exists migration_private;

-- No exponer tablas por PostgREST a clientes publicos o sesiones de usuario.
revoke all on schema public from public, anon, authenticated;
grant usage on schema public to service_role;
revoke all on schema migration_private from public, anon, authenticated;
grant usage on schema migration_private to service_role;

-- Mongoose User -> users (fuente habitual: users).
create table public.users (
  id text primary key check (length(id) > 0),
  email text not null,
  name text not null default '',
  role text not null default 'user',
  password_hash text,
  google_id text,
  avatar text,
  biometric_enabled boolean not null default false,
  webauthn_credentials jsonb not null default '[]'::jsonb
    check (jsonb_typeof(webauthn_credentials) = 'array'),
  webauthn_current_challenge jsonb,
  currency text not null default 'EUR',
  stripe_customer_id text,
  stripe_subscription_id text,
  subscription_status text not null default 'inactive',
  current_period_end timestamptz,
  promo_used boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index users_email_lower_uidx on public.users (lower(email));
create unique index users_google_id_uidx on public.users (google_id) where google_id is not null;

-- Mongoose Company -> companies. Embedded configuration remains jsonb.
create table public.companies (
  id text primary key check (length(id) > 0),
  user_id text not null references public.users(id) on delete restrict,
  name text not null check (length(name) <= 100),
  hourly_rate_default numeric not null check (hourly_rate_default >= 0),
  night_hourly_rate_default numeric not null default 0 check (night_hourly_rate_default >= 0),
  is_active boolean not null default true,
  deductions jsonb not null default '{"commonContingencies":4.85,"unemploymentAccident":1.65,"irpf":20,"other":0,"otherConcept":""}'::jsonb
    check (jsonb_typeof(deductions) = 'object'),
  supplements jsonb not null default '{"benefits":0,"agreementBonus":0,"proratedPayments":0,"voluntaryImprovement":0,"other":0,"otherConcept":""}'::jsonb
    check (jsonb_typeof(supplements) = 'object'),
  limit_rule jsonb not null default '{"enabled":false,"amount":1600}'::jsonb
    check (jsonb_typeof(limit_rule) = 'object'),
  description text check (length(description) <= 500),
  monthly_overrides jsonb not null default '[]'::jsonb
    check (jsonb_typeof(monthly_overrides) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint companies_user_name_uk unique (user_id, name)
);
create index companies_user_id_idx on public.companies (user_id);

-- Mongoose WorkEntry -> workentries.
create table public.work_entries (
  id text primary key check (length(id) > 0),
  user_id text not null references public.users(id) on delete restrict,
  company_id text not null references public.companies(id) on delete restrict,
  work_date timestamptz not null default now(),
  hours numeric not null check (hours >= 0.1 and hours <= 24),
  normal_hours numeric not null default 0,
  night_hours numeric not null default 0,
  hourly_rate numeric not null default 0 check (hourly_rate >= 0),
  night_hourly_rate numeric not null default 0 check (night_hourly_rate >= 0),
  total numeric not null default 0,
  notes text check (length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint work_entries_day_night_hours_check
    check (normal_hours >= 0 and night_hours >= 0 and normal_hours + night_hours <= 24)
);
create index work_entries_user_date_idx on public.work_entries (user_id, work_date desc);
create index work_entries_company_date_idx on public.work_entries (company_id, work_date desc);

-- Mongoose Expense -> expenses. Expenses remain manually registered.
create table public.expenses (
  id text primary key check (length(id) > 0),
  user_id text not null references public.users(id) on delete restrict,
  expense_date timestamptz not null,
  amount numeric not null check (amount >= 0),
  category text not null default 'general',
  concept text not null default '',
  payment_method text not null default 'cash',
  expense_type text not null default 'daily' check (expense_type in ('daily', 'monthly')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index expenses_user_date_idx on public.expenses (user_id, expense_date desc);
create index expenses_user_type_date_idx on public.expenses (user_id, expense_type, expense_date desc);

-- Mongoose Income -> incomes.
create table public.incomes (
  id text primary key check (length(id) > 0),
  user_id text not null references public.users(id) on delete restrict,
  income_date timestamptz not null,
  amount numeric not null check (amount >= 0),
  category text not null default 'salary',
  concept text not null default '',
  source text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index incomes_user_date_idx on public.incomes (user_id, income_date desc);

-- Mongoose IncomeReceipt -> incomereceipts.
create table public.income_receipts (
  id text primary key check (length(id) > 0),
  user_id text not null references public.users(id) on delete restrict,
  company_id text not null references public.companies(id) on delete restrict,
  year integer not null check (year between 1970 and 3000),
  month integer not null check (month between 1 and 12),
  amount_received numeric not null check (amount_received >= 0),
  payroll_amount numeric not null default 0 check (payroll_amount >= 0),
  extra_amount numeric not null default 0 check (extra_amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint income_receipts_user_company_period_uk unique (user_id, company_id, year, month)
);
create index income_receipts_company_id_idx on public.income_receipts (company_id);
create index income_receipts_period_idx on public.income_receipts (user_id, year desc, month desc);

-- Mongoose BankMovement -> bankmovements. The source relation is polymorphic:
-- related_model + related_id can target four tables and therefore cannot be a
-- normal PostgreSQL foreign key without changing the existing API contract.
create table public.bank_movements (
  id text primary key check (length(id) > 0),
  user_id text not null references public.users(id) on delete restrict,
  movement_type text not null check (movement_type in ('income', 'expense')),
  category text not null,
  description text not null,
  amount numeric not null,
  movement_date timestamptz not null default now(),
  related_id text,
  related_model text check (related_model in ('MonthlyClosing', 'Expense', 'MonthlyExpenseInstance', 'IncomeReceipt')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index bank_movements_user_date_idx on public.bank_movements (user_id, movement_date desc);
create index bank_movements_user_type_date_idx on public.bank_movements (user_id, movement_type, movement_date desc);
create index bank_movements_related_idx on public.bank_movements (related_model, related_id)
  where related_model is not null and related_id is not null;

-- Mongoose MonthlyClosing -> monthlyclosings. Details is an embedded document.
create table public.monthly_closings (
  id text primary key check (length(id) > 0),
  user_id text not null references public.users(id) on delete restrict,
  month integer not null check (month between 1 and 12),
  year integer not null,
  total_amount numeric not null,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  closed_at timestamptz not null default now(),
  is_locked boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint monthly_closings_user_period_uk unique (user_id, month, year)
);
create index monthly_closings_period_idx on public.monthly_closings (user_id, year desc, month desc);

-- Mongoose MonthlyExpenseTemplate -> monthlyexpensetemplates.
create table public.monthly_expense_templates (
  id text primary key check (length(id) > 0),
  user_id text not null references public.users(id) on delete restrict,
  name text not null,
  category text not null default 'mensual',
  default_amount numeric not null check (default_amount >= 0),
  due_day integer not null check (due_day between 1 and 31),
  is_active boolean not null default true,
  is_variable boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index monthly_expense_templates_user_active_idx on public.monthly_expense_templates (user_id, is_active);

-- Mongoose MonthlyExpenseInstance -> monthlyexpenseinstances.
create table public.monthly_expense_instances (
  id text primary key check (length(id) > 0),
  user_id text not null references public.users(id) on delete restrict,
  template_id text not null references public.monthly_expense_templates(id) on delete restrict,
  month integer not null check (month between 1 and 12),
  year integer not null,
  status text not null default 'pending' check (status in ('pending', 'confirmed')),
  confirmed_at timestamptz,
  amount numeric not null,
  bank_movement_id text references public.bank_movements(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint monthly_expense_instances_template_period_uk unique (template_id, month, year)
);
create index monthly_expense_instances_user_period_idx on public.monthly_expense_instances (user_id, year desc, month desc);

-- Mongoose Debt -> debts; embedded payments are normalized below.
create table public.debts (
  id text primary key check (length(id) > 0),
  user_id text not null references public.users(id) on delete restrict,
  name text not null check (length(name) <= 100),
  creditor text check (length(creditor) <= 100),
  total_amount numeric not null check (total_amount >= 0.01),
  start_date timestamptz not null default now(),
  due_date timestamptz,
  description text check (length(description) <= 500),
  status text not null default 'active' check (status in ('active', 'paid')),
  tracking_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index debts_user_id_idx on public.debts (user_id);
create unique index debts_tracking_code_uidx on public.debts (tracking_code) where tracking_code is not null;

create table public.debt_payments (
  id text primary key check (length(id) > 0),
  debt_id text not null references public.debts(id) on delete restrict,
  amount numeric not null check (amount >= 0.01),
  payment_date timestamptz not null default now(),
  note text check (length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index debt_payments_debt_date_idx on public.debt_payments (debt_id, payment_date desc);

-- Mongoose Credit -> credits; embedded payments are normalized below.
create table public.credits (
  id text primary key check (length(id) > 0),
  user_id text not null references public.users(id) on delete restrict,
  name text not null check (length(name) <= 100),
  debtor text not null check (length(debtor) <= 100),
  total_amount numeric not null check (total_amount >= 0.01),
  start_date timestamptz not null default now(),
  due_date timestamptz,
  description text check (length(description) <= 500),
  status text not null default 'active' check (status in ('active', 'paid')),
  tracking_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index credits_user_id_idx on public.credits (user_id);
create unique index credits_tracking_code_uidx on public.credits (tracking_code) where tracking_code is not null;

create table public.credit_payments (
  id text primary key check (length(id) > 0),
  credit_id text not null references public.credits(id) on delete restrict,
  amount numeric not null check (amount >= 0.01),
  payment_date timestamptz not null default now(),
  note text check (length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index credit_payments_credit_date_idx on public.credit_payments (credit_id, payment_date desc);

-- Mongoose DeudaTracking -> deudatrackings (public lookup code for a loan).
create table public.deuda_trackings (
  id text primary key check (length(id) > 0),
  user_id text references public.users(id) on delete set null,
  cliente_codigo text not null check (length(cliente_codigo) between 6 and 64),
  total numeric not null check (total >= 0),
  pagado numeric not null default 0 check (pagado >= 0),
  fecha_inicio timestamptz not null default now(),
  fecha_fin timestamptz,
  estado text not null default 'activo' check (estado in ('activo', 'pagado')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint deuda_trackings_cliente_codigo_uk unique (cliente_codigo)
);
create index deuda_trackings_user_id_idx on public.deuda_trackings (user_id);

-- Mongoose AuditLog -> auditlogs. Actor/meta and before/after remain flexible JSON.
create table public.audit_logs (
  id text primary key check (length(id) > 0),
  actor jsonb check (actor is null or jsonb_typeof(actor) = 'object'),
  action text not null check (action in (
    'USER_CREATE', 'USER_UPDATE', 'USER_DELETE', 'USER_ROLE_CHANGE',
    'USER_PASSWORD_RESET', 'LOGIN_SUCCESS', 'LOGIN_FAILED', 'OTHER'
  )),
  entity text not null,
  entity_id text,
  message text,
  before_data jsonb,
  after_data jsonb,
  meta jsonb check (meta is null or jsonb_typeof(meta) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index audit_logs_created_at_idx on public.audit_logs (created_at desc);
create index audit_logs_action_created_idx on public.audit_logs (action, created_at desc);
create index audit_logs_entity_idx on public.audit_logs (entity, entity_id);

-- Mongoose Home -> homes. The members array is normalized to home_members.
create table public.homes (
  id text primary key check (length(id) > 0),
  name text not null default 'Nuestro Hogar',
  created_by text references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.home_members (
  home_id text not null references public.homes(id) on delete restrict,
  user_id text not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (home_id, user_id)
);
create index home_members_user_id_idx on public.home_members (user_id, home_id);

-- Mongoose HomeRequest -> homerequests.
create table public.home_requests (
  id text primary key check (length(id) > 0),
  from_user_id text not null references public.users(id) on delete restrict,
  to_user_id text not null references public.users(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index home_requests_to_status_idx on public.home_requests (to_user_id, status, created_at desc);
create index home_requests_from_status_idx on public.home_requests (from_user_id, status, created_at desc);

-- Mongoose HomeProduct -> homeproducts.
create table public.home_products (
  id text primary key check (length(id) > 0),
  home_id text not null references public.homes(id) on delete restrict,
  name text not null,
  category text not null default 'General',
  unit text not null default 'ud',
  stock numeric not null default 0 check (stock >= 0),
  target_stock numeric not null default 1 check (target_stock >= 1),
  min_stock numeric not null default 1 check (min_stock >= 0),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index home_products_home_name_idx on public.home_products (home_id, name);

-- Mongoose HomeShoppingItem -> homeshoppingitems.
create table public.home_shopping_items (
  id text primary key check (length(id) > 0),
  home_id text not null references public.homes(id) on delete restrict,
  product_name text not null,
  quantity numeric not null default 1 check (quantity >= 0.1),
  unit text not null default 'ud',
  status text not null default 'pending' check (status in ('pending', 'bought')),
  added_by text references public.users(id) on delete set null,
  bought_by text references public.users(id) on delete set null,
  bought_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index home_shopping_items_home_status_idx on public.home_shopping_items (home_id, status, created_at desc);

-- Mongoose HomePurchase -> homepurchases.
create table public.home_purchases (
  id text primary key check (length(id) > 0),
  home_id text not null references public.homes(id) on delete restrict,
  product_name text not null,
  quantity numeric not null,
  unit text,
  price numeric,
  buyer text references public.users(id) on delete set null,
  purchase_date timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index home_purchases_home_date_idx on public.home_purchases (home_id, purchase_date desc);

-- Archivo fuente privado. Importar documentos Mongo en Extended JSON canonico
-- para retener ObjectId/Date y otros tipos BSON en el respaldo jsonb.
create table migration_private.import_batches (
  batch_id text primary key check (length(batch_id) > 0),
  source_database text not null,
  source_snapshot_at timestamptz,
  status text not null default 'planned'
    check (status in ('planned', 'running', 'completed', 'completed_with_errors', 'failed', 'rolled_back')),
  started_at timestamptz,
  completed_at timestamptz,
  source_document_count bigint check (source_document_count is null or source_document_count >= 0),
  archived_document_count bigint check (archived_document_count is null or archived_document_count >= 0),
  imported_document_count bigint check (imported_document_count is null or imported_document_count >= 0),
  failed_document_count bigint check (failed_document_count is null or failed_document_count >= 0),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table migration_private.import_collections (
  batch_id text not null references migration_private.import_batches(batch_id) on delete restrict,
  source_collection text not null,
  target_table text not null,
  status text not null default 'planned'
    check (status in ('planned', 'running', 'completed', 'completed_with_errors', 'failed', 'skipped')),
  source_count bigint check (source_count is null or source_count >= 0),
  archived_count bigint check (archived_count is null or archived_count >= 0),
  imported_count bigint check (imported_count is null or imported_count >= 0),
  failed_count bigint check (failed_count is null or failed_count >= 0),
  source_checksum text,
  error_details jsonb not null default '[]'::jsonb check (jsonb_typeof(error_details) = 'array'),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (batch_id, source_collection)
);

create table migration_private.source_documents (
  batch_id text not null,
  source_collection text not null,
  source_id text not null,
  target_table text,
  transformed_id text,
  import_status text not null default 'pending'
    check (import_status in ('pending', 'imported', 'rejected')),
  source_document jsonb not null check (jsonb_typeof(source_document) = 'object'),
  error_detail text,
  archived_at timestamptz not null default now(),
  primary key (batch_id, source_collection, source_id),
  foreign key (batch_id, source_collection)
    references migration_private.import_collections(batch_id, source_collection) on delete restrict
);
create index source_documents_status_idx on migration_private.source_documents
  (batch_id, source_collection, import_status);
create index source_documents_target_idx on migration_private.source_documents
  (target_table, transformed_id) where transformed_id is not null;

-- Todas las tablas de aplicacion quedan protegidas por RLS sin politicas para
-- anon/authenticated. service_role es la unica identidad de base de datos prevista.
alter table public.users enable row level security;
alter table public.companies enable row level security;
alter table public.work_entries enable row level security;
alter table public.expenses enable row level security;
alter table public.incomes enable row level security;
alter table public.income_receipts enable row level security;
alter table public.bank_movements enable row level security;
alter table public.monthly_closings enable row level security;
alter table public.monthly_expense_templates enable row level security;
alter table public.monthly_expense_instances enable row level security;
alter table public.debts enable row level security;
alter table public.debt_payments enable row level security;
alter table public.credits enable row level security;
alter table public.credit_payments enable row level security;
alter table public.deuda_trackings enable row level security;
alter table public.audit_logs enable row level security;
alter table public.homes enable row level security;
alter table public.home_members enable row level security;
alter table public.home_requests enable row level security;
alter table public.home_products enable row level security;
alter table public.home_shopping_items enable row level security;
alter table public.home_purchases enable row level security;

alter table migration_private.import_batches enable row level security;
alter table migration_private.import_collections enable row level security;
alter table migration_private.source_documents enable row level security;

revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all tables in schema migration_private from public, anon, authenticated;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all tables in schema migration_private to service_role;

-- Evita que futuras tablas creadas por el rol postgres hereden acceso de cliente.
alter default privileges for role postgres in schema public
  revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema migration_private
  revoke all on tables from public, anon, authenticated;

commit;
