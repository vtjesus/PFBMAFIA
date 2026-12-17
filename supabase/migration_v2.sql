-- Выполни целиком в Supabase -> SQL Editor ДО замены файлов.

alter table public.orders
  add column if not exists source text not null default 'Выдаватель',
  add column if not exists source_details text not null default '',
  add column if not exists client_contact text not null default '',
  add column if not exists boost_type text not null default 'Рейтинг',
  add column if not exists start_value numeric not null default 0,
  add column if not exists target_value numeric not null default 0,
  add column if not exists current_value numeric not null default 0,
  add column if not exists mmr_per_win numeric not null default 25,
  add column if not exists price numeric not null default 0,
  add column if not exists currency text not null default 'RUB',
  add column if not exists expenses numeric not null default 0;

create table if not exists public.order_history (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  workspace_id uuid not null,
  user_id uuid,
  user_email text,
  action text not null,          -- 'created' | 'changed'
  field text,
  old_value text,
  new_value text,
  created_at timestamptz not null default now()
);

create index if not exists order_history_order_idx
  on public.order_history (order_id, created_at desc);

alter table public.order_history enable row level security;

drop policy if exists "history select" on public.order_history;
drop policy if exists "history insert" on public.order_history;

create policy "history select" on public.order_history
  for select using (
    exists (
      select 1 from public.workspace_members m
      where m.workspace_id = order_history.workspace_id
        and m.user_id = auth.uid()
    )
  );

create policy "history insert" on public.order_history
  for insert with check (
    exists (
      select 1 from public.workspace_members m
      where m.workspace_id = order_history.workspace_id
        and m.user_id = auth.uid()
    )
  );