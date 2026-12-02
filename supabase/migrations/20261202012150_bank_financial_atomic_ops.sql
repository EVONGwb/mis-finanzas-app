-- Atomic operations used by supabase/functions/api/routes/bank.ts.
-- The API authenticates users and passes only the authenticated user id; these
-- invoker functions additionally scope every read/write to that user.

begin;

-- Keep related movements idempotent and make public tracking throttles durable
-- across Edge Function instances and cold starts.
create unique index if not exists bank_movements_related_owner_uk
  on public.bank_movements (user_id, related_model, related_id)
  where related_model is not null and related_id is not null;

create table if not exists public.api_rate_limits (
  key_hash text primary key check (key_hash ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null,
  attempt_count integer not null check (attempt_count > 0)
);
create index if not exists api_rate_limits_window_idx on public.api_rate_limits (window_started_at);
alter table public.api_rate_limits enable row level security;
revoke all on table public.api_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on table public.api_rate_limits to service_role;

create or replace function public.bank_close_month(
  p_user_id text,
  p_month integer,
  p_year integer,
  p_closing_id text,
  p_movement_id text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_start timestamptz;
  v_end timestamptz;
  v_month_name text;
  v_company record;
  v_earnings numeric;
  v_supplements numeric;
  v_taxable numeric;
  v_excess numeric;
  v_deductions numeric;
  v_net_payroll numeric := 0;
  v_free_excess numeric := 0;
  v_manual_income numeric := 0;
  v_transfer numeric := 0;
  v_closing public.monthly_closings%rowtype;
begin
  if p_user_id is null or p_user_id = '' or p_closing_id is null or p_movement_id is null
    or p_month not between 1 and 12 or p_year not between 1970 and 3000 then
    raise exception using errcode = '22023', message = 'invalid month closing parameters';
  end if;

  if exists (
    select 1 from public.monthly_closings
    where user_id = p_user_id and month = p_month and year = p_year
  ) then
    raise exception using errcode = 'P0001', message = 'monthly period is already closed';
  end if;

  v_start := make_timestamptz(p_year, p_month, 1, 0, 0, 0, 'UTC');
  v_end := make_timestamptz(p_year + case when p_month = 12 then 1 else 0 end,
    case when p_month = 12 then 1 else p_month + 1 end, 1, 0, 0, 0, 'UTC');

  for v_company in
    select c.id, c.deductions, c.supplements, c.limit_rule,
      coalesce(sum(w.total), 0)::numeric as earnings
    from public.work_entries w
    left join public.companies c on c.id = w.company_id and c.user_id = p_user_id
    where w.user_id = p_user_id and w.work_date >= v_start and w.work_date < v_end
    group by c.id, c.deductions, c.supplements, c.limit_rule
  loop
    v_earnings := coalesce(v_company.earnings, 0);
    if v_company.id is null then
      v_net_payroll := v_net_payroll + v_earnings;
      continue;
    end if;

    v_supplements :=
      coalesce(nullif(v_company.supplements ->> 'benefits', '')::numeric, 0)
      + coalesce(nullif(v_company.supplements ->> 'agreementBonus', '')::numeric, 0)
      + coalesce(nullif(v_company.supplements ->> 'proratedPayments', '')::numeric, 0)
      + coalesce(nullif(v_company.supplements ->> 'voluntaryImprovement', '')::numeric, 0)
      + coalesce(nullif(v_company.supplements ->> 'other', '')::numeric, 0);
    v_taxable := v_earnings + v_supplements;
    v_excess := 0;

    if coalesce(nullif(v_company.limit_rule ->> 'enabled', '')::boolean, false)
      and coalesce(nullif(v_company.limit_rule ->> 'amount', '')::numeric, 0) > 0
      and v_taxable > coalesce(nullif(v_company.limit_rule ->> 'amount', '')::numeric, 0) then
      v_excess := v_taxable - coalesce(nullif(v_company.limit_rule ->> 'amount', '')::numeric, 0);
      v_taxable := coalesce(nullif(v_company.limit_rule ->> 'amount', '')::numeric, 0);
    end if;

    v_deductions := v_taxable * (
      coalesce(nullif(v_company.deductions ->> 'commonContingencies', '')::numeric, 0)
      + coalesce(nullif(v_company.deductions ->> 'unemploymentAccident', '')::numeric, 0)
      + coalesce(nullif(v_company.deductions ->> 'irpf', '')::numeric, 0)
      + coalesce(nullif(v_company.deductions ->> 'other', '')::numeric, 0)
    ) / 100;

    v_net_payroll := v_net_payroll + v_taxable - v_deductions;
    v_free_excess := v_free_excess + v_excess;
  end loop;

  select coalesce(sum(amount), 0)::numeric into v_manual_income
  from public.incomes
  where user_id = p_user_id and income_date >= v_start and income_date < v_end;
  v_transfer := v_net_payroll + v_free_excess + v_manual_income;

  v_month_name := case p_month
    when 1 then 'enero' when 2 then 'febrero' when 3 then 'marzo'
    when 4 then 'abril' when 5 then 'mayo' when 6 then 'junio'
    when 7 then 'julio' when 8 then 'agosto' when 9 then 'septiembre'
    when 10 then 'octubre' when 11 then 'noviembre' when 12 then 'diciembre'
  end;

  insert into public.monthly_closings (
    id, user_id, month, year, total_amount, details, closed_at, is_locked
  ) values (
    p_closing_id, p_user_id, p_month, p_year, v_transfer,
    jsonb_build_object(
      'netoNomina', v_net_payroll,
      'excedenteLibre', v_free_excess,
      'ingresosBrutos', v_manual_income,
      'gastosMes', 0
    ), now(), true
  ) returning * into v_closing;

  insert into public.bank_movements (
    id, user_id, movement_type, category, description, amount, movement_date,
    related_id, related_model
  ) values (
    p_movement_id, p_user_id, 'income', 'cierre_mes',
    'Cierre ' || v_month_name || ' ' || p_year::text,
    v_transfer, now(), p_closing_id, 'MonthlyClosing'
  );

  return to_jsonb(v_closing);
exception
  when unique_violation then
    raise exception using errcode = 'P0001', message = 'monthly period is already closed';
end;
$$;

create or replace function public.bank_open_month(
  p_user_id text,
  p_month integer,
  p_year integer
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_closing public.monthly_closings%rowtype;
begin
  if p_user_id is null or p_user_id = '' or p_month is null or p_year is null
    or p_month not between 1 and 12 or p_year not between 1970 and 3000 then
    raise exception using errcode = '22023', message = 'invalid month';
  end if;

  select * into v_closing
  from public.monthly_closings
  where user_id = p_user_id and month = p_month and year = p_year
  for update;
  if not found then return jsonb_build_object('opened', false); end if;

  delete from public.bank_movements
  where user_id = p_user_id
    and related_model = 'MonthlyClosing'
    and related_id = v_closing.id;
  delete from public.monthly_closings where id = v_closing.id and user_id = p_user_id;

  return jsonb_build_object('opened', true);
end;
$$;

create or replace function public.bank_reset_from_month(
  p_user_id text,
  p_month integer,
  p_year integer
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_start timestamptz;
  v_deleted_movements integer := 0;
  v_deleted_closings integer := 0;
begin
  if p_user_id is null or p_user_id = '' or p_month is null or p_year is null
    or p_month not between 1 and 12 or p_year not between 1970 and 3000 then
    raise exception using errcode = '22023', message = 'invalid month';
  end if;
  v_start := make_timestamptz(p_year, p_month, 1, 0, 0, 0, 'UTC');

  with old_closings as materialized (
    select id from public.monthly_closings
    where user_id = p_user_id and (year < p_year or (year = p_year and month < p_month))
  ), deleted_movements as (
    delete from public.bank_movements bm
    where bm.user_id = p_user_id
      and (bm.movement_date < v_start or (
        bm.related_model = 'MonthlyClosing'
        and bm.related_id in (select id from old_closings)
      ))
    returning bm.id
  ), deleted_closings as (
    delete from public.monthly_closings mc
    where mc.user_id = p_user_id
      and (mc.year < p_year or (mc.year = p_year and mc.month < p_month))
    returning mc.id
  )
  select
    (select count(*)::integer from deleted_movements),
    (select count(*)::integer from deleted_closings)
  into v_deleted_movements, v_deleted_closings;

  return jsonb_build_object(
    'deletedMovements', v_deleted_movements,
    'deletedClosings', v_deleted_closings
  );
end;
$$;

create or replace function public.bank_reset_selected_income_months(
  p_user_id text,
  p_months jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item jsonb;
  v_year integer;
  v_month integer;
  v_start timestamptz;
  v_end timestamptz;
  v_receipts integer := 0;
  v_incomes integer := 0;
  v_closings integer := 0;
  v_movements integer := 0;
  v_count integer;
begin
  if p_user_id is null or p_user_id = '' or jsonb_typeof(p_months) <> 'array'
    or jsonb_array_length(p_months) = 0 then
    raise exception using errcode = '22023', message = 'invalid month selection';
  end if;

  for v_item in select value from jsonb_array_elements(p_months)
  loop
    if jsonb_typeof(v_item) <> 'object'
      or coalesce(v_item ->> 'year', '') !~ '^[0-9]{4}$'
      or coalesce(v_item ->> 'month', '') !~ '^[0-9]{1,2}$' then
      raise exception using errcode = '22023', message = 'invalid month selection';
    end if;
    v_year := (v_item ->> 'year')::integer;
    v_month := (v_item ->> 'month')::integer;
    if v_year not between 1970 and 3000 or v_month not between 1 and 12 then
      raise exception using errcode = '22023', message = 'invalid month selection';
    end if;

    v_start := make_timestamptz(v_year, v_month, 1, 0, 0, 0, 'UTC');
    v_end := make_timestamptz(v_year + case when v_month = 12 then 1 else 0 end,
      case when v_month = 12 then 1 else v_month + 1 end, 1, 0, 0, 0, 'UTC');

    delete from public.bank_movements bm
    where bm.user_id = p_user_id
      and (
        (bm.movement_type = 'income' and bm.movement_date >= v_start and bm.movement_date < v_end)
        or (bm.related_model = 'IncomeReceipt' and exists (
          select 1 from public.income_receipts r
          where r.id = bm.related_id and r.user_id = p_user_id
            and r.year = v_year and r.month = v_month
        ))
        or (bm.related_model = 'MonthlyClosing' and exists (
          select 1 from public.monthly_closings c
          where c.id = bm.related_id and c.user_id = p_user_id
            and c.year = v_year and c.month = v_month
        ))
      );
    get diagnostics v_count = row_count;
    v_movements := v_movements + v_count;

    delete from public.income_receipts
    where user_id = p_user_id and year = v_year and month = v_month;
    get diagnostics v_count = row_count;
    v_receipts := v_receipts + v_count;

    delete from public.incomes
    where user_id = p_user_id and income_date >= v_start and income_date < v_end;
    get diagnostics v_count = row_count;
    v_incomes := v_incomes + v_count;

    delete from public.monthly_closings
    where user_id = p_user_id and year = v_year and month = v_month;
    get diagnostics v_count = row_count;
    v_closings := v_closings + v_count;
  end loop;

  return jsonb_build_object(
    'deletedIncomeReceipts', v_receipts,
    'deletedManualIncomes', v_incomes,
    'deletedClosings', v_closings,
    'deletedBankMovements', v_movements
  );
end;
$$;

create or replace function public.monthly_expense_confirm(
  p_user_id text,
  p_template_id text,
  p_month integer,
  p_year integer,
  p_amount numeric,
  p_instance_id text,
  p_bank_movement_id text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_template public.monthly_expense_templates%rowtype;
  v_instance public.monthly_expense_instances%rowtype;
  v_has_instance boolean;
  v_amount numeric;
  v_now timestamptz := clock_timestamp();
begin
  if p_month is null or p_year is null or p_month not between 1 and 12 or p_year not between 1970 and 3000
    or p_user_id is null or p_user_id = '' or p_template_id is null
    or p_instance_id is null or p_bank_movement_id is null then
    raise exception using errcode = '22023', message = 'invalid expense confirmation parameters';
  end if;

  select * into v_template
  from public.monthly_expense_templates
  where id = p_template_id and user_id = p_user_id and is_active = true
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'template not found'; end if;

  select * into v_instance
  from public.monthly_expense_instances
  where user_id = p_user_id and template_id = p_template_id
    and month = p_month and year = p_year
  for update;
  v_has_instance := found;
  if v_has_instance and v_instance.status = 'confirmed' then
    raise exception using errcode = 'P0001', message = 'expense already confirmed';
  end if;

  v_amount := coalesce(p_amount, v_template.default_amount);
  if v_amount < 0 then raise exception using errcode = '22023', message = 'invalid expense amount'; end if;

  if v_has_instance and v_instance.bank_movement_id is not null then
    delete from public.bank_movements
    where id = v_instance.bank_movement_id and user_id = p_user_id;
  end if;

  insert into public.bank_movements (
    id, user_id, movement_type, category, description, amount, movement_date,
    related_model, created_at, updated_at
  ) values (
    p_bank_movement_id, p_user_id, 'expense', v_template.category,
    v_template.name || ' - ' || p_month::text || '/' || p_year::text,
    -abs(v_amount), v_now, 'MonthlyExpenseInstance', v_now, v_now
  );

  if v_has_instance then
    update public.monthly_expense_instances
    set status = 'confirmed', confirmed_at = v_now, amount = v_amount,
      bank_movement_id = p_bank_movement_id, updated_at = v_now
    where id = v_instance.id and user_id = p_user_id
    returning * into v_instance;
  else
    insert into public.monthly_expense_instances (
      id, user_id, template_id, month, year, status, confirmed_at,
      amount, bank_movement_id, created_at, updated_at
    ) values (
      p_instance_id, p_user_id, p_template_id, p_month, p_year, 'confirmed',
      v_now, v_amount, p_bank_movement_id, v_now, v_now
    ) returning * into v_instance;
  end if;

  update public.bank_movements
  set related_id = v_instance.id, updated_at = v_now
  where id = p_bank_movement_id and user_id = p_user_id;

  return to_jsonb(v_instance);
exception
  when unique_violation then
    raise exception using errcode = 'P0001', message = 'expense already confirmed';
end;
$$;

create or replace function public.monthly_expense_revoke(
  p_user_id text,
  p_instance_id text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_instance public.monthly_expense_instances%rowtype;
begin
  select * into v_instance
  from public.monthly_expense_instances
  where id = p_instance_id and user_id = p_user_id
  for update;
  if not found then return jsonb_build_object('deleted', false); end if;

  if v_instance.bank_movement_id is not null then
    delete from public.bank_movements
    where id = v_instance.bank_movement_id and user_id = p_user_id;
  end if;
  delete from public.monthly_expense_instances
  where id = v_instance.id and user_id = p_user_id;
  return jsonb_build_object('deleted', true);
end;
$$;

create or replace function public.monthly_expense_delete_template(
  p_user_id text,
  p_template_id text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_template public.monthly_expense_templates%rowtype;
  v_has_history boolean;
begin
  select * into v_template
  from public.monthly_expense_templates
  where id = p_template_id and user_id = p_user_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'template not found'; end if;

  select exists (
    select 1 from public.monthly_expense_instances
    where template_id = p_template_id and user_id = p_user_id
  ) into v_has_history;

  if v_has_history then
    update public.monthly_expense_templates
    set is_active = false, updated_at = clock_timestamp()
    where id = p_template_id and user_id = p_user_id;
  else
    delete from public.monthly_expense_templates
    where id = p_template_id and user_id = p_user_id;
  end if;
  return jsonb_build_object('deleted', true, 'softDeleted', v_has_history);
end;
$$;

create or replace function public.api_consume_rate_limit(
  p_key_hash text,
  p_limit integer,
  p_window_seconds integer
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_attempt_count integer;
  v_now timestamptz := clock_timestamp();
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$'
    or p_limit is null or p_limit < 1
    or p_window_seconds is null or p_window_seconds < 1 then
    raise exception using errcode = '22023', message = 'invalid rate limit parameters';
  end if;

  insert into public.api_rate_limits (key_hash, window_started_at, attempt_count)
  values (p_key_hash, v_now, 1)
  on conflict (key_hash) do update set
    window_started_at = case
      when public.api_rate_limits.window_started_at <= v_now - make_interval(secs => p_window_seconds)
        then v_now
      else public.api_rate_limits.window_started_at
    end,
    attempt_count = case
      when public.api_rate_limits.window_started_at <= v_now - make_interval(secs => p_window_seconds)
        then 1
      else public.api_rate_limits.attempt_count + 1
    end
  returning attempt_count into v_attempt_count;

  if random() < 0.01 then
    delete from public.api_rate_limits
    where window_started_at < v_now - interval '1 day';
  end if;

  return v_attempt_count <= p_limit;
end;
$$;

create or replace function public.financial_create_expense(
  p_user_id text,
  p_expense_id text,
  p_date timestamptz,
  p_amount numeric,
  p_category text,
  p_concept text,
  p_payment_method text,
  p_expense_type text,
  p_movement_id text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_expense public.expenses%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if p_user_id is null or p_user_id = '' or p_expense_id is null or p_movement_id is null
    or p_date is null or p_amount is null or p_amount < 0
    or p_expense_type not in ('daily', 'monthly') then
    raise exception using errcode = '22023', message = 'invalid expense parameters';
  end if;

  insert into public.expenses (
    id, user_id, expense_date, amount, category, concept, payment_method,
    expense_type, created_at, updated_at
  ) values (
    p_expense_id, p_user_id, p_date, p_amount, coalesce(nullif(p_category, ''), 'general'),
    coalesce(p_concept, ''), coalesce(nullif(p_payment_method, ''), 'cash'),
    p_expense_type, v_now, v_now
  ) returning * into v_expense;

  insert into public.bank_movements (
    id, user_id, movement_type, category, description, amount, movement_date,
    related_id, related_model, created_at, updated_at
  ) values (
    p_movement_id, p_user_id, 'expense', v_expense.category,
    coalesce(nullif(v_expense.concept, ''), 'Gasto'), -abs(p_amount), p_date,
    p_expense_id, 'Expense', v_now, v_now
  );

  return to_jsonb(v_expense);
end;
$$;

create or replace function public.financial_delete_expense(
  p_user_id text,
  p_expense_id text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_expense public.expenses%rowtype;
begin
  delete from public.bank_movements
  where user_id = p_user_id and related_id = p_expense_id and related_model = 'Expense';

  delete from public.expenses
  where id = p_expense_id and user_id = p_user_id
  returning * into v_expense;
  if not found then
    raise exception using errcode = 'P0002', message = 'expense not found';
  end if;

  return jsonb_build_object('deleted', true, 'expense', to_jsonb(v_expense));
end;
$$;

create or replace function public.financial_reset_expenses(
  p_user_id text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_movements integer;
  v_instances integer;
  v_expenses integer;
  v_templates integer;
begin
  if p_user_id is null or p_user_id = '' then
    raise exception using errcode = '22023', message = 'invalid user';
  end if;

  delete from public.bank_movements
  where user_id = p_user_id and movement_type = 'expense';
  get diagnostics v_movements = row_count;

  delete from public.monthly_expense_instances where user_id = p_user_id;
  get diagnostics v_instances = row_count;

  delete from public.expenses where user_id = p_user_id;
  get diagnostics v_expenses = row_count;

  delete from public.monthly_expense_templates where user_id = p_user_id;
  get diagnostics v_templates = row_count;

  return jsonb_build_object(
    'deletedDailyExpenses', v_expenses,
    'deletedMonthlyTemplates', v_templates,
    'deletedMonthlyInstances', v_instances,
    'deletedBankMovements', v_movements
  );
end;
$$;

create or replace function public.financial_upsert_income_receipt(
  p_user_id text,
  p_receipt_id text,
  p_company_id text,
  p_month integer,
  p_year integer,
  p_amount_received numeric,
  p_payroll_amount numeric,
  p_extra_amount numeric,
  p_movement_id text,
  p_movement_date timestamptz,
  p_description text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_receipt public.income_receipts%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if p_user_id is null or p_user_id = '' or p_receipt_id is null
    or p_company_id is null or p_movement_id is null or p_movement_date is null
    or p_month not between 1 and 12 or p_year not between 1970 and 3000
    or p_payroll_amount is null or p_payroll_amount < 0
    or p_extra_amount is null or p_extra_amount < 0
    or p_amount_received is null or p_amount_received < 0
    or p_amount_received <> p_payroll_amount + p_extra_amount then
    raise exception using errcode = '22023', message = 'invalid receipt parameters';
  end if;

  if not exists (
    select 1 from public.companies
    where id = p_company_id and user_id = p_user_id
  ) then
    raise exception using errcode = 'P0002', message = 'company not found';
  end if;

  insert into public.income_receipts (
    id, user_id, company_id, year, month, amount_received,
    payroll_amount, extra_amount, created_at, updated_at
  ) values (
    p_receipt_id, p_user_id, p_company_id, p_year, p_month, p_amount_received,
    p_payroll_amount, p_extra_amount, v_now, v_now
  )
  on conflict (user_id, company_id, year, month) do update set
    amount_received = excluded.amount_received,
    payroll_amount = excluded.payroll_amount,
    extra_amount = excluded.extra_amount,
    updated_at = v_now
  returning * into v_receipt;

  insert into public.bank_movements (
    id, user_id, movement_type, category, description, amount, movement_date,
    related_id, related_model, created_at, updated_at
  ) values (
    p_movement_id, p_user_id, 'income', 'income_receipt',
    coalesce(p_description, 'Ingreso recibido'), p_amount_received, p_movement_date,
    v_receipt.id, 'IncomeReceipt', v_now, v_now
  )
  on conflict (user_id, related_model, related_id)
    where related_model is not null and related_id is not null
  do update set
    movement_type = excluded.movement_type,
    category = excluded.category,
    description = excluded.description,
    amount = excluded.amount,
    movement_date = excluded.movement_date,
    updated_at = v_now;

  return to_jsonb(v_receipt);
end;
$$;

revoke all on function public.bank_close_month(text, integer, integer, text, text) from public, anon, authenticated;
revoke all on function public.bank_open_month(text, integer, integer) from public, anon, authenticated;
revoke all on function public.bank_reset_from_month(text, integer, integer) from public, anon, authenticated;
revoke all on function public.bank_reset_selected_income_months(text, jsonb) from public, anon, authenticated;
revoke all on function public.monthly_expense_confirm(text, text, integer, integer, numeric, text, text) from public, anon, authenticated;
revoke all on function public.monthly_expense_revoke(text, text) from public, anon, authenticated;
revoke all on function public.monthly_expense_delete_template(text, text) from public, anon, authenticated;
revoke all on function public.api_consume_rate_limit(text, integer, integer) from public, anon, authenticated;
revoke all on function public.financial_create_expense(text, text, timestamptz, numeric, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.financial_delete_expense(text, text) from public, anon, authenticated;
revoke all on function public.financial_reset_expenses(text) from public, anon, authenticated;
revoke all on function public.financial_upsert_income_receipt(text, text, text, integer, integer, numeric, numeric, numeric, text, timestamptz, text) from public, anon, authenticated;

grant execute on function public.bank_close_month(text, integer, integer, text, text) to service_role;
grant execute on function public.bank_open_month(text, integer, integer) to service_role;
grant execute on function public.bank_reset_from_month(text, integer, integer) to service_role;
grant execute on function public.bank_reset_selected_income_months(text, jsonb) to service_role;
grant execute on function public.monthly_expense_confirm(text, text, integer, integer, numeric, text, text) to service_role;
grant execute on function public.monthly_expense_revoke(text, text) to service_role;
grant execute on function public.monthly_expense_delete_template(text, text) to service_role;
grant execute on function public.api_consume_rate_limit(text, integer, integer) to service_role;
grant execute on function public.financial_create_expense(text, text, timestamptz, numeric, text, text, text, text, text) to service_role;
grant execute on function public.financial_delete_expense(text, text) to service_role;
grant execute on function public.financial_reset_expenses(text) to service_role;
grant execute on function public.financial_upsert_income_receipt(text, text, text, integer, integer, numeric, numeric, numeric, text, timestamptz, text) to service_role;

commit;
