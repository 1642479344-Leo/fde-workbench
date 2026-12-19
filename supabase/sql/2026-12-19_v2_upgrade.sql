-- FDE 工作台 · 落日琥珀 2.0 增量升级（只加不改，可重复执行）
-- 1) study_logs：AI 即时初评字段（可为空）
alter table public.study_logs add column if not exists ai_score integer;
alter table public.study_logs add column if not exists ai_feedback jsonb;

-- 2) workbench_state：每日专注分钟历史（可为空），格式 {"2026-12-19": 45}
alter table public.workbench_state add column if not exists daily_minutes jsonb;

-- 3) 划词提问沉淀表：仅允许云函数（service_role）读写，公开钥匙无权访问
create table if not exists public.ask_notes (
  id uuid primary key default gen_random_uuid(),
  sync_code text not null default 'leo-fde-main',
  level_id text,
  selected_text text,
  question text not null,
  answer text not null,
  is_saved_for_review boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists ask_notes_sync_created_idx
  on public.ask_notes (sync_code, created_at desc);

alter table public.ask_notes enable row level security;
-- 不创建任何 anon / authenticated 策略 = 公开钥匙读写全部被拒
revoke all on public.ask_notes from anon, authenticated;
grant all on public.ask_notes to service_role;
