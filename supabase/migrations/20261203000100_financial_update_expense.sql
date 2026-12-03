begin;

create or replace function public.financial_update_expense(
  p_user_id text,
  p_expense_id text,
  p_date timestamptz,
  p_amount numeric,
  p_category text,
  p_concept text,
  p_payment_method text,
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
  if p_user_id is null or p_user_id = '' or p_expense_id is null or p_expense_id = ''
    or p_movement_id is null or p_movement_id = '' or p_date is null
    or p_amount is null or p_amount <= 0 then
    raise exception using errcode = '22023', message = 'invalid expense parameters';
  end if;

  update public.expenses
  set expense_date = p_date,
      amount = p_amount,
      category = coalesce(nullif(p_category, ''), 'general'),
      concept = coalesce(p_concept, ''),
      payment_method = coalesce(nullif(p_payment_method, ''), 'cash'),
      updated_at = v_now
  where id = p_expense_id and user_id = p_user_id and expense_type = 'daily'
  returning * into v_expense;

  if not found then
    raise exception using errcode = 'P0002', message = 'expense not found';
  end if;

  insert into public.bank_movements (
    id, user_id, movement_type, category, description, amount, movement_date,
    related_id, related_model, created_at, updated_at
  ) values (
    p_movement_id, p_user_id, 'expense', v_expense.category,
    coalesce(nullif(v_expense.concept, ''), 'Gasto'), -abs(v_expense.amount), v_expense.expense_date,
    p_expense_id, 'Expense', v_now, v_now
  )
  on conflict (user_id, related_model, related_id)
    where related_model is not null and related_id is not null
  do update set
    category = excluded.category,
    description = excluded.description,
    amount = excluded.amount,
    movement_date = excluded.movement_date,
    updated_at = v_now;

  return to_jsonb(v_expense);
end;
$$;

revoke all on function public.financial_update_expense(text, text, timestamptz, numeric, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.financial_update_expense(text, text, timestamptz, numeric, text, text, text, text)
  to service_role;

commit;
