-- FDE 工作台 · 数据库层防覆盖快照表与防倒退触发器（幂等可重复执行）
-- 作用：
-- 1) 自动在每次 UPDATE / DELETE 前将旧行完整备份至 public.workbench_state_snapshots
-- 2) 未显式开启当前事务会话级开关 set_config('app.allow_workbench_reset', 'true', true) 时，
--    直接拦截 exp / level 倒退、completed_quests / delivery_cards 数量减少或非预期删除。

create table if not exists public.workbench_state_snapshots (
  id bigint generated always as identity primary key,
  sync_code text not null,
  reason text not null default 'before_update',
  old_level integer not null,
  old_exp integer not null,
  old_completed_count integer not null,
  new_exp integer,
  new_completed_count integer,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists workbench_state_snapshots_sync_created_idx
  on public.workbench_state_snapshots (sync_code, created_at desc);

alter table public.workbench_state_snapshots enable row level security;
revoke all on public.workbench_state_snapshots from anon, authenticated;
grant all on public.workbench_state_snapshots to service_role;

create or replace function public.guard_and_snapshot_workbench_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  allow_reset boolean := coalesce(pg_catalog.current_setting('app.allow_workbench_reset', true), 'false') = 'true';
  old_cq_count integer := case
    when pg_catalog.jsonb_typeof(OLD.completed_quests) = 'array' then pg_catalog.jsonb_array_length(OLD.completed_quests)
    else 0
  end;
  old_cards_count integer := case
    when pg_catalog.jsonb_typeof(OLD.delivery_cards) = 'array' then pg_catalog.jsonb_array_length(OLD.delivery_cards)
    else 0
  end;
  new_cq_count integer := 0;
  new_cards_count integer := 0;
  should_snapshot boolean := false;
begin
  if TG_OP = 'DELETE' then
    if not allow_reset and (OLD.exp > 0 or old_cq_count > 0) then
      raise exception 'WORKBENCH_STATE_GUARD: blocked unconfirmed delete for sync_code=% (exp=%, completed=%)',
        OLD.sync_code, OLD.exp, old_cq_count
        using errcode = 'P0001';
    end if;

    insert into public.workbench_state_snapshots (
      sync_code, reason, old_level, old_exp, old_completed_count, snapshot
    ) values (
      OLD.sync_code, 'before_delete', OLD.level, OLD.exp, old_cq_count, pg_catalog.to_jsonb(OLD)
    );
    return OLD;
  end if;

  new_cq_count := case
    when pg_catalog.jsonb_typeof(NEW.completed_quests) = 'array' then pg_catalog.jsonb_array_length(NEW.completed_quests)
    else 0
  end;
  new_cards_count := case
    when pg_catalog.jsonb_typeof(NEW.delivery_cards) = 'array' then pg_catalog.jsonb_array_length(NEW.delivery_cards)
    else 0
  end;

  if not allow_reset then
    if NEW.exp < OLD.exp then
      raise exception 'WORKBENCH_STATE_GUARD: blocked exp regression (% -> %) for sync_code=%',
        OLD.exp, NEW.exp, OLD.sync_code
        using errcode = 'P0001';
    end if;

    if NEW.level < OLD.level then
      raise exception 'WORKBENCH_STATE_GUARD: blocked level regression (% -> %) for sync_code=%',
        OLD.level, NEW.level, OLD.sync_code
        using errcode = 'P0001';
    end if;

    if new_cq_count < old_cq_count then
      raise exception 'WORKBENCH_STATE_GUARD: blocked completed_quests drop (% -> %) for sync_code=%',
        old_cq_count, new_cq_count, OLD.sync_code
        using errcode = 'P0001';
    end if;

    if new_cards_count < old_cards_count then
      raise exception 'WORKBENCH_STATE_GUARD: blocked delivery_cards drop (% -> %) for sync_code=%',
        old_cards_count, new_cards_count, OLD.sync_code
        using errcode = 'P0001';
    end if;
  end if;

  should_snapshot :=
    allow_reset
    or OLD.exp is distinct from NEW.exp
    or OLD.level is distinct from NEW.level
    or OLD.completed_quests is distinct from NEW.completed_quests
    or OLD.delivery_cards is distinct from NEW.delivery_cards
    or OLD.radar_scores is distinct from NEW.radar_scores
    or not exists (
      select 1
      from public.workbench_state_snapshots s
      where s.sync_code = OLD.sync_code
        and s.created_at > pg_catalog.now() - interval '15 minutes'
    );

  if should_snapshot then
    insert into public.workbench_state_snapshots (
      sync_code,
      reason,
      old_level,
      old_exp,
      old_completed_count,
      new_exp,
      new_completed_count,
      snapshot
    ) values (
      OLD.sync_code,
      case when allow_reset then 'before_explicit_reset' else 'before_update' end,
      OLD.level,
      OLD.exp,
      old_cq_count,
      NEW.exp,
      new_cq_count,
      pg_catalog.to_jsonb(OLD)
    );
  end if;

  return NEW;
end;
$function$;

revoke all on function public.guard_and_snapshot_workbench_state() from public, anon, authenticated;

drop trigger if exists trg_guard_and_snapshot_workbench_state on public.workbench_state;
create trigger trg_guard_and_snapshot_workbench_state
  before update or delete on public.workbench_state
  for each row
  execute function public.guard_and_snapshot_workbench_state();
