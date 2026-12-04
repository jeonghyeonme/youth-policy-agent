-- 정책 DB(D18): 온통청년 청년 정책을 매일 1회 적재한다. 공공 정책 데이터만 둔다. 사용자 정보는 두지 않는다(AGENTS.md "개인정보").
-- 열은 web/lib/db/policies.ts의 PolicyRow와 같다. 신청 마감 여부는 저장하지 않고 질문할 때 apply_end로 계산한다.

create table public.policies (
  id text primary key,                         -- plcyNo
  name text not null,
  keywords text[] not null default '{}',
  summary text not null default '',
  support text not null default '',
  operator text not null default '',
  majors text[] not null default '{}',          -- lclsfNm
  minors text[] not null default '{}',          -- mclsfNm
  region_codes text[] not null default '{}',    -- zipCd(시군구 5자리)
  age_min integer,                              -- null이면 나이 제한 없음(log/017)
  age_max integer,
  job_codes text[] not null default '{}',
  school_codes text[] not null default '{}',
  marital_codes text[] not null default '{}',
  special_codes text[] not null default '{}',
  closed boolean not null default false,        -- 신청기간 구분이 "마감"
  apply_end date,                               -- null이면 상시
  views integer not null default 0,
  income_note text not null default '',
  extra_qualification text not null default '',
  excluded text not null default '',
  apply_method text not null default '',
  url text not null default '',
  modified_at text not null default '',         -- lastMdfcnDt 원문
  content_hash text not null,                   -- 바뀐 정책만 다시 처리(임베딩 등)할 때 비교
  synced_at timestamptz not null                -- 이번 적재에서 받은 시각. 이보다 오래된 행은 원본에서 사라진 것
);

-- 질문 처리: 지역(region_codes @> {시군구})과 분류로 거른다
create index policies_region_codes_idx on public.policies using gin (region_codes);
create index policies_majors_idx on public.policies using gin (majors);
create index policies_synced_at_idx on public.policies (synced_at);

-- 공개 정책 데이터라 누구나 읽을 수 있다. 쓰기는 정책이 없으므로 secret 키(적재 스크립트)만 한다
alter table public.policies enable row level security;

create policy "정책은 누구나 읽는다" on public.policies
  for select to anon, authenticated
  using (true);

grant select on public.policies to anon, authenticated;
