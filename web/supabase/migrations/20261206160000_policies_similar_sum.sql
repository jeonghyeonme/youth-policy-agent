-- 유사 검색(D25, T16) 순서 고침: 단어별 유사도의 최댓값 대신 합으로 줄 세운다.
-- 확인(2026-12-06, 읽기 전용 SQL, log/057): 최댓값 기준이면 단어 하나만 맞는 정책이 모두 1.0으로 같아져 조회수 순이 됐다.
-- 평가 E09("기숙사·저렴·서울·주거")에서 정답 "기숙사형 청년주택 공급"이 최댓값 기준 26위 → 합 기준 4위.
-- 들어가는 기준(어느 한 단어라도 0.5 이상)과 권한은 그대로다.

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
    select max(extensions.word_similarity(t, p.name || ' ' || p.summary)) as best,
           sum(extensions.word_similarity(t, p.name || ' ' || p.summary)) as total
    from unnest(terms[1:5]) as t
    where char_length(t) between 2 and 20
  ) s
  where not p.closed
    and p.region_codes @> array[zip]
    and s.best >= 0.5
  order by s.total desc, p.views desc
  limit least(greatest(max_rows, 1), 50);
$$;
