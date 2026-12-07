-- 유사 검색(D25, T16): LLM이 뽑은 단어(terms)와 정책 이름·요약의 글자 유사도(pg_trgm)로 분야와 상관없이 정책을 더 찾는다.
-- 검색어는 terms만 받는다. 질문 원문은 받지 않는다(AGENTS.md "개인정보"). 정책 표는 바꾸지 않는다.
-- 지역으로 먼저 좁히면(시군구 하나에 약 800건) 나머지는 그 안에서 계산해 충분히 빠르다. 그래서 trigram 인덱스는 두지 않는다.

create extension if not exists pg_trgm with schema extensions;

-- 단어마다 word_similarity(단어가 이름·요약 속 한 구간과 얼마나 닮았나)를 재고 가장 높은 값으로 줄 세운다.
-- 마감된 정책은 빼고, 지역은 질문 처리와 같게 region_codes @> {시군구}로 거른다(전국 정책 고르기는 서버 코드가 한다).
create or replace function public.similar_policies(terms text[], zip text, max_rows integer default 20)
returns setof public.policies
language sql
stable
security invoker
set search_path = ''
as $$
  select p.*
  from public.policies p
  cross join lateral (
    select max(extensions.word_similarity(t, p.name || ' ' || p.summary)) as score
    from unnest(terms[1:5]) as t
    where char_length(t) between 2 and 20
  ) s
  where not p.closed
    and p.region_codes @> array[zip]
    and s.score >= 0.5
  order by s.score desc, p.views desc
  limit least(greatest(max_rows, 1), 50);
$$;

-- 함수는 기본으로 누구나(PUBLIC) 실행할 수 있다. 공개 키(anon)와 로그인 사용자만 남긴다. 읽기만 하는 함수다(security invoker, RLS 적용).
revoke execute on function public.similar_policies(text[], text, integer) from public;
grant execute on function public.similar_policies(text[], text, integer) to anon, authenticated;
