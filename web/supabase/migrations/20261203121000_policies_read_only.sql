-- Supabase 기본 권한은 public 표에 anon·authenticated의 모든 권한(INSERT·UPDATE·DELETE·TRUNCATE 등)을 준다.
-- RLS가 행 쓰기는 막지만 TRUNCATE는 RLS 대상이 아니다. 정책 표는 읽기 전용이라 SELECT만 남긴다(쓰기는 secret 키).
revoke insert, update, delete, truncate, references, trigger on public.policies from anon, authenticated;
