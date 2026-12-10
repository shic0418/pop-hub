import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

// 실행: npm install @electric-sql/pglite  후  node tests/schema-test.mjs
const schemaPath = process.argv[2] || new URL('../supabase/schema.sql', import.meta.url);
const db = new PGlite();
let pass = 0, failN = 0;
const ok = (cond, label) => { if (cond) { pass++; } else { failN++; console.log('❌', label); } };

// --- Supabase 흉내: auth 스키마와 역할 ---
await db.exec(`
create role anon nologin; create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{"provider":"google"}', email_confirmed_at timestamptz default now());
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid, provider text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
-- Storage 흉내: 실제 Supabase 의 storage.buckets / storage.objects 중 정책에 필요한 부분만 (RLS 는 켜 둔다)
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create unique index on storage.objects (bucket_id, name);   -- 실제 Storage 도 같은 경로는 한 번만(upsert:false 면 거절)
grant usage on schema storage to anon, authenticated; grant select, insert, update, delete on storage.objects to authenticated;
`);
try {
  await db.exec(readFileSync(schemaPath, 'utf8'));
  // 두 번 실행해도 되는지(재실행 안전성)
  await db.exec(readFileSync(schemaPath, 'utf8'));
} catch (e) { console.log('스키마 오류:', e.message, e.where || '', e.position || ''); process.exit(1); }

await db.exec(`update settings set domain = 'school.hs.kr';
  update private_settings set teacher_emails = array['t@school.hs.kr'], whitelist = array['a@school.hs.kr'];`);

async function signup(email, name) {
  try {
    const r = await db.query(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { full_name: name }]);
    return r.rows[0].id;
  } catch (e) { return 'ERR:' + e.message; }
}
async function as(uid, sql, params = []) {
  await db.exec(`set role authenticated`);
  await db.query(`select set_config('test.uid', $1, false)`, [uid || '']);
  try { return { rows: (await db.query(sql, params)).rows }; }
  catch (e) { return { err: e.message }; }
  finally { await db.exec(`reset role`); }
}
const files = (extra = {}) => JSON.stringify(Object.entries({ 'README.md': '# t', 'main.py': 'print(1)\nprint(2)\n', ...extra }).map(([path, content]) => ({ path, content })));

// 1. 가입
ok((await signup('x@gmail.com', 'x')).startsWith('ERR:학교 계정'), '외부 도메인 가입 차단');
const T = await signup('t@school.hs.kr', '선생님');
const A = await signup('a@school.hs.kr', '에이');
const B = await signup('b@school.hs.kr', '비');
let r = await as(T, `select status, (select array_agg(role order by role) from user_roles where member_id = $1) roles from profiles where id = $1`, [T]);
ok(JSON.stringify(r.rows[0].roles) === '["admin","owner"]' && r.rows[0].status === 'active', '부장 이메일 → 최고 관리자 + 관리자');
r = await as(A, `select status from profiles where id = $1`, [A]);
ok(r.rows[0].status === 'active', '명단 이메일 → 바로 활동');
r = await as(B, `select status from profiles where id = $1`, [B]);
ok(r.rows[0].status === 'pending', '그 외 → 승인 대기');
r = await as(T, `select count(*)::int n from notifications where user_id = $1`, [T]);
ok(r.rows[0].n === 1, '승인 대기 알림이 운영진에게');

// 2. 대기 중 사용자 제한
r = await as(B, `select create_project('x', '', 'free', 1, $1::jsonb)`, [files()]);
ok(r.err?.includes('승인 대기'), '대기 중 업로드 차단');
r = await as(B, `select count(*)::int n from profiles`);
ok(r.rows[0].n === 1, '대기 중에는 본인 프로필만 보임');
r = await as(null, `select club_name from settings`);
ok(r.rows.length === 1, '비로그인도 설정(동아리 이름) 읽기 가능');
r = await as(null, `select * from private_settings`);
ok(r.rows.length === 0, '비로그인은 명단 못 읽음');

// 3. 승인·역할
r = await as(A, `select appoint_role($1, 'vice')`, [B]);
ok(r.err?.includes('관리자 권한'), '일반 부원은 직책 임명 불가');
r = await as(T, `select approve_user($1, 4)`, [B]);
ok(!r.err, '부장이 승인');
r = await as(T, `select approve_user($1, 4)`, [B]);
ok(r.err?.includes('승인 대기 중인 사용자가 아닙니다'), '중복 승인 차단');
r = await as(T, `select appoint_role($1, 'vice')`, [A]);
ok(!r.err, '직책 임명(차장)');

// 4. 업로드·검증
r = await as(A, `select create_project('x', '', 'free', 3, $1::jsonb)`, [JSON.stringify([{ path: 'main.py', content: 'x' }])]);
ok(r.err?.includes('README'), 'README 필수');
r = await as(A, `select create_project('x', '', 'free', 3, $1::jsonb)`, [files({ '../evil.py': 'x' })]);
ok(r.err?.includes('잘못된 파일 경로'), '.. 경로 차단');
r = await as(A, `select create_project('x', '', 'free', 3, $1::jsonb)`, [files({ 'lib': 'x', 'lib/a.py': 'y' })]);
ok(r.err?.includes('겹칩니다'), '파일/폴더 이름 충돌 차단');
r = await as(A, `select create_project('로켓', '설명', 'free', 3, $1::jsonb) id`, [files({ 'lib/a.py': 'y' })]);
const P = r.rows?.[0]?.id; ok(P, '원본 업로드');

// 5. 직접 쓰기 차단
r = await as(B, `insert into projects (title, owner_id, root_id, permission) values ('x', $1, $1, 'free')`, [B]);
ok(!!r.err, '테이블 직접 insert 차단');
r = await as(B, `update projects set title = 'hacked' where id = $1`, [P]);
ok(!!r.err || (await as(A, `select title from projects where id = $1`, [P])).rows[0].title === '로켓', '테이블 직접 update 차단');

// 6. 수정본 → 새 버전 → 반영 요청 → 승인
r = await as(A, `select fork_project($1)`, [P]);
ok(r.err?.includes('내 프로젝트'), '자기 프로젝트 포크 차단');
r = await as(B, `select fork_project($1, '공기저항') id`, [P]);
const F = r.rows?.[0]?.id; ok(F, '수정본 생성');
r = await as(B, `select root_id, parent_id from projects where id = $1`, [F]);
ok(r.rows[0].root_id === P && r.rows[0].parent_id === P, '부모·최초 원본 연결');
r = await as(A, `select commit_version($1, $2::jsonb, '남의 것')`, [F, files({ 'x.py': '1' })]);
ok(r.err?.includes('작성자만'), '남의 프로젝트 새 버전 차단');
r = await as(B, `select create_merge_request($1, '바꿈')`, [F]);
ok(r.err?.includes('내용이 같아'), '변경 없는 반영 요청 차단');
r = await as(B, `select commit_version($1, $2::jsonb, '바뀐 점')`, [F, files({ 'lib/a.py': 'y', 'drag.py': 'k=1' })]);
ok(!r.err, '수정본 새 버전');
r = await as(B, `select commit_version($1, $2::jsonb, '같음')`, [F, files({ 'lib/a.py': 'y', 'drag.py': 'k=1' })]);
ok(r.err?.includes('바뀐 내용이 없습니다'), '동일 내용 커밋 차단');
r = await as(B, `select create_merge_request($1, '공기저항 추가') id`, [F]);
const M = r.rows?.[0]?.id; ok(M, '반영 요청');
r = await as(B, `select resolve_merge_request($1, true)`, [M]);
ok(r.err?.includes('원작자만'), '요청자가 스스로 승인 불가');
r = await as(A, `select resolve_merge_request($1, true)`, [M]);
ok(!r.err, '원작자 승인');
r = await as(A, `select (select count(*)::int from versions where project_id = $1) n,
  (select files from versions v join projects p on p.head_version_id = v.id where p.id = $1) f,
  (select array_agg(user_id) from contributors where project_id = $1) c`, [P]);
ok(r.rows[0].n === 2 && JSON.stringify(r.rows[0].f).includes('drag.py') && r.rows[0].c?.[0] === B, '원본 새 버전 + 기여자 등록');

// 7. 승인 필요 / 보기만
r = await as(A, `select create_project('급식', '', 'approval', 2, $1::jsonb) id`, [files()]);
const Q = r.rows[0].id;
r = await as(B, `select fork_project($1)`, [Q]);
ok(r.err?.includes('승인이 필요'), '승인 필요 프로젝트 바로 포크 차단');
r = await as(B, `select request_fork($1, 'GUI판', '해보고 싶어요')`, [Q]);
ok(!r.err, '수정본 요청');
r = await as(B, `select request_fork($1, 'GUI판', '또')`, [Q]);
ok(r.err?.includes('대기 중'), '중복 요청 차단');
r = await as(A, `select id from fork_requests where project_id = $1`, [Q]);
const FR = r.rows[0].id;
r = await as(A, `select update_project_info($1, null, null, 'view')`, [Q]);
r = await as(A, `select resolve_fork_request($1, true)`, [FR]);
ok(r.err?.includes('보기만'), '보기만으로 바뀐 뒤 승인 차단');
await as(A, `select update_project_info($1, null, null, 'approval')`, [Q]);
// 원작자가 졸업 → 운영진(부장)이 대신 처리
r = await as(T, `select set_user_status($1, 'graduated')`, [A]);
ok(!r.err, '졸업 처리');
r = await as(A, `select create_project('x', '', 'free', 1, $1::jsonb)`, [files()]);
ok(r.err?.includes('졸업생'), '졸업생 읽기 전용');
r = await as(A, `select count(*)::int n from projects`);
ok(r.rows[0].n >= 3, '졸업생도 열람 가능');
r = await as(T, `select resolve_fork_request($1, true)`, [FR]);
ok(!r.err, '졸업생 프로젝트는 운영진이 대신 승인');
r = await as(B, `select count(*)::int n from projects where parent_id = $1 and owner_id = $2`, [Q, B]);
ok(r.rows[0].n === 1, '승인 후 요청자 소유 수정본 생성');
await as(T, `select set_user_status($1, 'active')`, [A]);

// 8. 댓글
r = await as(B, `select v.id from versions v join projects p on p.head_version_id = v.id where p.id = $1`, [P]);
const PV = r.rows[0].id;
r = await as(B, `select add_comment($1, 'main.py', 99, 'x')`, [PV]);
ok(r.err?.includes('줄 번호'), '없는 줄 댓글 차단');
r = await as(B, `select add_comment($1, 'main.py', 1, '좋아요')`, [PV]);
ok(!r.err, '댓글');
r = await as(T, `select add_comment($1, 'main.py', 1, '저도요')`, [PV]);
r = await as(B, `select count(*)::int n from notifications where text like '%답했습니다%'`);
ok(r.rows[0].n === 1, '같은 줄 댓글 작성자에게 답글 알림');
r = await as(B, `select count(*)::int n from notifications where user_id <> $1`, [B]);
ok(r.rows[0].n === 0, '남의 알림은 안 보임');
r = await as(B, `select count(*)::int n from member_emails`);
ok(r.rows[0].n === 1, '부원은 본인 이메일만');
r = await as(T, `select count(*)::int n from member_emails`);
ok(r.rows[0].n === 3, '운영진은 이메일 전체');

// 9. 신고·숨김
r = await as(B, `select report_project($1, '표절')`, [Q]);
ok(!r.err, '신고');
r = await as(B, `select count(*)::int n from reports`);
ok(r.rows[0].n === 0, '부원은 신고 목록 못 봄');
r = await as(A, `select id from reports`);
const RP = r.rows[0].id;
r = await as(A, `select resolve_report($1, 'escalate')`, [RP]);
r = await as(A, `select resolve_report($1, 'hide')`, [RP]);
ok(r.err?.includes('관리자'), '넘긴 신고는 관리자만');
r = await as(T, `select resolve_report($1, 'hide')`, [RP]);
ok(!r.err, '관리자가 숨김 처리');
r = await as(B, `select count(*)::int n from projects where id = $1`, [Q]);
ok(r.rows[0].n === 0, '숨김 프로젝트는 부원에게 안 보임');
r = await as(B, `select count(*)::int n from tree_skeleton() where id = $1`, [Q]);
ok(r.rows[0].n === 1, '트리 뼈대에는 자리 남음');
r = await as(B, `select count(*)::int n from versions where project_id = $1`, [Q]);
ok(r.rows[0].n === 0, '숨김 프로젝트 코드 안 보임');
r = await as(T, `select count(*)::int n from projects where id = $1`, [Q]);
ok(r.rows[0].n === 1, '운영진은 숨김 프로젝트 보임');
r = await as(T, `select set_hidden($1, false, true)`, [Q]);
ok(r.rows[0].set_hidden === 2, '하위까지 숨김 해제(2개)');

// 10. 삭제
r = await as(A, `select delete_project($1)`, [P]);
ok(!r.err, '원본 삭제');
r = await as(B, `select deleted, deleted_at is not null d from tree_skeleton() where id = $1`, [P]);
ok(r.rows[0]?.deleted === true && r.rows[0]?.d === true, '삭제된 원본은 자리로 남음 (트리 뼈대에 삭제 표시)');
r = await as(B, `select title from projects where id = $1`, [P]);
ok(r.rows.length === 0, '[v2.3] 삭제된 원본의 행(제목)은 다른 부원에게 안 보임');
r = await as(A, `select title from projects where id = $1`, [P]);
ok(r.rows.length === 1, '[v2.3] 삭제한 작성자 본인은 행을 볼 수 있음');
r = await as(T, `select title from projects where id = $1`, [P]);
ok(r.rows.length === 1, '[v2.3] 운영진은 삭제된 행을 볼 수 있음');
r = await as(B, `select count(*)::int n from versions where project_id = $1`, [P]);
ok(r.rows[0].n === 0, '삭제된 원본 코드 안 보임');
r = await as(B, `select count(*)::int n from projects where id = $1 and not deleted`, [F]);
ok(r.rows[0].n === 1, '하위 수정본은 남음');
r = await as(B, `select count(*)::int n from notifications where text like '%삭제되었습니다%'`);
ok(r.rows[0].n === 1, '수정본 작성자에게 삭제 알림');
r = await as(A, `select delete_project($1)`, [P]);
ok(r.err?.includes('이미 삭제'), '중복 삭제 차단');

// 11. 거절 → 계정 삭제, 설정
const D = await signup('d@school.hs.kr', '디');
r = await as(T, `select reject_user($1)`, [D]);
ok(!r.err && (await db.query(`select count(*)::int n from auth.users where id = $1`, [D])).rows[0].n === 0, '가입 거절 시 계정 삭제');
r = await as(T, `select update_settings(p_signup_mode => 'whitelist', p_whitelist => array[' E@school.hs.kr ', ''])`);
ok(!r.err, '설정 변경');
ok((await signup('z@school.hs.kr', 'z')).includes('명단'), '명단 모드에서 명단 밖 차단');
ok(!(await signup('e@school.hs.kr', 'e')).startsWith('ERR'), '명단 모드에서 명단 안 가입');
r = await as(B, `select mark_all_notifications_read()`);
r = await as(B, `select count(*)::int n from notifications where not read`);
ok(r.rows[0].n === 0, '알림 모두 읽음');
r = await as(null, `select approve_user($1)`, [B]);
ok(!!r.err, '비로그인 RPC 차단');
r = await as(B, `select private.notify($1, 'x', 'y')`, [A]);
ok(!!r.err, 'private 함수 직접 호출 차단');

// 12. 리뷰 반영 항목
await as(T, `select update_settings(p_signup_mode => 'approval')`);
const prof = async (email) => (await db.query(`select count(*)::int n from profiles p join member_emails m on m.user_id = p.id where m.email = $1`, [email])).rows[0].n;
await db.query(`insert into auth.users (email, raw_app_meta_data) values ('f@school.hs.kr', '{"provider":"email"}')`);
ok(await prof('f@school.hs.kr') === 0, '이메일·비밀번호 가입은 프로필 없음(이용 불가)');
// 실제 Supabase 순서: 계정 생성(확인 전) → identity 생성 → 이메일 확인 UPDATE
const G = (await db.query(`insert into auth.users (email, raw_app_meta_data, email_confirmed_at) values ('g@school.hs.kr', '{}', null) returning id`)).rows[0].id;
ok(await prof('g@school.hs.kr') === 0, '확인 전에는 프로필 없음');
await db.query(`insert into auth.identities (user_id, provider) values ($1, 'google')`, [G]);
await db.query(`update auth.users set email_confirmed_at = now() where id = $1`, [G]);
ok(await prof('g@school.hs.kr') === 1, 'Google 확인 후 프로필 생성');
await db.query(`update auth.users set raw_user_meta_data = '{"x":1}' where id = $1`, [G]);
ok(await prof('g@school.hs.kr') === 1, '이후 UPDATE 에도 중복 생성 없음');
ok((await db.query(`insert into auth.users (email, raw_app_meta_data, email_confirmed_at) values ('h@other.kr', '{}', null)`).then(() => 'OK', (e) => e.message)).includes('학교 계정'), '확인 전이라도 다른 도메인은 즉시 차단');
r = await as(A, `select update_settings(p_domain => 'gmail.com')`);
ok(r.err?.includes('관리자만'), '운영진(차장)은 도메인 변경 불가');
r = await as(A, `select update_settings(p_domain => 'school.hs.kr', p_club_name => '새 이름')`);
ok(!r.err, '도메인을 그대로 두고 다른 설정 저장은 가능');
r = await as(T, `select update_settings(p_signup_mode => 'approval')`);
ok(!r.err, '관리자는 가입 방식 변경 가능');
const FV = (await as(B, `select head_version_id id from projects where id = $1`, [F])).rows[0].id;
r = await as(B, `select add_comment($1, 'main.py', 1, $2)`, [FV, 'x'.repeat(2001)]);
ok(r.err?.includes('2000자'), '댓글 길이 제한');
r = await as(B, `select report_project($1, '또 신고')`, [F]);
r = await as(B, `select report_project($1, '또 신고')`, [F]);
ok(r.err?.includes('이미 신고'), '중복 신고 차단');
await db.exec(`update private_settings set teacher_emails = array['Big@School.hs.kr'], whitelist = '{}'`);
const BIG = await signup('big@school.hs.kr', '대문자');
r = await as(BIG, `select array_agg(role order by role) roles from user_roles where member_id = $1`, [BIG]);
ok(JSON.stringify(r.rows[0]?.roles) === '["admin"]', '대소문자 섞인 부장 이메일도 인식 (이미 최고 관리자가 있으면 관리자)');

// 13. 용량 한도 (파일당 기본 2MB·최대 10MB 설정, 프로젝트 전체 10MB)
const big = (kb) => 'x'.repeat(kb * 1024);
r = await as(T, `select max_file_kb from settings`);
ok(r.rows[0].max_file_kb === 2048, '기본 파일당 한도 2MB');
r = await as(T, `select create_project('큰 파일', '', 'free', 1, $1::jsonb)`, [files({ 'data.txt': big(1500) })]);
ok(!r.err, '1.5MB 파일은 올라감');
r = await as(T, `select create_project('너무 큰 파일', '', 'free', 1, $1::jsonb)`, [files({ 'data.txt': big(2100) })]);
ok(r.err?.includes('용량 제한'), '파일당 2MB 초과 차단');
r = await as(T, `select update_settings(p_max_file_kb => 10240)`);
ok(!r.err, '파일당 한도 10MB까지 설정 가능');
r = await as(T, `select update_settings(p_max_file_kb => 10241)`);
ok(r.err?.includes('10240'), '10MB 초과 설정 차단');
r = await as(T, `select create_project('9MB', '', 'free', 1, $1::jsonb)`, [files({ 'a.txt': big(4500), 'b.txt': big(4500) })]);
ok(!r.err, '프로젝트 전체 9MB는 올라감');
r = await as(T, `select create_project('11MB', '', 'free', 1, $1::jsonb)`, [files({ 'a.txt': big(5600), 'b.txt': big(5600) })]);
ok(r.err?.includes('10MB'), '프로젝트 전체 10MB 초과 차단');
r = await db.query(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'settings_max_file_kb_check'`);
ok(r.rows.length === 1 && r.rows[0].d.includes('10240'), '설정 제약이 10MB 범위로 하나만 걸림');

// =====================================================================
// v2.0: 회원·계정 분리, 복수 직책, 운영 연도·차시, 서버 상태
// =====================================================================
const J = JSON.stringify;
const asAnon = async (sql, params = []) => {
  await db.exec(`set role anon`);
  try { return { rows: (await db.query(sql, params)).rows }; }
  catch (e) { return { err: e.message }; }
  finally { await db.exec(`reset role`); }
};
const newMember = async (email, name) => {
  const id = await signup(email, name);
  const rr = await as(T, `select approve_user($1, 5)`, [id]);
  if (rr.err) console.log('newMember 승인 실패', email, rr.err);
  return id;
};
const rolesOf = async (id) => (await db.query(`select array_agg(role order by role) r from user_roles where member_id = $1`, [id])).rows[0].r || [];
const cnt = async (sql, params = []) => (await db.query(`select count(*)::int n from (${sql}) x`, params)).rows[0].n;
const curYear = (await db.query(`select private.year_of(now()) y`)).rows[0].y;

// 14. 회원 번호·기본 구조
ok(await cnt(`select 1 from profiles where member_no !~ '^POP-[0-9]{4}$'`) === 0, '회원 번호는 POP-0000 형식');
ok((await db.query(`select member_no from profiles where id = $1`, [T])).rows[0].member_no === 'POP-0001', '첫 회원은 POP-0001');
ok(await cnt(`select 1 from profiles p where not exists (select 1 from user_accounts u where u.member_id = p.id)`) === 0, '모든 회원에 로그인 계정 연결이 있음');
r = await as(T, `select private.my_member_id() m`);
ok(r.rows[0].m === T, 'my_member_id: 로그인 계정 → 회원');

// 15. 복수 직책은 합산된다
const P1 = await newMember('p1@school.hs.kr', '피원');
const P2 = await newMember('p2@school.hs.kr', '피투');
r = await as(P1, `select count(*)::int n from private_settings`);
ok(r.rows[0].n === 0, '직책 없는 부원은 운영진 자료를 못 봄');
r = await as(BIG, `select appoint_role($1, 'president')`, [P1]);
ok(!r.err, '관리자가 부장 임명');
r = await as(P1, `select count(*)::int n from private_settings`);
ok(r.rows[0].n === 1, '부장은 운영진 권한을 가짐');
r = await as(P1, `select server_status()`);
ok(r.err?.includes('권한'), '부장은 서버 상태 상세를 못 봄');
r = await as(BIG, `select appoint_role($1, 'server')`, [P1]);
ok(!r.err, '서버 관리자도 함께 임명');
ok(J(await rolesOf(P1)) === '["president","server"]', '직책을 여러 개 함께 가짐');
r = await as(P1, `select server_status() s`);
ok(!r.err && Number(r.rows[0].s.db_size) > 0, '서버 직책: 서버 상태 상세를 봄');
r = await as(P1, `select count(*)::int n from private_settings`);
ok(r.rows[0].n === 1, '서버 직책을 더해도 부장의 운영진 권한은 유지(합산)');
r = await as(P1, `select count(*)::int n from notifications where text like '%직책이 부여%'`);
ok(r.rows[0].n === 2, '임명된 회원에게 알림');
r = await as(BIG, `select appoint_role($1, 'president')`, [P1]);
ok(r.err?.includes('이미'), '이미 가진 직책 중복 임명 차단');

// 부장 양도: 새 보유자를 정하면 기존 보유자는 그 직책만 내려놓는다
r = await as(BIG, `select appoint_role($1, 'president')`, [P2]);
ok(!r.err, '부장 양도(새 부장 임명)');
ok(J(await rolesOf(P1)) === '["server"]' && J(await rolesOf(P2)) === '["president"]', '기존 부장은 부장만 내려놓고 서버 관리자는 유지');
r = await as(P1, `select count(*)::int n from notifications where text like '%넘어갔습니다%'`);
ok(r.rows[0].n === 1, '기존 부장에게 알림');
r = await as(P1, `select count(*)::int n from private_settings`);
ok(r.rows[0].n === 0, '부장 직책을 잃으면 운영진 권한도 사라짐');
r = await as(BIG, `select appoint_role($1, 'vice')`, [P2]);
ok(!r.err && J(await rolesOf(P2)) === '["president","vice"]', '부장과 차장을 같은 사람이 맡을 수 있음');
ok(J(await rolesOf(A)) === '[]', '차장 양도로 기존 차장(A)은 일반 부원');
r = await as(A, `select count(*)::int n from private_settings`);
ok(r.rows[0].n === 0, '기존 차장은 운영진 권한을 잃음');

// 관리자 임명은 최고 관리자만
r = await as(BIG, `select appoint_role($1, 'admin')`, [P1]);
ok(r.err?.includes('최고 관리자만'), '관리자는 관리자를 임명할 수 없음');
r = await as(T, `select appoint_role($1, 'owner')`, [P1]);
ok(!!r.err, '최고 관리자는 임명 기능으로 만들 수 없음');
r = await as(P2, `select appoint_role($1, 'vice')`, [B]);
ok(r.err?.includes('관리자 권한'), '부장·차장은 직책을 임명할 수 없음');
r = await as(T, `select appoint_role($1, 'admin')`, [P1]);
ok(!r.err, '최고 관리자가 관리자 임명');
r = await as(BIG, `select revoke_role($1, 'admin')`, [P1]);
ok(r.err?.includes('최고 관리자만'), '관리자는 관리자를 해임할 수 없음');
r = await as(T, `select revoke_role($1, 'admin')`, [P1]);
ok(!r.err, '최고 관리자가 관리자 해임');
r = await as(T, `select revoke_role($1, 'owner')`, [T]);
ok(!!r.err, '최고 관리자 직책은 해임 기능으로 못 뺌');
r = await as(P2, `select revoke_role($1, 'server')`, [P1]);
ok(!!r.err, '부장은 서버 관리자를 해임할 수 없음');
r = await as(BIG, `select revoke_role($1, 'president')`, [A]);
ok(r.err?.includes('가진 회원이 아닙니다'), '없는 직책 해임 차단');
r = await as(BIG, `select revoke_role($1, 'server')`, [P1]);
ok(!r.err && J(await rolesOf(P1)) === '[]', '서버 관리자 해임');
const H = await signup('h2@school.hs.kr', '대기');
r = await as(T, `select appoint_role($1, 'vice')`, [H]);
ok(r.err?.includes('활동 중인'), '승인 대기 회원에게는 직책 불가');

// 마지막 관리자 보호
await db.exec(`delete from user_roles where role = 'admin' and member_id = '${BIG}'`);   // 시험용: 관리자를 T 한 명만 남김
r = await as(P2, `select set_user_status($1, 'graduated')`, [T]);
ok(r.err?.includes('마지막 관리자'), '마지막 관리자는 졸업 처리 불가');
r = await as(T, `select appoint_role($1, 'admin')`, [BIG]);
ok(!r.err, '관리자 다시 임명');
r = await as(P2, `select set_user_status($1, 'graduated')`, [BIG]);
ok(r.err?.includes('관리자만'), '부장은 관리자 계정의 상태를 바꿀 수 없음');
r = await as(BIG, `select set_user_status($1, 'graduated')`, [T]);
ok(r.err?.includes('최고 관리자만'), '관리자는 최고 관리자를 졸업 처리할 수 없음');
r = await as(T, `select revoke_role($1, 'admin')`, [T]);
ok(!r.err && J(await rolesOf(T)) === '["owner"]', '최고 관리자가 자기 관리자 직책만 내려놓아도 최고 관리자로 남음');
r = await as(T, `select appoint_role($1, 'admin')`, [T]);
ok(!r.err && J(await rolesOf(T)) === '["admin","owner"]', '다시 관리자 겸임');

// 16. 서버 관리자: 개인정보·관리 기능 불가, 세부 권한은 관리자가 조절
const SV = await newMember('sv@school.hs.kr', '서버');
r = await as(SV, `select server_status()`);
ok(r.err?.includes('권한'), '직책 없는 부원은 서버 상태 상세를 못 봄');
await as(BIG, `select appoint_role($1, 'server')`, [SV]);
await db.exec(`insert into system_status (kind, ok, detail) values ('backup', true, '{"size":1}'), ('error', false, '{"msg":"x"}')`);
r = await as(SV, `select server_status() s`);
ok(!r.err && Number(r.rows[0].s.counts.profiles) > 0 && r.rows[0].s.backup?.ok === true && r.rows[0].s.errors.length === 1, '서버 관리자: 상세 상태·백업·오류 기록');
ok(!J(r.rows[0].s).includes('@'), '서버 상태에는 이메일이 들어 있지 않음');
r = await as(SV, `select count(*)::int n from member_emails`);
ok(r.rows[0].n === 1, '서버 관리자는 다른 회원 이메일을 못 읽음');
r = await as(SV, `select count(*)::int n from user_accounts`);
ok(r.rows[0].n === 1, '서버 관리자는 계정 연결 목록(이메일)을 못 읽음');
r = await as(SV, `select count(*)::int n from audit_logs`);
ok(r.rows[0].n === 0, '서버 관리자는 감사 기록을 못 읽음');
r = await as(SV, `select count(*)::int n from private_settings`);
ok(r.rows[0].n === 0, '서버 관리자는 명단 설정을 못 읽음');
r = await as(SV, `select appoint_role($1, 'vice')`, [B]);
ok(!!r.err, '서버 관리자는 직책을 임명할 수 없음');
r = await as(SV, `select update_settings(p_club_name => '해킹')`);
ok(r.err?.includes('운영진'), '서버 관리자는 설정을 바꿀 수 없음');
r = await as(SV, `select invite_account($1, 'sv-x@school.hs.kr')`, [B]);
ok(r.err?.includes('계정 연결 권한'), '서버 관리자는 계정 연결을 할 수 없음');
r = await as(SV, `select set_role_permission('server', 'server.detail', true)`);
ok(!!r.err, '서버 관리자는 권한 설정을 바꿀 수 없음');
r = await as(T, `select set_role_permission('server', 'server.backup', false)`);
ok(!r.err, '관리자가 서버 관리자의 백업 확인 권한을 끔');
r = await as(SV, `select server_status() s`);
ok(!r.err && r.rows[0].s.backup === null && r.rows[0].s.errors !== null, '끈 세부 권한은 숨겨지고 나머지는 유지');
await as(T, `select set_role_permission('server', 'server.detail', false)`);
r = await as(SV, `select server_status()`);
ok(r.err?.includes('권한'), '상세 권한을 끄면 서버 관리자도 못 봄');
r = await as(T, `select server_status() s`);
ok(!r.err && r.rows[0].s.backup?.ok === true, '관리자는 항상 서버 상태를 봄');
r = await as(T, `select set_role_permission('server', 'accounts.link', true)`);
ok(r.err?.includes('설정할 수 없는'), '서버 관리자에게 계정 연결 권한은 줄 수 없음');
r = await as(T, `select set_role_permission('vice', 'server.detail', true)`);
ok(!!r.err, '목록에 없는 권한은 설정 불가');
r = await as(B, `select set_role_permission('server', 'server.detail', true)`);
ok(!!r.err, '일반 부원은 권한 설정 불가');
await as(T, `select set_role_permission('server', 'server.detail', true)`);
await as(T, `select set_role_permission('server', 'server.backup', true)`);
r = await as(SV, `select count(*)::int n from notifications where text like '%권한이 바뀌었습니다%'`);
ok(r.rows[0].n >= 1, '권한 변경은 해당 직책 보유자에게 알림');
r = await as(B, `select server_status()`);
ok(r.err?.includes('권한'), '일반 부원은 서버 상태 상세를 못 봄');

// 부장·차장에게 위임 (계정 연결)
r = await as(P2, `select invite_account($1, 'deleg@school.hs.kr')`, [B]);
ok(r.err?.includes('계정 연결 권한'), '위임 전: 부장은 계정 연결 불가');
await as(T, `select set_role_permission('president', 'accounts.link', true)`);
r = await as(P2, `select invite_account($1, 'deleg@school.hs.kr')`, [B]);
ok(!r.err, '위임 후: 부장이 계정 연결(사전 등록) 가능');
r = await as(P2, `select count(*)::int n from user_accounts`);
ok(r.rows[0].n > 1, '위임받은 부장은 계정 연결 목록을 봄');
r = await as(P2, `select invite_account($1, 'steal@school.hs.kr')`, [T]);
ok(r.err?.includes('관리자만'), '위임받은 부장도 최고 관리자 회원에는 계정을 사전 등록할 수 없음');
r = await as(P2, `select update_settings(p_max_file_kb => 1000)`);
ok(r.err?.includes('관리자만'), '부장은 파일 용량 제한을 바꿀 수 없음');
await as(T, `select set_role_permission('president', 'accounts.link', false)`);
r = await as(P2, `select invite_account($1, 'deleg2@school.hs.kr')`, [B]);
ok(r.err?.includes('계정 연결 권한'), '위임을 끄면 다시 불가');
await db.exec(`delete from account_invites`);

// 17. 계정 연결: 사전 등록 → 새 계정이 기존 회원에 붙는다
const MM = await newMember('m@school.hs.kr', '엠');
r = await as(MM, `select create_project('엠 프로젝트', '', 'free', 5, $1::jsonb) id`, [files()]);
const MP = r.rows[0].id;
r = await as(T, `select invite_account($1, 'x@gmail.com')`, [MM]);
ok(r.err?.includes('학교 계정'), '다른 도메인은 사전 등록 불가');
r = await as(T, `select invite_account($1, 'm-new@school.hs.kr')`, [MM]);
ok(!r.err, '사전 등록');
r = await as(T, `select invite_account($1, 'm@school.hs.kr')`, [B]);
ok(r.err?.includes('이미 가입'), '이미 쓰이는 계정은 사전 등록 불가');
r = await as(T, `select invite_account($1, 'm-new@school.hs.kr')`, [B]);
ok(r.err?.includes('다른 회원'), '다른 회원에게 등록된 이메일은 중복 등록 불가');
r = await as(B, `select invite_account($1, 'b-new@school.hs.kr')`, [B]);
ok(r.err?.includes('계정 연결 권한'), '일반 부원은 사전 등록 불가');
const profilesBefore = await cnt(`select 1 from profiles`);
const MM2 = await signup('m-new@school.hs.kr', '엠 새계정');
ok(!String(MM2).startsWith('ERR'), '사전 등록된 새 계정으로 가입(첫 로그인)');
ok(await cnt(`select 1 from profiles`) === profilesBefore, '새 회원이 만들어지지 않음');
ok(await cnt(`select 1 from profiles where name = '엠 새계정'`) === 0, '이름이 달라도 사전 등록 이메일로 기존 회원에 연결');
ok(await cnt(`select 1 from user_accounts where member_id = '${MM}' and status = 'active'`) === 2, '한 회원에 계정 두 개');
ok(await cnt(`select 1 from account_invites where email = 'm-new@school.hs.kr'`) === 0, '사전 등록은 사용되고 사라짐');
r = await as(MM2, `select private.my_member_id() m`);
ok(r.rows[0].m === MM, '새 계정으로 로그인해도 같은 회원');
r = await as(MM2, `select create_project('새 계정으로 올림', '', 'free', 5, $1::jsonb) id`, [files()]);
ok(!r.err && (await db.query(`select owner_id from projects where id = $1`, [r.rows[0].id])).rows[0].owner_id === MM, '새 계정으로 올린 프로젝트도 같은 회원 소유');
r = await as(MM2, `select count(*)::int n from projects where owner_id = $1`, [MM]);
ok(r.rows[0].n === 2, '기존 프로젝트가 그대로 이어짐');
ok(await cnt(`select 1 from audit_logs where action = 'account.linked'`) >= 1, '계정 연결이 감사 기록에 남음');
r = await as(MM2, `select count(*)::int n from notifications where text like '%연결되었습니다%'`);
ok(r.rows[0].n === 1, '연결 알림');

// 승인 대기 회원 병합
const PM = await signup('late@school.hs.kr', '늦은');
const PMID = '00000000-0000-0000-0000-0000000000aa';
await db.exec(`insert into projects (id, title, owner_id, root_id, permission) values ('${PMID}', 'x', '${PM}', '${PMID}', 'free')`);
r = await as(T, `select link_account($1, $2)`, [PM, MM]);
ok(r.err?.includes('올린 기록'), '기록이 있는 대기 회원은 병합 불가');
await db.exec(`delete from projects where id = '${PMID}'`);
r = await as(MM, `select link_account($1, $2)`, [PM, MM]);
ok(!!r.err, '일반 부원은 병합 불가');
r = await as(T, `select link_account($1, $2)`, [B, MM]);
ok(r.err?.includes('승인 대기'), '승인된 회원은 병합 대상(대기 회원)이 될 수 없음');
r = await as(T, `select link_account($1, $2)`, [PM, PM]);
ok(!!r.err, '같은 회원끼리 병합 불가');
r = await as(T, `select link_account($1, $2)`, [PM, MM]);
ok(!r.err, '대기 회원의 계정을 기존 회원에 연결');
ok(await cnt(`select 1 from profiles where id = '${PM}'`) === 0, '빈 대기 회원은 정리됨');
r = await as(PM, `select private.my_member_id() m`);
ok(r.rows[0].m === MM, '병합된 계정은 기존 회원으로 로그인');
ok(await cnt(`select 1 from audit_logs where action = 'account.merged'`) === 1, '병합이 감사 기록에 남음');

// 연결 해제: 마지막 계정은 불가
r = await as(MM, `select unlink_account($1)`, [PM]);
ok(!!r.err, '일반 부원은 연결 해제 불가');
r = await as(T, `select unlink_account($1)`, [PM]);
ok(!r.err, '연결 해제');
r = await as(PM, `select private.my_member_id() m`);
ok(r.rows[0].m === null, '해제된 계정은 회원으로 인식되지 않음');
r = await as(T, `select unlink_account($1)`, [MM2]);
ok(!r.err, '두 번째 계정 연결 해제');
r = await as(T, `select unlink_account($1)`, [MM]);
ok(r.err?.includes('마지막'), '마지막 계정은 해제 불가');
ok(await cnt(`select 1 from audit_logs where action = 'account.unlinked'`) === 2, '연결 해제가 감사 기록에 남음');

// 로그인 계정이 지워져도 회원은 남는다
const GONE = await newMember('gone@school.hs.kr', '사라짐');
await as(GONE, `select create_project('남는 프로젝트', '', 'free', 5, $1::jsonb)`, [files()]);
await db.query(`delete from auth.users where id = $1`, [GONE]);
ok(await cnt(`select 1 from profiles where id = '${GONE}'`) === 1, '로그인 계정을 지워도 회원은 남음');
ok(await cnt(`select 1 from projects where owner_id = '${GONE}'`) === 1, '프로젝트 소유도 그대로');
ok(await cnt(`select 1 from user_accounts where member_id = '${GONE}' and status = 'removed'`) === 1, '계정 연결은 "삭제됨"으로 표시');
r = await as(GONE, `select private.my_member_id() m`);
ok(r.rows[0].m === null, '삭제된 계정은 로그인 불가');

// 18. 운영 연도·차시
const yq = async (ts) => (await db.query(`select private.year_of($1::timestamptz) y`, [ts])).rows[0].y;
ok(await yq('2027-02-28 23:59:00+09') === 2026, '2027-02-28 23:59 KST → 2026 운영 연도');
ok(await yq('2027-03-01 00:00:00+09') === 2027, '2027-03-01 00:00 KST → 2027 운영 연도');
ok(await yq('2027-02-28 14:59:59+00') === 2026 && await yq('2027-02-28 15:00:00+00') === 2027, 'UTC 로 줄 때도 한국 시간 기준');
ok(await yq('2028-02-29 12:00:00+09') === 2027, '윤년 2월 29일은 전년도 운영 연도');
ok(await yq('2026-12-31 23:00:00+09') === 2026 && await yq('2027-01-15 00:00:00+09') === 2026, '연말·연초는 같은 운영 연도');
for (let i = 0; i < 3; i++) { r = await as(B, `select public.ensure_academic_year() y`); }
ok(!r.err && r.rows[0].y === curYear, 'ensure_academic_year 는 일반 부원도 호출 가능, 현재 연도 반환');
ok(await cnt(`select 1 from academic_years where year = ${curYear}`) === 1, '여러 번 불러도 연도 1행');
ok(await cnt(`select 1 from sessions where year = ${curYear}`) === 10, '여러 번 불러도 차시 10개');
ok(await cnt(`select 1 from academic_years where status = 'current'`) === 1, '현재 연도는 하나');
ok(await cnt(`select 1 from membership_history where year = ${curYear} and member_id = '${A}'`) === 1, '활동 회원은 현재 연도 명단에 있음');
r = await as(null, `select count(*)::int n from sessions`);
ok(r.rows[0].n === 0, '로그인하지 않으면 차시도 못 봄');
r = await as(B, `select count(*)::int n from sessions`);
ok(r.rows[0].n >= 10, '부원은 차시를 봄');
// 지난 연도: 프로젝트가 있던 해는 목록·차시가 생기고 보관됨
r = await as(B, `select create_project('옛날 작품', '', 'free', 5, $1::jsonb) id`, [files()]);
const OLD = r.rows[0].id;
await db.exec(`update projects set year = 2025 where id = '${OLD}'`);
await as(B, `select public.ensure_academic_year()`);
ok(await cnt(`select 1 from academic_years where year = 2025 and status = 'archived'`) === 1, '프로젝트가 있는 지난 연도는 보관 상태로 생김');
ok(await cnt(`select 1 from sessions where year = 2025`) === 10, '지난 연도에도 1~10차시');
ok(await cnt(`select 1 from academic_years where status = 'current'`) === 1, '현재 연도는 여전히 하나');
ok(await cnt(`select 1 from projects where id = '${OLD}'`) === 1, '연도 정리는 기존 데이터를 지우지 않음');
ok((await db.query(`select year from projects where id = '${P}'`)).rows[0].year === curYear, '새 프로젝트의 운영 연도는 업로드 시점으로 정해짐');
const S25 = (await db.query(`select id from sessions where year = 2025 and no = 1`)).rows[0].id;
const SCUR = (await db.query(`select id from sessions where year = ${curYear} and no = 1`)).rows[0].id;
// 차시 수정
r = await as(B, `select update_session($1, '1차시 오리엔테이션', '2026-03-10', '첫 모임')`, [SCUR]);
ok(r.err?.includes('운영진'), '일반 부원은 차시 수정 불가');
r = await as(P2, `select update_session($1, '1차시 오리엔테이션', '2026-03-10', '첫 모임')`, [SCUR]);
ok(!r.err && (await db.query(`select title, held_on::text d from sessions where id = $1`, [SCUR])).rows[0].title === '1차시 오리엔테이션', '운영진(부장)은 현재 연도 차시 수정');
r = await as(P2, `select update_session($1, '  ', null, '')`, [SCUR]);
ok(r.err?.includes('제목'), '차시 제목은 비울 수 없음');
r = await as(P2, `select update_session($1, '고침', null, '')`, [S25]);
ok(r.err?.includes('관리자만'), '지난 연도 차시는 운영진도 수정 불가');
r = await as(BIG, `select update_session($1, '2025 1차시', '2025-03-10', '옛 기록')`, [S25]);
ok(!r.err, '관리자는 지난 연도 차시 수정');
ok(await cnt(`select 1 from audit_logs where action = 'session.updated_past'`) === 1, '지난 연도 수정은 감사 기록에 남음');
// 프로젝트 ↔ 차시 연결
r = await as(B, `select link_project_session($1, $2)`, [MP, SCUR]);
ok(r.err?.includes('작성자 또는 운영진'), '남의 프로젝트는 차시에 연결 불가');
r = await as(MM, `select link_project_session($1, $2)`, [MP, SCUR]);
ok(!r.err, '작성자가 현재 연도 차시에 연결');
r = await as(P2, `select link_project_session($1, $2)`, [MP, SCUR]);
ok(!r.err && await cnt(`select 1 from project_sessions where project_id = '${MP}'`) === 1, '운영진도 연결 가능, 중복 연결은 한 번만');
r = await as(MM, `select link_project_session($1, $2)`, [MP, S25]);
ok(r.err?.includes('관리자만'), '작성자도 지난 연도 차시에는 연결 불가');
r = await as(BIG, `select link_project_session($1, $2)`, [MP, S25]);
ok(!r.err && await cnt(`select 1 from audit_logs where action = 'session.link_past'`) === 1, '관리자는 지난 연도 차시에 연결(감사 기록)');
r = await as(B, `select count(*)::int n from project_sessions`);
ok(r.rows[0].n === 2, '부원은 연결 현황을 봄');
r = await as(MM, `select unlink_project_session($1, $2)`, [MP, S25]);
ok(!!r.err, '작성자도 지난 연도 연결은 해제 불가');
r = await as(MM, `select unlink_project_session($1, $2)`, [MP, SCUR]);
ok(!r.err && await cnt(`select 1 from project_sessions where project_id = '${MP}'`) === 1, '연결 해제');
r = await as(BIG, `select unlink_project_session($1, $2)`, [MP, S25]);
ok(!r.err && await cnt(`select 1 from audit_logs where action = 'session.unlink_past'`) === 1, '관리자는 지난 연도 연결 해제(감사 기록)');
r = await as(B, `select link_project_session($1, $2)`, [Q, SCUR]);
ok(!!r.err, '숨김 프로젝트는 일반 부원이 연결할 수 없음');
// 연도별 회원 기록
r = await as(B, `select upsert_membership($1, ${curYear}, 5, 2)`, [B]);
ok(r.err?.includes('관리자 권한'), '일반 부원은 명단 수정 불가');
r = await as(T, `select upsert_membership($1, ${curYear}, 5, 2)`, [B]);
ok(!r.err && (await db.query(`select grade from membership_history where member_id = $1 and year = ${curYear}`, [B])).rows[0].grade === 2, '관리자가 연도별 학년 기록');
r = await as(T, `select upsert_membership($1, 2025, 5, 1)`, [B]);
ok(!r.err && await cnt(`select 1 from audit_logs where action = 'membership.updated_past'`) === 1, '지난 연도 명단 수정은 감사 기록에 남음');
ok(await cnt(`select 1 from membership_history where member_id = '${B}'`) === 2, '연도별 기록은 연도마다 따로 저장됨');
r = await as(T, `select upsert_membership($1, 2020, 5, 1)`, [B]);
ok(r.err?.includes('운영 연도가 없습니다'), '없는 연도는 거절');
r = await as(T, `select upsert_membership($1, ${curYear}, 5, 9)`, [B]);
ok(r.err?.includes('학년'), '학년 범위 검사');

// 19. 서버 상태: 누구나 연결 확인, 기록은 10분에 한 번
r = await asAnon(`select public.ping() p`);
ok(!r.err && r.rows[0].p.ok === true && !!r.rows[0].p.now, '로그인 없이 연결 확인(ping)');
await asAnon(`select public.ping()`);
await as(B, `select public.ping()`);
ok(await cnt(`select 1 from system_status where kind = 'ping'`) === 1, 'ping 기록은 10분에 한 번만 남음');
await db.exec(`update system_status set at = now() - interval '11 minutes' where kind = 'ping'`);
await asAnon(`select public.ping()`);
ok(await cnt(`select 1 from system_status where kind = 'ping'`) === 2, '10분이 지나면 다시 기록');
r = await asAnon(`select count(*)::int n from system_status`);
ok(!!r.err || r.rows[0].n === 0, '상태 기록 테이블은 직접 읽을 수 없음');
r = await as(T, `select count(*)::int n from system_status`);
ok(!!r.err || r.rows[0].n === 0, '관리자도 상태 기록은 server_status 로만 봄');
r = await asAnon(`select public.server_status()`);
ok(!!r.err, '로그인 없이는 서버 상태 상세 불가');
r = await asAnon(`select public.ensure_academic_year()`);
ok(!!r.err, '로그인 없이는 연도 전환 불가');
r = await asAnon(`insert into system_status (kind) values ('ping')`);
ok(!!r.err, '상태 기록 직접 쓰기 불가');

// 20. 최고 관리자 이양 (2단계)
r = await as(BIG, `select propose_owner_transfer($1)`, [P1]);
ok(r.err?.includes('최고 관리자만'), '관리자는 이양을 제안할 수 없음');
r = await as(T, `select propose_owner_transfer($1)`, [T]);
ok(r.err?.includes('자기 자신'), '자기 자신에게 이양 불가');
r = await as(T, `select propose_owner_transfer($1)`, [H]);
ok(r.err?.includes('활동 중인'), '대기 회원에게 이양 불가');
r = await as(T, `select propose_owner_transfer($1) id`, [P1]);
const OT1 = r.rows?.[0]?.id; ok(OT1, '이양 제안');
r = await as(T, `select propose_owner_transfer($1)`, [B]);
ok(r.err?.includes('진행 중'), '진행 중인 제안이 있으면 새 제안 불가');
ok(J(await rolesOf(T)) === '["admin","owner"]' && J(await rolesOf(P1)) === '[]', '제안만으로는 직책이 바뀌지 않음');
r = await as(P1, `select count(*)::int n from notifications where text like '%이양을 제안%'`);
ok(r.rows[0].n === 1, '받는 사람에게 알림');
r = await as(T, `select accept_owner_transfer($1)`, [OT1]);
ok(r.err?.includes('본인만'), '제안한 사람이 스스로 수락할 수 없음');
r = await as(BIG, `select accept_owner_transfer($1)`, [OT1]);
ok(r.err?.includes('본인만'), '제3자는 수락할 수 없음');
r = await as(B, `select count(*)::int n from owner_transfers`);
ok(r.rows[0].n === 0, '관련 없는 부원은 이양 제안을 못 봄');
r = await as(P1, `select count(*)::int n from owner_transfers`);
ok(r.rows[0].n === 1, '받는 사람은 제안을 봄');
r = await as(B, `select cancel_owner_transfer($1)`, [OT1]);
ok(r.err?.includes('제안한 사람 또는 받은 사람'), '제3자는 취소할 수 없음');
r = await as(P1, `select cancel_owner_transfer($1)`, [OT1]);
ok(!r.err, '받는 사람이 거절(취소)');
ok(J(await rolesOf(T)) === '["admin","owner"]', '취소해도 직책 변화 없음');
r = await as(P1, `select accept_owner_transfer($1)`, [OT1]);
ok(r.err?.includes('이미 처리'), '취소된 제안은 수락 불가');
r = await as(T, `select propose_owner_transfer($1) id`, [P1]);
const OT2 = r.rows[0].id;
r = await as(T, `select cancel_owner_transfer($1)`, [OT2]);
ok(!r.err, '제안한 사람이 수락 전에 취소');
r = await as(T, `select propose_owner_transfer($1) id`, [P1]);
const OT3 = r.rows[0].id;
r = await as(P1, `select accept_owner_transfer($1)`, [OT3]);
ok(!r.err, '받는 사람이 본인 계정으로 수락');
ok(J(await rolesOf(P1)) === '["admin","owner"]', '새 최고 관리자는 관리자도 가짐');
ok(J(await rolesOf(T)) === '["admin"]', '이전 최고 관리자는 관리자 직책을 유지');
r = await as(T, `select propose_owner_transfer($1)`, [B]);
ok(r.err?.includes('최고 관리자만'), '이양 후 이전 최고 관리자는 더 이상 이양 불가');
r = await as(T, `select appoint_role($1, 'admin')`, [B]);
ok(r.err?.includes('최고 관리자만'), '이양 후 이전 최고 관리자는 관리자 임명 불가');
r = await as(P1, `select appoint_role($1, 'admin')`, [B]);
ok(!r.err, '새 최고 관리자는 관리자 임명 가능');
ok(await cnt(`select 1 from owner_transfers where status = 'accepted'`) === 1 && await cnt(`select 1 from owner_transfers where status = 'cancelled'`) === 2, '이양 제안 상태 기록');
ok(await cnt(`select 1 from audit_logs where action = 'owner.transferred'`) === 1, '이양이 감사 기록에 남음');

// 21. 감사 기록
r = await as(MM, `select count(*)::int n from audit_logs`);
ok(r.rows[0].n === 0, '일반 부원은 감사 기록을 못 봄');
r = await as(P2, `select count(*)::int n from audit_logs`);
ok(r.rows[0].n === 0, '부장·차장도 감사 기록을 못 봄');
r = await as(T, `select count(*)::int n from audit_logs`);
ok(r.rows[0].n > 10, '관리자는 감사 기록을 봄');
ok(await cnt(`select 1 from audit_logs where action in ('role.appointed', 'role.revoked', 'settings.updated', 'member.status', 'member.approved', 'role.permission', 'project.hidden')`) >= 7, '주요 변경이 감사 기록에 남음');
r = await as(T, `delete from audit_logs`);
ok(!!r.err, '관리자도 감사 기록을 지울 수 없음');
r = await as(T, `update audit_logs set action = 'x'`);
ok(!!r.err, '관리자도 감사 기록을 고칠 수 없음');
r = await db.query(`delete from audit_logs`).then(() => 'OK', (e) => e.message);
ok(r.includes('지울 수 없습니다'), '서버(DB) 안에서도 감사 기록은 수정·삭제 불가');
r = await db.query(`truncate audit_logs`).then(() => 'OK', (e) => e.message);
ok(r.includes('지울 수 없습니다'), '감사 기록 비우기도 불가');

// 22. 최후 복구: SQL 편집기에서만
r = await as(T, `select private.emergency_grant_owner('POP-0001')`);
ok(!!r.err, '로그인한 관리자도 emergency_grant_owner 를 호출할 수 없음');
r = await asAnon(`select private.emergency_grant_owner('POP-0001')`);
ok(!!r.err, '비로그인도 호출 불가');
const noB = (await db.query(`select member_no from profiles where id = $1`, [B])).rows[0].member_no;
r = await db.query(`select private.emergency_grant_owner('POP-9999')`).then(() => 'OK', (e) => e.message);
ok(r.includes('찾을 수 없'), '없는 회원 번호는 거절');
await db.query(`select private.emergency_grant_owner($1)`, [noB]);
ok(J(await rolesOf(B)) === '["admin","owner"]', '긴급 복구: 회원 번호로 최고 관리자 + 관리자 부여');
ok(await cnt(`select 1 from audit_logs where action = 'role.emergency_owner'`) === 1, '긴급 복구가 감사 기록에 남음');

// =====================================================================
// v2.1: 2단계 — 파일 저장소(Storage), 팀 프로젝트, 게시판·공지
// =====================================================================
const putObj = (name, size = 1000, mime = 'application/pdf') =>
  db.query(`insert into storage.objects (bucket_id, name, metadata) values ('pop-files', $1, $2)`, [name, { size, mimetype: mime }]);
const objCount = async (uid, name) => (await as(uid, `select count(*)::int n from storage.objects where name = $1`, [name])).rows?.[0]?.n ?? -1;
const uuidv = () => crypto.randomUUID();
const TL = await newMember('tl@school.hs.kr', '팀장');
const TM = await newMember('tm@school.hs.kr', '팀원');
const TX = await newMember('tx@school.hs.kr', '외부부원');
const ST = await newMember('st@school.hs.kr', '운영');
const SV2 = await newMember('sv2@school.hs.kr', '서버지기');
await as(T, `select appoint_role($1, 'president')`, [ST]);
await as(T, `select appoint_role($1, 'server')`, [SV2]);

// 24. 저장소 설정
r = await db.query(`select public, file_size_limit from storage.buckets where id = 'pop-files'`);
ok(r.rows.length === 1 && r.rows[0].public === false, 'pop-files 버킷은 비공개로 만들어짐');
ok(await cnt(`select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname in ('pop_files_insert', 'pop_files_select')`) === 2, 'Storage 정책(추가·열람) 2개');
ok(await cnt(`select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd in ('UPDATE', 'ALL')`) === 0, 'Storage 수정 정책은 없음(덮어쓰기 불가)');
ok(await cnt(`select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd = 'DELETE' and policyname = 'pop_files_delete'`) === 1
  && await cnt(`select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and cmd = 'DELETE'`) === 1, 'Storage 삭제 정책은 관리자용 고아 파일 정리 하나뿐');
ok((await db.query(`select max_upload_mb from settings`)).rows[0].max_upload_mb === 20, '업로드 한도 기본 20MB');
r = await as(ST, `select update_settings(p_max_upload_mb => 5)`);
ok(r.err?.includes('관리자만'), '운영진(비관리자)은 업로드 한도를 못 바꿈');
r = await as(T, `select update_settings(p_max_upload_mb => 51)`);
ok(r.err?.includes('1~50MB'), '업로드 한도는 1~50MB');
r = await as(T, `select update_settings(p_club_name => '동아리')`);
ok(!r.err, 'update_settings 새 인자 추가 후에도 이름 지정 호출이 모호하지 않음');

// 25. 팀 만들기·초대·수락·탈퇴
r = await as(TL, `select create_team('로봇팀', '로봇을 만든다', '대회 출전') id`);
const TEAM = r.rows?.[0]?.id; ok(TEAM, '팀 만들기');
r = await as(TL, `select leader = $2 as lead, status, year from team_projects where id = $1`, [TEAM, TL]);
ok(r.rows[0].lead && r.rows[0].status === 'planning' && r.rows[0].year === curYear, '만든 사람이 팀장, 기획 중, 현재 연도');
ok(await cnt(`select 1 from team_members where team_id = '${TEAM}' and member_id = '${TL}' and status = 'active'`) === 1, '팀장은 팀원(active)으로 등록');
r = await as(TX, `select create_team('   ')`);
ok(r.err?.includes('팀 이름'), '팀 이름 필수');
r = await as(TX, `select name, (select count(*)::int from team_members where team_id = $1) m from team_projects where id = $1`, [TEAM]);
ok(r.rows.length === 1 && r.rows[0].m === 1, '일반 부원도 팀 이름·팀원 명단은 볼 수 있음');
r = await as(TX, `select invite_team_member($1, $2)`, [TEAM, TX]);
ok(r.err?.includes('팀장만'), '팀장이 아니면 초대 불가');
r = await as(TL, `select invite_team_member($1, $2, '디자인')`, [TEAM, TM]);
ok(!r.err, '팀장이 초대');
r = await as(TL, `select invite_team_member($1, $2)`, [TEAM, TM]);
ok(r.err?.includes('이미 초대'), '중복 초대 차단');
r = await as(TL, `select invite_team_member($1, $2)`, [TEAM, H]);
ok(r.err?.includes('활동 중인'), '승인 대기 회원은 초대 불가');
ok(await cnt(`select 1 from notifications where user_id = '${TM}' and text like '%초대했습니다%'`) === 1, '초대 알림');
r = await as(TX, `select count(*)::int n from team_members where team_id = $1 and member_id = $2`, [TEAM, TM]);
ok(r.rows[0].n === 0, '초대 중인 사람은 다른 부원에게 안 보임');
r = await as(TM, `select count(*)::int n from team_members where team_id = $1 and member_id = $2`, [TEAM, TM]);
ok(r.rows[0].n === 1, '초대받은 본인은 봄');
r = await as(TM, `select team_id from team_files where team_id = $1`, [TEAM]);
ok(r.rows.length === 0, '초대만 받은 사람은 작업 공간 파일 목록을 못 봄(팀원 아님)');
r = await as(TX, `select respond_team_invite($1, true)`, [TEAM]);
ok(r.err?.includes('받은 초대가 없'), '초대받지 않은 사람은 수락 불가');
r = await as(TM, `select respond_team_invite($1, true)`, [TEAM]);
ok(!r.err, '초대 수락');
ok(await cnt(`select 1 from team_members where team_id = '${TEAM}' and member_id = '${TM}' and status = 'active' and joined_at is not null`) === 1, '수락하면 active');
r = await as(TL, `select leave_team($1)`, [TEAM]);
ok(r.err?.includes('팀장은 팀을 떠날 수 없'), '팀장은 넘기기 전에는 탈퇴 불가');
r = await as(TM, `select leave_team($1)`, [TEAM]);
ok(!r.err, '팀원 탈퇴');
ok(await cnt(`select 1 from team_members where team_id = '${TEAM}' and member_id = '${TM}' and status = 'left'`) === 1, '탈퇴하면 left');
await as(TL, `select invite_team_member($1, $2, '디자인')`, [TEAM, TM]);
r = await as(TM, `select respond_team_invite($1, true)`, [TEAM]);
ok(!r.err, '다시 초대받아 수락');
await as(TL, `select invite_team_member($1, $2)`, [TEAM, TX]);
r = await as(TX, `select respond_team_invite($1, false)`, [TEAM]);
ok(!r.err && await cnt(`select 1 from team_members where team_id = '${TEAM}' and member_id = '${TX}' and status = 'left'`) === 1, '초대 거절');
r = await as(TX, `insert into team_members (team_id, member_id, status) values ('${TEAM}', '${TX}', 'active')`);
ok(!!r.err, '팀원 표 직접 insert 차단');

// 26. 파일: Storage 정책과 버전
const f1 = `team/${TEAM}/${uuidv()}-설계서.pdf`;
r = await as(TX, `insert into storage.objects (bucket_id, name, metadata) values ('pop-files', $1, '{"size":10}')`, [f1]);
ok(!!r.err, '팀원이 아닌 사람은 팀 폴더에 올릴 수 없음(Storage 정책)');
r = await as(TM, `insert into storage.objects (bucket_id, name, metadata) values ('pop-files', $1, '{"size":1000,"mimetype":"application/pdf"}')`, [f1]);
ok(!r.err, '팀원은 팀 폴더에 올릴 수 있음');
ok(await objCount(TL, f1) === 1 && await objCount(TM, f1) === 1, '팀원은 팀 파일 열람');
ok(await objCount(TX, f1) === 0, '팀원이 아닌 부원은 팀 파일을 못 봄(Storage 정책)');
ok(await objCount(ST, f1) === 1, '운영진은 팀 파일 열람');
ok(await objCount(SV2, f1) === 0, '서버 관리자는 팀 파일을 못 봄');
ok(await objCount(null, f1) === 0, '비로그인은 팀 파일을 못 봄');
r = await as(TM, `update storage.objects set name = name || 'x' where name = $1 returning name`, [f1]);
ok(!r.err && r.rows.length === 0, '올린 파일은 수정(덮어쓰기·이름 변경)할 수 없음');
r = await as(TM, `delete from storage.objects where name = $1 returning name`, [f1]);
ok(!r.err && r.rows.length === 0 && await objCount(TM, f1) === 1, '올린 파일은 지울 수 없음');
r = await as(TM, `insert into storage.objects (bucket_id, name, metadata) values ('pop-files', $1, '{"size":10}')`, [f1]);
ok(!!r.err, '같은 경로로 다시 올리기(덮어쓰기) 불가');
const otherTeam = uuidv();
r = await as(TM, `insert into storage.objects (bucket_id, name, metadata) values ('pop-files', $1, '{"size":10}')`, [`team/${otherTeam}/${uuidv()}-a.pdf`]);
ok(!!r.err, '없는 팀 폴더에는 올릴 수 없음');
r = await as(TM, `insert into storage.objects (bucket_id, name, metadata) values ('pop-files', $1, '{"size":10}')`, [`etc/${uuidv()}.pdf`]);
ok(!!r.err, '정해진 폴더 밖 경로는 올릴 수 없음');

r = await as(TM, `select register_team_file($1, $2, '설계서.pdf', '첫 버전') id`, [TEAM, `team/${TEAM}/${uuidv()}-없는파일.pdf`]);
ok(r.err?.includes('찾을 수 없'), '실제로 올라와 있지 않으면 등록 실패');
r = await as(TX, `select register_team_file($1, $2, '설계서.pdf')`, [TEAM, f1]);
ok(r.err?.includes('팀원만'), '팀원이 아니면 등록 불가');
r = await as(TM, `select register_team_file($1, $2, '설계서.pdf', '첫 버전') id`, [TEAM, f1]);
const FV1 = r.rows?.[0]?.id; ok(FV1, '파일 등록(v1)');
r = await as(TM, `select register_team_file($1, $2, '설계서.pdf')`, [TEAM, f1]);
ok(r.err?.includes('이미 등록'), '같은 경로 중복 등록 불가');
const f2 = `team/${TEAM}/${uuidv()}-설계서.pdf`;
await putObj(f2, 2000);
r = await as(TL, `select register_team_file($1, $2, '설계서.pdf', '표지 수정') id`, [TEAM, f2]);
const FV2 = r.rows?.[0]?.id; ok(FV2, '같은 이름으로 다시 올리면 등록');
r = await as(TL, `select version_no, file_id from team_file_versions where id = $1`, [FV2]);
const FILE1 = r.rows[0].file_id;
ok(r.rows[0].version_no === 2, '같은 파일은 새 버전(v2)으로 쌓임');
ok(await cnt(`select 1 from team_files where team_id = '${TEAM}'`) === 1, '파일은 하나, 버전만 늘어남');
ok((await db.query(`select path from team_file_versions where id = $1`, [FV1])).rows[0].path === f1, '이전 버전의 파일은 그대로 남음');
const f3 = `team/${TEAM}/${uuidv()}-회의록.docx`;
await putObj(f3, 500, 'application/vnd.openxmlformats');
r = await as(TM, `select register_team_file($1, $2, '회의록.docx', '', null) id`, [TEAM, f3]);
const FV3 = r.rows?.[0]?.id; ok(FV3 && await cnt(`select 1 from team_files where team_id = '${TEAM}'`) === 2, '다른 이름은 새 파일');
const f4 = `team/${TEAM}/${uuidv()}-회의록-수정.docx`;
await putObj(f4, 600);
r = await as(TM, `select register_team_file($1, $2, '회의록-수정.docx', '수정', $3) id`, [TEAM, f4, (await db.query(`select file_id from team_file_versions where id = $1`, [FV3])).rows[0].file_id]);
ok(!r.err && (await db.query(`select version_no from team_file_versions where id = $1`, [r.rows[0].id])).rows[0].version_no === 2, '파일을 직접 골라 새 버전으로 올릴 수 있음');
r = await as(TM, `update team_file_versions set path = 'x' where id = $1`, [FV1]);
ok(!!r.err, '버전 표 직접 수정 차단');
r = await as(TM, `insert into team_file_versions (file_id, version_no, path) values ('${FILE1}', 9, 'x')`);
ok(!!r.err, '버전 표 직접 추가 차단');
// 차단 확장자·용량
for (const [bad, label] of [['virus.exe', 'exe'], ['run.BAT', 'bat'], ['x.ps1', 'ps1'], ['tool.jar', 'jar'], ['setup.msi', 'msi'], ['a.sh', 'sh'], ['a.dmg', 'dmg']]) {
  const bp = `team/${TEAM}/${uuidv()}-${bad}`;
  await putObj(bp, 100);
  r = await as(TM, `select register_team_file($1, $2, $3)`, [TEAM, bp, bad]);
  ok(r.err?.includes('올릴 수 없는 형식'), `차단 확장자 거절: ${label}`);
}
{
  const bp = `team/${TEAM}/${uuidv()}-ok.pdf`;
  await putObj(bp, 100);
  r = await as(TM, `select register_team_file($1, $2, 'ok.pdf.exe ')`, [TEAM, bp]);
  ok(r.err?.includes('올릴 수 없는 형식'), '이름 끝에 공백·점을 붙여도 확장자 차단');
  r = await as(TM, `select register_team_file($1, $2, 'notes.exe.txt') id`, [TEAM, bp]);
  ok(!r.err, '마지막 확장자만 본다(txt 는 허용)');
}
{
  await as(T, `select update_settings(p_max_upload_mb => 1)`);
  const big = `team/${TEAM}/${uuidv()}-큰파일.pdf`;
  await putObj(big, 2 * 1048576);
  r = await as(TM, `select register_team_file($1, $2, '큰파일.pdf')`, [TEAM, big]);
  ok(r.err?.includes('용량 제한(1MB)'), '업로드 용량 제한 초과 거절');
  await as(T, `select update_settings(p_max_upload_mb => 20)`);
  r = await as(TM, `select register_team_file($1, $2, '큰파일.pdf') id`, [TEAM, big]);
  ok(!r.err, '한도를 늘리면 같은 파일이 등록됨');
  const zero = `team/${TEAM}/${uuidv()}-빈.pdf`;
  await putObj(zero, 0);
  r = await as(TM, `select register_team_file($1, $2, '빈.pdf')`, [TEAM, zero]);
  ok(r.err?.includes('빈 파일'), '빈 파일 거절');
  r = await as(TM, `select register_team_file($1, $2, 'x.pdf')`, [TEAM, `team/${otherTeam}/${uuidv()}-x.pdf`]);
  ok(r.err?.includes('올바르지 않은 파일 경로'), '다른 팀 경로로는 등록 불가');
}
ok(await cnt(`select 1 from notifications where user_id = '${TL}' and text like '%파일 「설계서.pdf」 v1%'`) === 1, '새 파일 버전 알림(팀원에게)');

// 메모·토론·진행 상황
r = await as(TM, `select add_team_note($1, 'progress', '회로 설계 70% 완료') id`, [TEAM]);
const NOTE = r.rows?.[0]?.id; ok(NOTE, '진행 상황 쓰기');
r = await as(TX, `select add_team_note($1, 'note', 'x')`, [TEAM]);
ok(r.err?.includes('팀원만'), '팀원이 아니면 메모 불가');
r = await as(TM, `select add_team_note($1, 'secret', 'x')`, [TEAM]);
ok(!!r.err, '잘못된 글 종류 거절');
r = await as(TX, `select count(*)::int n from team_notes where team_id = $1`, [TEAM]);
ok(r.rows[0].n === 0, '팀원이 아닌 부원은 메모를 못 읽음');
r = await as(TM, `select count(*)::int n from team_notes where team_id = $1`, [TEAM]);
ok(r.rows[0].n === 1, '팀원은 메모를 읽음');
r = await as(SV2, `select count(*)::int n from team_notes`);
ok(r.rows[0].n === 0, '서버 관리자는 메모를 못 읽음');
r = await as(TX, `select count(*)::int n from team_files where team_id = $1`, [TEAM]);
ok(r.rows[0].n === 0, '팀원이 아닌 부원은 파일 목록(DB 행)도 못 봄');
r = await as(TX, `select count(*)::int n from team_file_versions`);
ok(r.rows[0].n === 0, '팀원이 아닌 부원은 파일 버전(경로)도 못 봄');
r = await as(ST, `select (select count(*)::int from team_files) f, (select count(*)::int from team_notes) n`);
ok(r.rows[0].f >= 2 && r.rows[0].n === 1, '운영진은 작업 공간(파일·메모)을 봄');
r = await as(TM, `select pin_team_note($1, true)`, [NOTE]);
ok(r.err?.includes('팀장만'), '메모 고정은 팀장만');
r = await as(TL, `select pin_team_note($1, true)`, [NOTE]);
ok(!r.err, '팀장이 메모 고정');
r = await as(TX, `select delete_team_note($1)`, [NOTE]);
ok(!!r.err, '남의 팀 메모는 지울 수 없음');

// 27. 최종본·제작자·제출
r = await as(TM, `select set_team_final($1, $2, true)`, [TEAM, FV2]);
ok(r.err?.includes('팀장만'), '최종본 지정은 팀장만');
r = await as(TL, `select set_team_final($1, $2, true)`, [TEAM, uuidv()]);
ok(r.err?.includes('이 팀의 파일 버전이 아닙니다'), '없는 버전은 최종본으로 못 정함');
r = await as(TL, `select set_team_status($1, 'pending_submit')`, [TEAM]);
ok(r.err?.includes('바꿀 수 없는'), '기획 중에서 곧바로 제출 불가');
r = await as(TM, `select set_team_status($1, 'active')`, [TEAM]);
ok(r.err?.includes('팀장만'), '팀원은 진행 시작 불가');
r = await as(TL, `select set_team_status($1, 'active')`, [TEAM]);
ok(!r.err, '팀장이 진행 시작');
r = await as(TL, `select set_team_status($1, 'pending_submit')`, [TEAM]);
ok(r.err?.includes('최종본'), '제출에는 최종본이 필요');
await as(TL, `select set_team_final($1, $2, true)`, [TEAM, FV1]);
await as(TL, `select set_team_final($1, $2, true)`, [TEAM, FV2]);
ok(await cnt(`select 1 from team_final_files where team_id = '${TEAM}'`) === 1 && await cnt(`select 1 from team_final_files where file_version_id = '${FV2}'`) === 1, '같은 파일의 다른 버전을 최종본으로 정하면 바꿔 끼움');
r = await as(TL, `select set_team_status($1, 'pending_submit')`, [TEAM]);
ok(r.err?.includes('제작자 명단'), '제출에는 제작자 명단이 필요');
const credits = (arr) => J(arr.map(([m, n, c]) => ({ member_id: m, display_name: n, contribution: c })));
r = await as(TM, `select set_team_credits($1, $2::jsonb)`, [TEAM, credits([[TM, '팀원', '디자인']])]);
ok(r.err?.includes('팀장만'), '제작자 명단은 팀장만 작성');
r = await as(TL, `select set_team_credits($1, $2::jsonb)`, [TEAM, credits([[TX, '외부', '']])]);
ok(r.err?.includes('팀원이 아닌'), '팀원이 아닌 회원은 제작자로 올릴 수 없음');
r = await as(TL, `select set_team_credits($1, $2::jsonb)`, [TEAM, credits([[TL, '', '']])]);
ok(r.err?.includes('이름 표기'), '이름 표기 필수');
r = await as(TL, `select set_team_credits($1, $2::jsonb)`, [TEAM, credits([[TL, '팀장', '총괄'], [TM, '팀원 님', '디자인']])]);
ok(!r.err, '팀장이 제작자 명단 작성');
ok(await cnt(`select 1 from team_credits where team_id = '${TEAM}' and status = 'pending'`) === 2, '처음에는 모두 확인 대기');
ok(await cnt(`select 1 from notifications where user_id = '${TM}' and text like '%제작자 표시 확인을 요청%'`) === 1, '제작자 확인 요청 알림');
r = await as(TL, `select set_team_status($1, 'pending_submit')`, [TEAM]);
ok(r.err?.includes('모든 팀원이 확인'), '전원 확인 전에는 제출 불가');
r = await as(TX, `select respond_team_credit($1, true)`, [TEAM]);
ok(r.err?.includes('내 이름으로'), '명단에 없는 사람은 확인할 수 없음');
r = await as(TL, `select respond_team_credit($1, true)`, [TEAM]);
ok(!r.err, '본인 항목 확인');
ok((await db.query(`select status from team_credits where team_id = $1 and member_id = $2`, [TEAM, TM])).rows[0].status === 'pending', '팀장이 확인해도 남의 항목은 그대로(본인만 확인)');
r = await as(TL, `select respond_team_credit($1, true)`, [TEAM]);
ok(r.err?.includes('확인 대기 중인 항목이 아닙'), '이미 확인한 항목은 다시 처리 불가');
r = await as(TM, `select respond_team_credit($1, false)`, [TEAM]);
ok(!r.err && (await db.query(`select status from team_credits where team_id = $1 and member_id = $2`, [TEAM, TM])).rows[0].status === 'declined', '본인이 거절');
r = await as(TL, `select set_team_status($1, 'pending_submit')`, [TEAM]);
ok(r.err?.includes('모든 팀원이 확인'), '거절이 있으면 제출 불가');
await as(TL, `select set_team_credits($1, $2::jsonb)`, [TEAM, credits([[TL, '팀장', '총괄'], [TM, '팀원', '디자인·제작']])]);
ok((await db.query(`select status from team_credits where team_id = $1 and member_id = $2`, [TEAM, TL])).rows[0].status === 'confirmed', '바뀌지 않은 항목은 확인 상태 유지');
ok((await db.query(`select status from team_credits where team_id = $1 and member_id = $2`, [TEAM, TM])).rows[0].status === 'pending', '고친 항목은 다시 확인 대기');
await as(TM, `select respond_team_credit($1, true)`, [TEAM]);
ok(await cnt(`select 1 from notifications where user_id = '${TL}' and text like '%모두 확인했습니다%'`) === 1, '전원 확인하면 팀장에게 알림');
r = await as(TM, `select set_team_status($1, 'pending_submit')`, [TEAM]);
ok(r.err?.includes('팀장만'), '제출은 팀장만');
r = await as(TL, `select set_team_status($1, 'pending_submit')`, [TEAM]);
ok(!r.err, '최종본·전원 확인 후 제출');
ok(await cnt(`select 1 from notifications where user_id = '${ST}' and text like '%최종 제출%'`) === 1, '제출하면 운영진에게 알림');
r = await as(TL, `select set_team_credits($1, $2::jsonb)`, [TEAM, credits([[TL, '팀장', 'x']])]);
ok(r.err?.includes('제출 대기'), '제출 대기 중에는 제작자 명단을 못 고침');
r = await as(TL, `select set_team_final($1, $2, false)`, [TEAM, FV2]);
ok(r.err?.includes('제출 대기 이후'), '제출 대기 중에는 최종본을 못 바꿈');
r = await as(TL, `select set_team_status($1, 'done')`, [TEAM]);
ok(r.err?.includes('운영진만'), '완료 처리는 운영진만');
r = await as(TL, `select publish_team($1)`, [TEAM]);
ok(r.err?.includes('운영진'), '팀장은 게시할 수 없음');
r = await as(ST, `select publish_team($1)`, [TEAM]);
ok(r.err?.includes('완료 처리된'), '완료 전에는 게시 불가');
r = await as(ST, `select set_team_status($1, 'done')`, [TEAM]);
ok(!r.err, '운영진이 완료 처리');
ok(await cnt(`select 1 from audit_logs where action = 'team.status'`) >= 1, '운영진의 상태 변경이 감사 기록에 남음');

// 두 번째 팀: 최종본 없이 제출 시도, 팀장 넘기기
r = await as(TL, `select create_team('임시팀') id`);
const TEAM2 = r.rows[0].id;
await as(TL, `select set_team_credits($1, $2::jsonb)`, [TEAM2, credits([[TL, '팀장', '']])]);
await as(TL, `select respond_team_credit($1, true)`, [TEAM2]);
await as(TL, `select set_team_status($1, 'active')`, [TEAM2]);
r = await as(TL, `select set_team_status($1, 'pending_submit')`, [TEAM2]);
ok(r.err?.includes('최종본'), '제작자는 확인됐어도 최종본이 없으면 제출 불가');


// 28. 게시 → 동아리 게시물 자동 생성, 공개 범위
const draftOnly = `team/${TEAM}/${uuidv()}-초안.pdf`;
await putObj(draftOnly, 100);
r = await as(TM, `select register_team_file($1, $2, '초안.pdf') id`, [TEAM, draftOnly]);
const FVD = r.rows?.[0]?.id; ok(FVD, '완료 상태에서도 팀원은 파일을 더 올릴 수 있음(게시 전까지)');
const finalPath = f2;
ok(await objCount(TX, finalPath) === 0 && await objCount(TX, draftOnly) === 0, '게시 전에는 최종본도 일반 부원이 못 봄');
await as(TL, `select link_team_session($1, $2)`, [TEAM, SCUR]);
ok(await cnt(`select 1 from team_project_sessions where team_id = '${TEAM}' and session_id = '${SCUR}'`) === 1, '팀을 현재 연도 차시에 연결(여러 개 가능)');
r = await as(TL, `select link_team_session($1, $2)`, [TEAM, S25]);
ok(r.err?.includes('관리자만'), '지난 연도 차시 연결은 관리자만');
r = await as(TX, `select link_team_session($1, $2)`, [TEAM, SCUR]);
ok(r.err?.includes('팀장 또는 운영진'), '팀장·운영진이 아니면 차시 연결 불가');
r = await as(T, `select link_team_session($1, $2)`, [TEAM, S25]);
ok(!r.err && await cnt(`select 1 from audit_logs where action = 'team.session_link_past'`) === 1, '관리자의 지난 연도 차시 연결은 감사 기록');
r = await as(ST, `select publish_team($1) id`, [TEAM]);
const POSTT = r.rows?.[0]?.id; ok(POSTT, '운영진이 게시');
r = await as(TX, `select board, author, team_id, title from posts where id = $1`, [POSTT]);
ok(r.rows[0]?.board === 'club' && r.rows[0].author === TL && r.rows[0].team_id === TEAM && r.rows[0].title === '로봇팀', '게시하면 팀과 연결된 동아리 게시물이 만들어짐(작성자=팀장)');
ok(await cnt(`select 1 from post_sessions where post_id = '${POSTT}'`) === 2, '팀의 차시 연결이 게시물로 복사됨');
ok((await db.query(`select status, published_at is not null p from team_projects where id = $1`, [TEAM])).rows[0].p === true, '게시 완료 상태');
r = await as(TX, `select count(*)::int n from team_credits where team_id = $1 and status = 'confirmed'`, [TEAM]);
ok(r.rows[0].n === 2, '게시 후에는 전체 부원이 확정된 제작자 명단을 봄');
ok(await objCount(TX, finalPath) === 1, '게시된 최종본은 전체 부원이 열람 가능(Storage)');
ok(await objCount(TX, f1) === 0 && await objCount(TX, draftOnly) === 0, '최종본이 아닌 파일은 여전히 팀원만(Storage)');
ok(await objCount(SV2, finalPath) === 1, '게시된 최종본은 서버 관리자(부원)도 열람');
ok(await objCount(null, finalPath) === 0, '비로그인은 게시된 최종본도 못 봄');
r = await as(TX, `select count(*)::int n from team_file_versions`);
ok(r.rows[0].n === 1, '일반 부원은 게시된 최종 버전 행만 봄');
r = await as(TX, `select count(*)::int n from team_files`);
ok(r.rows[0].n === 1, '일반 부원은 최종본이 있는 파일 행만 봄');
r = await as(TX, `select count(*)::int n from team_notes`);
ok(r.rows[0].n === 0, '게시 후에도 메모는 팀원·운영진만');
r = await as(TX, `select count(*)::int n from team_final_files where team_id = $1`, [TEAM]);
ok(r.rows[0].n === 1, '최종본 지정 목록은 게시 후 공개');
ok(await cnt(`select 1 from notifications where user_id = '${TM}' and text like '%게시판에 게시되었습니다%'`) >= 1, '게시 알림');
r = await as(TM, `select register_team_file($1, $2, '쓰기.pdf')`, [TEAM, draftOnly]);
ok(r.err?.includes('게시 완료'), '게시 후에는 파일을 더 올릴 수 없음');
r = await as(ST, `select publish_team($1)`, [TEAM]);
ok(r.err?.includes('완료 처리된'), '두 번 게시할 수 없음');
// 게시 후 제작자 수정: 관리자만, 이력+감사 기록
r = await as(TL, `select set_team_credits($1, $2::jsonb)`, [TEAM, credits([[TL, '팀장', '총괄'], [TM, '팀원', '제작']])]);
ok(r.err?.includes('관리자만'), '게시 후 팀장은 제작자 표시를 고칠 수 없음');
r = await as(ST, `select set_team_credits($1, $2::jsonb)`, [TEAM, credits([[TL, '팀장', '총괄'], [TM, '팀원', '제작']])]);
ok(r.err?.includes('관리자만'), '게시 후 운영진(비관리자)도 제작자 표시를 고칠 수 없음');
const histBefore = await cnt(`select 1 from team_credit_history where team_id = '${TEAM}'`);
r = await as(T, `select set_team_credits($1, $2::jsonb)`, [TEAM, credits([[TL, '팀장', '총괄·기획'], [TM, '팀원', '디자인·제작']])]);
ok(!r.err, '관리자가 게시 후 제작자 표시 수정');
ok(await cnt(`select 1 from team_credit_history where team_id = '${TEAM}'`) === histBefore + 1, '변경 이력이 team_credit_history 에 남음');
ok(await cnt(`select 1 from audit_logs where action = 'team.credits_edited'`) === 1, '게시 후 수정이 감사 기록에 남음');
ok((await db.query(`select count(*)::int n from team_credits where team_id = $1 and status = 'confirmed'`, [TEAM])).rows[0].n === 2, '관리자 수정 항목은 확정 상태 유지');
r = await db.query(`delete from team_credit_history`).then(() => 'OK', (e) => e.message);
ok(r.includes('지울 수 없습니다'), '제작자 변경 이력은 지울 수 없음');
r = await as(T, `update team_credit_history set change = '{}'`);
ok(!!r.err, '제작자 변경 이력은 API 로 고칠 수 없음');
r = await as(TL, `select count(*)::int n from team_credit_history where team_id = $1`, [TEAM]);
ok(r.rows[0].n >= 4, '팀원은 변경 이력을 볼 수 있음');
r = await as(TX, `select count(*)::int n from team_credit_history`);
ok(r.rows[0].n === 0, '일반 부원은 변경 이력을 못 봄');

// 29. 팀장 넘기기·내보내기·보관
r = await as(TM, `select transfer_team_leader($1, $2)`, [TEAM2, TM]);
ok(!!r.err, '팀장이 아니면 팀장을 넘길 수 없음');
await as(TL, `select invite_team_member($1, $2)`, [TEAM2, TM]);
await as(TM, `select respond_team_invite($1, true)`, [TEAM2]);
r = await as(TL, `select transfer_team_leader($1, $2)`, [TEAM2, TX]);
ok(r.err?.includes('활동 중인 팀원'), '팀원이 아닌 사람에게는 넘길 수 없음');
r = await as(TL, `select transfer_team_leader($1, $2)`, [TEAM2, TM]);
ok(!r.err && (await db.query(`select leader from team_projects where id = $1`, [TEAM2])).rows[0].leader === TM, '팀장 넘기기');
ok(await cnt(`select 1 from notifications where user_id = '${TM}' and text like '%팀장이 되었습니다%'`) === 1, '팀장 변경 알림');
r = await as(TL, `select remove_team_member($1, $2)`, [TEAM2, TM]);
ok(r.err?.includes('팀장만'), '넘긴 뒤에는 이전 팀장이 팀원을 내보낼 수 없음');
r = await as(TM, `select remove_team_member($1, $2)`, [TEAM2, TM]);
ok(r.err?.includes('팀장은 내보낼 수 없'), '팀장 자신은 내보낼 수 없음');
r = await as(ST, `select transfer_team_leader($1, $2)`, [TEAM2, TL]);
ok(!r.err && await cnt(`select 1 from audit_logs where action = 'team.leader_changed'`) === 1, '운영진이 팀장을 바꾸면 감사 기록');
r = await as(TL, `select remove_team_member($1, $2)`, [TEAM2, TM]);
ok(!r.err, '팀장이 팀원 내보내기');
ok(await cnt(`select 1 from team_credits where team_id = '${TEAM2}' and member_id = '${TM}'`) === 0, '내보낸 팀원의 제작자 항목도 정리됨');
r = await as(TM, `select count(*)::int n from team_notes where team_id = $1`, [TEAM2]);
ok(r.rows[0].n === 0, '내보낸 팀원은 작업 공간을 못 봄');
r = await as(TX, `select set_team_status($1, 'archived')`, [TEAM2]);
ok(r.err?.includes('팀장 또는 운영진'), '팀원 아닌 사람은 보관 불가');
r = await as(TL, `select set_team_status($1, 'archived')`, [TEAM2]);
ok(!r.err, '팀장이 보관');
r = await as(TL, `select set_team_status($1, 'active')`, [TEAM2]);
ok(r.err?.includes('바꿀 수 없'), '보관된 팀의 상태는 되돌릴 수 없음');
r = await as(TL, `select add_team_note($1, 'note', 'x')`, [TEAM2]);
ok(r.err?.includes('보관'), '보관된 팀에는 쓸 수 없음');

// 30. 지난 연도 팀은 관리자만
const OLDTEAM = uuidv();
await db.query(`insert into team_projects (id, name, leader, year, status) values ($1, '작년팀', $2, $3, 'active')`, [OLDTEAM, TL, curYear - 1]);
await db.query(`insert into team_members (team_id, member_id, status, joined_at) values ($1, $2, 'active', now()), ($1, $3, 'active', now())`, [OLDTEAM, TL, TM]);
r = await as(TL, `select add_team_note($1, 'note', 'x')`, [OLDTEAM]);
ok(r.err?.includes('지난 연도'), '지난 연도 팀: 팀장도 메모 불가');
r = await as(TL, `select set_team_status($1, 'archived')`, [OLDTEAM]);
ok(r.err?.includes('지난 연도'), '지난 연도 팀: 팀장도 상태 변경 불가');
r = await as(ST, `select update_team($1, '새이름')`, [OLDTEAM]);
ok(r.err?.includes('지난 연도'), '지난 연도 팀: 운영진(비관리자)도 수정 불가');
r = await as(TM, `select leave_team($1)`, [OLDTEAM]);
ok(r.err?.includes('지난 연도'), '지난 연도 팀: 탈퇴도 불가');
{
  const op = `team/${OLDTEAM}/${uuidv()}-a.pdf`;
  r = await as(TL, `insert into storage.objects (bucket_id, name, metadata) values ('pop-files', $1, '{"size":10}')`, [op]);
  ok(!!r.err, '지난 연도 팀 폴더에는 팀원도 올릴 수 없음(Storage 정책)');
}
r = await as(T, `select update_team($1, '작년팀(수정)')`, [OLDTEAM]);
ok(!r.err, '관리자는 지난 연도 팀을 고칠 수 있음');
ok(await cnt(`select 1 from audit_logs where action = 'team.past_edit'`) >= 1, '관리자의 지난 연도 팀 수정은 감사 기록');
r = await as(TX, `select count(*)::int n from team_projects where id = $1`, [OLDTEAM]);
ok(r.rows[0].n === 1, '지난 연도 팀도 부원은 열람 가능');

// 31. 게시판·공지
r = await as(TX, `select create_post('free', '내가 만든 게임', '# 소개\n재미있어요', array['게임', '  ', '#게임'], 'members') id`);
const PF = r.rows?.[0]?.id; ok(PF, '자유 게시물은 일반 부원도 작성');
r = await as(TX, `select tags, year, board from posts where id = $1`, [PF]);
ok(J(r.rows[0].tags) === '["게임"]' && r.rows[0].year === curYear, '태그 정리·중복 제거, 연도 기록');
r = await as(TX, `select create_post('club', '공식', 'x')`);
ok(r.err?.includes('운영진만'), '일반 부원은 동아리 게시물을 쓸 수 없음');
r = await as(TX, `select create_post('notice', '공지', 'x')`);
ok(r.err?.includes('운영진만'), '일반 부원은 공지를 쓸 수 없음');
r = await as(TX, `select create_post('free', 'x', 'x', '{}', 'members', null, null, '{}', true)`);
ok(r.err?.includes('고정은 공지'), '자유 게시물은 고정할 수 없음');
r = await as(TX, `select create_post('free', 'x', 'x', '{}', 'secret')`);
ok(r.err?.includes('공개 범위'), '공개 범위 검사');
r = await as(TX, `select create_post('free', '   ', 'x')`);
ok(r.err?.includes('제목'), '제목 필수');
r = await as(TX, `select create_post('free', 'x', 'x', '{}', 'members', $1)`, [TEAM]);
ok(r.err?.includes('동아리 게시물에만'), '자유 게시물에는 팀을 연결할 수 없음');
r = await as(SV2, `select create_post('club', 'x', 'x')`);
ok(r.err?.includes('운영진만'), '서버 관리자는 동아리 게시물·공지를 쓸 수 없음');
r = await as(ST, `select create_post('notice', '3월 첫 모임 안내', '장소는 ...', array['안내'], 'members', null, null, array['${SCUR}']::uuid[], true) id`);
const PN = r.rows?.[0]?.id; ok(PN, '운영진이 공지 작성(고정)');
ok(await cnt(`select 1 from notifications where user_id = '${TX}' and text = '새 공지: 3월 첫 모임 안내'`) === 1 && await cnt(`select 1 from notifications where user_id = '${TM}' and text like '새 공지%'`) === 1, '공지를 올리면 활동 중인 부원 모두에게 알림');
ok(await cnt(`select 1 from notifications where user_id = '${ST}' and text like '새 공지%'`) === 0, '작성자 본인에게는 알림 없음');
r = await as(TX, `select set_post_pinned($1, false)`, [PN]);
ok(r.err?.includes('운영진'), '공지 고정은 운영진만');
r = await as(ST, `select set_post_pinned($1, false)`, [PF]);
ok(r.err?.includes('공지만'), '공지가 아닌 글은 고정 불가');
r = await as(ST, `select set_post_pinned($1, false)`, [PN]);
ok(!r.err, '운영진이 고정 해제');
await as(ST, `select set_post_pinned($1, true)`, [PN]);
r = await as(ST, `select create_post('club', '운영진 전용 회의록', '내부', '{}', 'staff') id`);
const PS = r.rows[0].id;
r = await as(TX, `select count(*)::int n from posts where id = $1`, [PS]);
ok(r.rows[0].n === 0, '운영진 전용 게시물은 일반 부원에게 안 보임');
r = await as(ST, `select count(*)::int n from posts where id = $1`, [PS]);
ok(r.rows[0].n === 1, '운영진은 운영진 전용 게시물을 봄');
r = await as(SV2, `select count(*)::int n from posts where id = $1`, [PS]);
ok(r.rows[0].n === 0, '서버 관리자는 운영진 전용 게시물을 못 봄');
r = await as(TX, `select add_post_comment($1, '엿보기')`, [PS]);
ok(!!r.err, '안 보이는 게시물에는 댓글 불가');
r = await as(TX, `select toggle_post_reaction($1)`, [PS]);
ok(!!r.err, '안 보이는 게시물에는 반응 불가');
r = await as(TX, `select update_post($1, '남의 글', 'x')`, [PN]);
ok(r.err?.includes('작성자만'), '남의 글은 고칠 수 없음');
r = await as(TX, `select update_post($1, '내가 만든 게임 v2', '수정', array['게임','퍼즐'], 'members', null, '{}'::uuid[])`, [PF]);
ok(!r.err, '본인 글 수정');
r = await as(TX, `select title, updated_at > created_at u from posts where id = $1`, [PF]);
ok(r.rows[0].title === '내가 만든 게임 v2' && r.rows[0].u, '수정 반영');
// 댓글·반응
r = await as(TM, `select add_post_comment($1, '재밌네요!') id`, [PF]);
const PC = r.rows?.[0]?.id; ok(PC, '부원이 댓글');
ok(await cnt(`select 1 from notifications where user_id = '${TX}' and text like '%댓글을 남겼습니다%'`) === 1, '작성자에게 댓글 알림');
r = await as(SV2, `select add_post_comment($1, '서버지기 댓글')`, [PF]);
ok(!r.err, '서버 관리자도 일반 부원처럼 댓글은 가능');
r = await as(TM, `select add_post_comment($1, '   ')`, [PF]);
ok(r.err?.includes('댓글 내용'), '빈 댓글 거절');
r = await as(TL, `select delete_post_comment($1)`, [PC]);
ok(r.err?.includes('본인 댓글'), '남의 댓글은 지울 수 없음');
r = await as(TM, `select toggle_post_reaction($1) liked`, [PF]);
ok(r.rows?.[0]?.liked === true, '좋아요');
r = await as(TL, `select toggle_post_reaction($1) liked`, [PF]);
r = await as(TM, `select toggle_post_reaction($1) liked`, [PF]);
ok(r.rows?.[0]?.liked === false && await cnt(`select 1 from post_reactions where post_id = '${PF}'`) === 1, '다시 누르면 취소(토글), 사람당 한 번');
r = await as(TM, `insert into post_reactions (post_id, member_id) values ('${PF}', '${TM}')`);
ok(!!r.err, '반응 표 직접 insert 차단');
r = await as(TM, `delete from post_comments where id = $1`, [PC]);
ok(!!r.err, '댓글 직접 삭제 차단');
r = await as(TM, `select delete_post_comment($1)`, [PC]);
ok(!r.err, '본인 댓글 삭제(소프트)');
r = await as(TL, `select count(*)::int n from post_comments where id = $1`, [PC]);
ok(r.rows[0].n === 0, '삭제된 댓글은 부원에게 안 보임');
r = await as(ST, `select count(*)::int n from post_comments where id = $1`, [PC]);
ok(r.rows[0].n === 1, '운영진은 삭제된 댓글 행도 봄(기록)');
r = await as(TL, `select add_post_comment($1, '운영진이 지울 댓글') id`, [PF]);
r = await as(ST, `select delete_post_comment($1)`, [r.rows[0].id]);
ok(!r.err && await cnt(`select 1 from audit_logs where action = 'post.comment_deleted'`) === 1, '운영진이 남의 댓글 삭제(감사 기록)');
// 숨김·삭제
r = await as(TM, `select set_post_hidden($1, true)`, [PF]);
ok(r.err?.includes('운영진'), '숨김은 운영진만');
r = await as(ST, `select set_post_hidden($1, true)`, [PF]);
ok(!r.err, '운영진이 게시물 숨김');
r = await as(TM, `select count(*)::int n from posts where id = $1`, [PF]);
ok(r.rows[0].n === 0, '숨긴 게시물은 다른 부원에게 안 보임');
r = await as(TX, `select count(*)::int n from posts where id = $1`, [PF]);
ok(r.rows[0].n === 1, '작성자는 숨겨진 자기 글을 봄');
r = await as(TM, `select add_post_comment($1, '숨긴 글 댓글')`, [PF]);
ok(!!r.err, '숨긴 게시물에는 댓글 불가');
await as(ST, `select set_post_hidden($1, false)`, [PF]);
ok(await cnt(`select 1 from audit_logs where action in ('post.hidden', 'post.unhidden')`) === 2, '숨김·해제가 감사 기록에 남음');
r = await as(TM, `select delete_post($1)`, [PF]);
ok(r.err?.includes('작성자 또는 운영진'), '남의 글은 지울 수 없음');
r = await as(TX, `select create_post('free', '곧 지울 글', 'x') id`);
const PD = r.rows[0].id;
r = await as(TX, `select delete_post($1)`, [PD]);
ok(!r.err, '본인 글 삭제(소프트)');
ok(await cnt(`select 1 from posts where id = '${PD}' and deleted_at is not null`) === 1, '행은 남고 deleted_at 만 채워짐');
r = await as(TM, `select count(*)::int n from posts where id = $1`, [PD]);
ok(r.rows[0].n === 0, '삭제된 게시물은 부원에게 안 보임');
r = await as(TX, `select count(*)::int n from posts where id = $1`, [PD]);
ok(r.rows[0].n === 0, '삭제된 게시물은 작성자에게도 안 보임');
r = await as(ST, `select count(*)::int n from posts where id = $1`, [PD]);
ok(r.rows[0].n === 1, '운영진은 삭제된 게시물도 봄');
r = await as(TX, `select delete_post($1)`, [PD]);
ok(r.err?.includes('찾을 수 없'), '이미 삭제된 글');
r = await as(TX, `select create_post('free', '운영진이 지울 글', 'x') id`);
const PD2 = r.rows[0].id;
r = await as(ST, `select delete_post($1)`, [PD2]);
ok(!r.err && await cnt(`select 1 from audit_logs where action = 'post.deleted'`) === 1, '운영진이 남의 글 삭제는 감사 기록');
r = await as(TM, `delete from posts where id = '${PF}'`);
ok(!!r.err, '게시물 직접 삭제 차단');
r = await as(TM, `update posts set title = 'x' where id = '${PF}'`);
ok(!!r.err, '게시물 직접 수정 차단');
// 게시물 첨부(Storage)
const pf1 = `post/${PF}/${uuidv()}-스크린샷.png`;
r = await as(TM, `insert into storage.objects (bucket_id, name, metadata) values ('pop-files', $1, '{"size":100}')`, [pf1]);
ok(!!r.err, '작성자가 아니면 게시물 폴더에 올릴 수 없음');
r = await as(TX, `insert into storage.objects (bucket_id, name, metadata) values ('pop-files', $1, '{"size":100,"mimetype":"image/png"}')`, [pf1]);
ok(!r.err, '작성자는 게시물 폴더에 올림');
ok(await objCount(TM, pf1) === 0, '등록 전 첨부는 다른 부원이 못 봄');
ok(await objCount(TX, pf1) === 1, '등록 전 첨부도 작성자는 봄');
r = await as(TM, `select register_post_file($1, $2, '스크린샷.png') id`, [PF, pf1]);
ok(r.err?.includes('작성자만'), '작성자가 아니면 첨부 등록 불가');
r = await as(TX, `select register_post_file($1, $2, '스크린샷.png') id`, [PF, pf1]);
ok(!r.err, '첨부 등록');
ok(await objCount(TM, pf1) === 1, '보이는 게시물의 등록된 첨부는 부원이 열람');
r = await as(TM, `select count(*)::int n from post_files where post_id = $1`, [PF]);
ok(r.rows[0].n === 1, '부원은 첨부 목록을 봄');
{
  const ev = `post/${PF}/${uuidv()}-악성.exe`;
  await putObj(ev, 10);
  r = await as(TX, `select register_post_file($1, $2, '악성.exe')`, [PF, ev]);
  ok(r.err?.includes('올릴 수 없는 형식'), '게시물 첨부도 실행 파일 차단');
  const cv = `post/${PF}/${uuidv()}-cover.png`;
  await putObj(cv, 50, 'image/png');
  r = await as(TX, `select register_post_file($1, $2, 'cover.png', true)`, [PF, cv]);
  ok(!r.err && (await db.query(`select cover_path from posts where id = $1`, [PF])).rows[0].cover_path === cv, '대표 이미지 등록');
}
await as(ST, `select set_post_hidden($1, true)`, [PF]);
ok(await objCount(TM, pf1) === 0, '숨긴 게시물의 첨부는 다른 부원이 못 봄');
ok(await objCount(TX, pf1) === 1, '작성자는 자기 게시물 첨부를 봄');
ok(await objCount(ST, pf1) === 1, '운영진은 숨긴 게시물 첨부도 봄');
await as(ST, `select set_post_hidden($1, false)`, [PF]);
// 신고 (코드 프로젝트 신고와 같은 표)
r = await as(TM, `select report_post($1, '부적절한 내용')`, [PF]);
ok(!r.err, '게시물 신고');
r = await as(TM, `select report_post($1, '또')`, [PF]);
ok(r.err?.includes('이미 신고'), '중복 신고 차단');
r = await as(TM, `select count(*)::int n from reports`);
ok(r.rows[0].n === 0, '신고 목록은 운영진만');
r = await db.query(`insert into reports (reporter_id, reason) values ($1, 'x')`, [TM]).then(() => 'OK', (e) => e.message);
ok(r.includes('reports_one_target'), '신고는 대상이 정확히 하나여야 함(둘 다 비면 거절)');
r = await db.query(`insert into reports (project_id, post_id, reporter_id, reason) values ($1, $2, $3, 'x')`, [P, PF, TM]).then(() => 'OK', (e) => e.message);
ok(r.includes('reports_one_target'), '신고 대상이 둘이면 거절');
r = await as(ST, `select id from reports where post_id = $1`, [PF]);
const RPP = r.rows[0].id;
r = await as(ST, `select resolve_report($1, 'hide')`, [RPP]);
ok(!r.err && (await db.query(`select hidden from posts where id = $1`, [PF])).rows[0].hidden === true, '게시물 신고를 숨김으로 처리하면 게시물이 숨겨짐');
await as(ST, `select set_post_hidden($1, false)`, [PF]);
ok(await cnt(`select 1 from reports where project_id is not null`) >= 1, '기존 코드 프로젝트 신고는 그대로');

// 32. 차시·프로필에서 보이는 연결, 서버 관리자 권한 한계
r = await as(TX, `select count(*)::int n from team_project_sessions where session_id = $1`, [SCUR]);
ok(r.rows[0].n === 1, '차시 페이지에서 팀 프로젝트 연결을 볼 수 있음');
r = await as(TX, `select count(*)::int n from post_sessions where session_id = $1`, [SCUR]);
ok(r.rows[0].n === 2, '차시 페이지에서 게시물 연결을 볼 수 있음(공지 + 게시된 팀)');
r = await as(SV2, `select (select count(*)::int from team_files) f, (select count(*)::int from team_notes) n, (select count(*)::int from team_credit_history) h`);
ok(r.rows[0].n === 0 && r.rows[0].h === 0, '서버 관리자는 팀 메모·변경 이력을 못 봄');
ok(await objCount(SV2, f1) === 0 && await objCount(SV2, draftOnly) === 0, '서버 관리자는 비공개 팀 파일을 못 봄');
r = await as(SV2, `select set_team_status($1, 'archived')`, [TEAM2]);
ok(!!r.err, '서버 관리자는 팀 상태를 바꿀 수 없음');
r = await as(SV2, `select publish_team($1)`, [TEAM]);
ok(!!r.err, '서버 관리자는 게시할 수 없음');
r = await as(SV2, `select server_status() s`);
ok(!r.err && r.rows[0].s.counts.team_projects >= 3 && r.rows[0].s.counts.posts >= 3, '서버 상태 개수에 팀·게시물이 포함(개인정보 없음)');
r = await as(null, `select count(*)::int n from posts`);
ok(r.rows[0].n === 0, '비로그인은 게시물을 못 읽음');
r = await as(null, `select count(*)::int n from team_projects`);
ok(r.rows[0].n === 0, '비로그인은 팀을 못 읽음');
r = await as(null, `select create_post('free', 'x', 'x')`);
ok(!!r.err, '비로그인은 게시물을 쓸 수 없음');
r = await as(H, `select count(*)::int n from team_projects`);
ok(r.rows[0].n === 0, '승인 대기 회원은 팀을 못 읽음');
r = await as(H, `select create_team('x')`);
ok(!!r.err, '승인 대기 회원은 팀을 만들 수 없음');
// 졸업생: 읽기만
{
  const GR = await newMember('grad@school.hs.kr', '졸업');
  await as(T, `select set_user_status($1, 'graduated')`, [GR]);
  r = await as(GR, `select count(*)::int n from posts where id = $1`, [PF]);
  ok(r.rows[0].n === 1, '졸업생도 게시물 열람');
  r = await as(GR, `select create_post('free', 'x', 'x')`);
  ok(r.err?.includes('졸업생'), '졸업생은 게시물을 쓸 수 없음(읽기 전용)');
  r = await as(GR, `select create_team('x')`);
  ok(r.err?.includes('졸업생'), '졸업생은 팀을 만들 수 없음');
}
// 재실행 안전성: 데이터가 있는 DB 에 schema.sql 을 다시 적용해도 그대로
{
  const cntBefore = [await cnt(`select 1 from team_projects`), await cnt(`select 1 from posts`), await cnt(`select 1 from team_file_versions`), await cnt(`select 1 from reports`)];
  let e3 = null;
  try { await db.exec(readFileSync(schemaPath, 'utf8')); } catch (e) { e3 = e.message; }
  ok(!e3, '데이터가 있는 DB 에 schema.sql 재적용 (' + (e3 || '성공') + ')');
  const cntAfter = [await cnt(`select 1 from team_projects`), await cnt(`select 1 from posts`), await cnt(`select 1 from team_file_versions`), await cnt(`select 1 from reports`)];
  ok(J(cntBefore) === J(cntAfter), '재적용해도 팀·게시물·버전·신고가 그대로');
  ok((await db.query(`select max_upload_mb from settings`)).rows[0].max_upload_mb === 20, '재적용해도 설정 유지');
  ok(await cnt(`select 1 from storage.buckets where id = 'pop-files'`) === 1 && await cnt(`select 1 from pg_policies where schemaname = 'storage' and policyname like 'pop_files_%'`) === 3, '재적용해도 버킷 1개·정책 3개(추가·열람·고아 정리)');
}

{
// =====================================================================
// v2.2: 3단계 — 팀 삭제·복구, 명예의 전당, CSV 명단, 저장 공간 관리, 차시 일괄 편집
// =====================================================================
const VC = await newMember('vc3@school.hs.kr', '차장3');
await as(T, `select appoint_role($1, 'vice')`, [VC]);
const AD = await newMember('ad3@school.hs.kr', '관리자3');
await as(P1, `select appoint_role($1, 'admin')`, [AD]);   // 최고 관리자는 앞선 시험에서 P1 로 이양되었다
// 지난 연도(작년) 운영 연도·차시가 있어야 하는 시험을 위해 보장해 둔다
await db.query(`insert into academic_years (year, starts_on, ends_on, status) values (${curYear - 1}, make_date(${curYear - 1}, 3, 1), make_date(${curYear}, 3, 1) - 1, 'archived') on conflict do nothing`);
await db.query(`insert into sessions (year, no, title) select ${curYear - 1}, g, g || '차시' from generate_series(1, 10) g on conflict do nothing`);

// 33. 관리자 전용 팀 삭제·복구
const mkTeam = async (name, { year = curYear, status = 'published', leader = TL, members = [TM], withPost = true } = {}) => {
  const id = uuidv();
  await db.query(`insert into team_projects (id, name, leader, year, status, published_at) values ($1, $2, $3, $4, $5, $6)`,
    [id, name, leader, year, status, status === 'published' ? new Date().toISOString() : null]);
  await db.query(`insert into team_members (team_id, member_id, status, joined_at, role_label) values ($1, $2, 'active', now(), '팀장')`, [id, leader]);
  for (const m of members) await db.query(`insert into team_members (team_id, member_id, status, joined_at) values ($1, $2, 'active', now())`, [id, m]);
  const file = uuidv(), ver = uuidv(), path = `team/${id}/${uuidv()}-final.pdf`;
  await db.query(`insert into team_files (id, team_id, name, created_by) values ($1, $2, 'final.pdf', $3)`, [file, id, leader]);
  await db.query(`insert into team_file_versions (id, file_id, version_no, orig_name, path, size, uploaded_by) values ($1, $2, 1, 'final.pdf', $3, 1000, $4)`, [ver, file, path, leader]);
  await db.query(`insert into team_final_files (team_id, file_version_id) values ($1, $2)`, [id, ver]);
  await db.query(`insert into team_credits (team_id, member_id, display_name, status, confirmed_at) values ($1, $2, '제작자', 'confirmed', now())`, [id, leader]);
  await db.query(`insert into team_notes (team_id, author, kind, body) values ($1, $2, 'note', '비공개 메모')`, [id, leader]);
  await db.query(`insert into team_project_sessions (team_id, session_id) values ($1, $2)`, [id, SCUR]);
  await putObj(path, 1000);
  let post = null;
  if (withPost && status === 'published') {
    post = uuidv();
    await db.query(`insert into posts (id, author, board, title, body, visibility, team_id, year) values ($1, $2, 'club', $3, '', 'members', $4, $5)`, [post, leader, name, id, year]);
    await db.query(`insert into post_sessions (post_id, session_id) values ($1, $2)`, [post, SCUR]);
  }
  return { id, file, ver, path, post };
};
const DT = await mkTeam('삭제대상팀');
const seeCnt = async (uid, table, where) => (await as(uid, `select count(*)::int n from ${table} where ${where}`)).rows?.[0]?.n ?? -1;
ok(await seeCnt(TX, 'team_projects', `id = '${DT.id}'`) === 1 && await seeCnt(TX, 'posts', `id = '${DT.post}'`) === 1 && await objCount(TX, DT.path) === 1, '삭제 전에는 일반 부원도 게시된 팀·게시물·최종본을 봄');
for (const [uid, label] of [[TL, '팀장'], [TM, '팀원'], [ST, '부장(운영진)'], [VC, '차장(운영진)'], [SV2, '서버 관리자'], [TX, '일반 부원']]) {
  r = await as(uid, `select delete_team($1, '시험')`, [DT.id]);
  ok(r.err?.includes('관리자 권한'), `${label}은 팀을 삭제할 수 없음`);
}
r = await as(null, `select delete_team($1, '시험')`, [DT.id]);
ok(!!r.err, '비로그인은 팀을 삭제할 수 없음');
ok(await cnt(`select 1 from team_projects where id = '${DT.id}' and deleted_at is null`) === 1, '거절된 삭제는 아무것도 바꾸지 않음');
r = await as(AD, `select delete_team($1, repeat('가', 501))`, [DT.id]);
ok(r.err?.includes('500자'), '삭제 사유는 500자까지');
r = await as(AD, `select delete_team($1, '중복 제작물')`, [uuidv()]);
ok(r.err?.includes('찾을 수 없'), '없는 팀 삭제는 오류');
const auditBefore = await cnt(`select 1 from audit_logs where action = 'team.deleted'`);
r = await as(AD, `select delete_team($1, '중복 제작물')`, [DT.id]);
ok(!r.err, '관리자(비최고)가 팀을 삭제');
r = await db.query(`select deleted_at is not null d, deleted_by, delete_reason from team_projects where id = $1`, [DT.id]);
ok(r.rows[0].d && r.rows[0].deleted_by === AD && r.rows[0].delete_reason === '중복 제작물', '소프트 삭제: 시각·삭제자·사유 기록');
ok(await cnt(`select 1 from team_file_versions where id = '${DT.ver}'`) === 1 && await cnt(`select 1 from storage.objects where name = '${DT.path}'`) === 1, '파일은 지워지지 않고 그대로 보관');
ok(await cnt(`select 1 from posts where id = '${DT.post}' and deleted_at is not null`) === 1, '게시된 팀이면 연결된 동아리 게시물도 소프트 삭제');
ok(await cnt(`select 1 from audit_logs where action = 'team.deleted'`) === auditBefore + 1, '팀 삭제가 감사 기록에 남음');
ok((await db.query(`select detail from audit_logs where action = 'team.deleted' order by id desc limit 1`)).rows[0].detail.reason === '중복 제작물', '감사 기록에 사유 포함');
ok(await cnt(`select 1 from notifications where user_id = '${TM}' and text like '%삭제대상팀%삭제되었습니다%'`) === 1 && await cnt(`select 1 from notifications where user_id = '${TL}' and text like '%삭제대상팀%삭제되었습니다%'`) === 1, '팀원·팀장에게 알림');
r = await as(AD, `select delete_team($1, '')`, [DT.id]);
ok(r.err?.includes('이미 삭제'), '이미 삭제된 팀은 다시 삭제 불가');
// 관리자 외에는 어디에서도 보이지 않는다 (행·Storage·게시물)
for (const [uid, label] of [[TX, '일반 부원'], [TM, '팀원'], [TL, '팀장'], [ST, '부장'], [VC, '차장'], [SV2, '서버 관리자']]) {
  ok(await seeCnt(uid, 'team_projects', `id = '${DT.id}'`) === 0, `삭제된 팀: ${label}에게 팀이 안 보임`);
  ok(await seeCnt(uid, 'team_members', `team_id = '${DT.id}'`) === 0 && await seeCnt(uid, 'team_files', `team_id = '${DT.id}'`) === 0
    && await seeCnt(uid, 'team_file_versions', `id = '${DT.ver}'`) === 0 && await seeCnt(uid, 'team_notes', `team_id = '${DT.id}'`) === 0
    && await seeCnt(uid, 'team_credits', `team_id = '${DT.id}'`) === 0 && await seeCnt(uid, 'team_final_files', `team_id = '${DT.id}'`) === 0
    && await seeCnt(uid, 'team_project_sessions', `team_id = '${DT.id}'`) === 0, `삭제된 팀: ${label}에게 멤버·파일·메모·제작자·차시 연결이 안 보임`);
  ok(await seeCnt(uid, 'posts', `id = '${DT.post}'`) === 0 && await seeCnt(uid, 'post_sessions', `post_id = '${DT.post}'`) === 0, `삭제된 팀: ${label}에게 연결된 게시물이 안 보임`);
  ok(await objCount(uid, DT.path) === 0, `삭제된 팀: ${label}는 Storage 파일도 못 봄`);
}
ok(await seeCnt(T, 'team_projects', `id = '${DT.id}'`) === 1 && await seeCnt(AD, 'team_members', `team_id = '${DT.id}'`) === 2 && await seeCnt(T, 'posts', `id = '${DT.post}'`) === 1
  && await objCount(AD, DT.path) === 1, '관리자는 삭제된 팀·멤버·게시물·파일을 계속 볼 수 있음');
r = await as(TL, `select add_team_note($1, 'note', 'x')`, [DT.id]);
ok(r.err?.includes('찾을 수 없'), '삭제된 팀에는 팀장도 쓸 수 없음');
r = await as(TM, `select leave_team($1)`, [DT.id]);
ok(!!r.err, '삭제된 팀은 탈퇴 등 어떤 쓰기도 불가');
r = await as(TM, `insert into storage.objects (bucket_id, name, metadata) values ('pop-files', $1, '{"size":10}')`, [`team/${DT.id}/${uuidv()}-new.pdf`]);
ok(!!r.err, '삭제된 팀 폴더에는 업로드 불가');
r = await as(ST, `select add_post_comment($1, 'x')`, [DT.post]);
ok(!!r.err, '삭제된 팀의 게시물에는 운영진도 댓글 불가');
// 복구
for (const [uid, label] of [[TL, '팀장'], [ST, '부장'], [SV2, '서버 관리자']]) {
  r = await as(uid, `select restore_team($1)`, [DT.id]);
  ok(r.err?.includes('관리자 권한'), `${label}은 팀을 복구할 수 없음`);
}
r = await as(AD, `select restore_team($1)`, [uuidv()]);
ok(r.err?.includes('찾을 수 없'), '없는 팀 복구는 오류');
r = await as(AD, `select restore_team($1)`, [DT.id]);
ok(!r.err, '관리자가 팀 복구');
ok(await seeCnt(TX, 'team_projects', `id = '${DT.id}'`) === 1 && await seeCnt(TX, 'posts', `id = '${DT.post}'`) === 1 && await objCount(TX, DT.path) === 1, '복구하면 팀·게시물·최종본이 다시 보임');
ok(await seeCnt(TM, 'team_notes', `team_id = '${DT.id}'`) === 1 && await seeCnt(ST, 'team_members', `team_id = '${DT.id}'`) === 2, '복구하면 팀원·운영진의 작업 공간도 되살아남');
ok(await cnt(`select 1 from audit_logs where action = 'team.restored'`) === 1, '팀 복구가 감사 기록에 남음');
r = await as(AD, `select restore_team($1)`, [DT.id]);
ok(r.err?.includes('삭제된 팀이 아닙니다'), '삭제되지 않은 팀은 복구 대상이 아님');
// 따로 지워 둔 게시물은 팀 복구로 되살아나지 않는다
const DT2 = await mkTeam('이중삭제팀');
await db.query(`update posts set deleted_at = now() - interval '1 day' where id = $1`, [DT2.post]);
await as(AD, `select delete_team($1, '')`, [DT2.id]);
await as(AD, `select restore_team($1)`, [DT2.id]);
ok(await cnt(`select 1 from posts where id = '${DT2.post}' and deleted_at is not null`) === 1 && await seeCnt(TX, 'team_projects', `id = '${DT2.id}'`) === 1, '먼저 따로 삭제된 게시물은 팀을 복구해도 그대로 삭제 상태');
// 게시 전(초안) 팀도 삭제 가능, 게시물 없음
const DT3 = await mkTeam('초안팀', { status: 'active', withPost: false });
r = await as(AD, `select delete_team($1, '')`, [DT3.id]);
ok(!r.err && await seeCnt(TM, 'team_projects', `id = '${DT3.id}'`) === 0 && await cnt(`select 1 from posts where team_id = '${DT3.id}'`) === 0, '게시 전 팀도 삭제되고 부원에게서 사라짐');
// 지난 연도 팀도 관리자는 삭제 가능
const DT4 = await mkTeam('작년삭제팀', { year: curYear - 1 });
r = await as(AD, `select delete_team($1, '정리')`, [DT4.id]);
ok(!r.err, '지난 연도 팀도 관리자는 삭제할 수 있음');
await as(AD, `select restore_team($1)`, [DT4.id]);

// 34. 명예의 전당: 우수 작업물, 직책 기록
const HT = await mkTeam('우수팀');
r = await as(TX, `select feature_item('team', $1, '훌륭함')`, [HT.id]);
ok(r.err?.includes('운영진'), '일반 부원은 우수 작업물을 지정할 수 없음');
r = await as(SV2, `select feature_item('team', $1, '')`, [HT.id]);
ok(!!r.err, '서버 관리자는 우수 작업물을 지정할 수 없음');
r = await as(ST, `select feature_item('team', $1, repeat('가', 201))`, [HT.id]);
ok(r.err?.includes('200자'), '메모는 200자까지');
r = await as(ST, `select feature_item('bogus', $1, '')`, [HT.id]);
ok(r.err?.includes('종류'), '알 수 없는 종류는 거절');
const DRAFT = await mkTeam('미게시팀', { status: 'active', withPost: false });
r = await as(ST, `select feature_item('team', $1, '')`, [DRAFT.id]);
ok(r.err?.includes('게시 완료'), '게시 전 팀은 우수 작업물로 올릴 수 없음');
r = await as(ST, `select feature_item('team', $1, '발표회 최우수')`, [HT.id]);
ok(!r.err, '운영진이 현재 연도 팀을 우수 작업물로 지정');
r = await as(TL, `select create_project('명예 프로젝트', '', 'free', 4, $1::jsonb) id`, [files()]);
const PRJ = r.rows[0].id;
r = await as(VC, `select feature_item('project', $1, '')`, [PRJ]);
ok(!r.err, '운영진이 코드 프로젝트를 지정');
r = await as(ST, `select feature_item('post', $1, '')`, [HT.post]);
ok(!r.err, '운영진이 게시물을 지정');
r = await as(ST, `select feature_item('team', $1, '다시 쓴 메모')`, [HT.id]);
ok(!r.err && (await db.query(`select note from featured_items where item_id = $1`, [HT.id])).rows[0].note === '다시 쓴 메모' && await cnt(`select 1 from featured_items`) === 3, '다시 지정하면 메모만 바뀌고 중복되지 않음');
const noticeId = (await db.query(`select id from posts where board = 'notice' limit 1`)).rows[0]?.id;
if (noticeId) { r = await as(ST, `select feature_item('post', $1, '')`, [noticeId]); ok(r.err?.includes('공지'), '공지는 우수 작업물로 올릴 수 없음'); }
ok(await seeCnt(TX, 'featured_items', 'true') === 3, '부원은 우수 작업물 목록을 봄');
r = await as(TX, `insert into featured_items (kind, item_id, year) values ('team', '${HT.id}', 2020)`);
ok(!!r.err, '우수 작업물 표 직접 쓰기 차단');
r = await as(null, `select count(*)::int n from featured_items`);
ok(r.rows[0].n === 0, '비로그인은 우수 작업물을 못 봄');
await as(AD, `select delete_team($1, '')`, [HT.id]);
ok(await seeCnt(TX, 'featured_items', `kind = 'team'`) === 0 && await seeCnt(TX, 'featured_items', 'true') === 1 && await seeCnt(AD, 'featured_items', `kind = 'post'`) === 1, '삭제된 팀·게시물의 우수 작업물 표시는 관리자 외에는 가려짐');
await as(AD, `select restore_team($1)`, [HT.id]);
ok(await seeCnt(TX, 'featured_items', 'true') === 3, '복구하면 우수 작업물도 다시 보임');
r = await as(TX, `select unfeature_item('team', $1)`, [HT.id]);
ok(r.err?.includes('운영진'), '일반 부원은 지정 해제도 불가');
r = await as(ST, `select unfeature_item('post', $1)`, [HT.post]);
ok(!r.err && await cnt(`select 1 from featured_items`) === 2, '운영진이 현재 연도 지정을 해제');
r = await as(ST, `select unfeature_item('post', $1)`, [HT.post]);
ok(r.err?.includes('지정되어 있지 않'), '지정되지 않은 항목 해제는 오류');
// 지난 연도 항목: 관리자만 + 감사 기록
const OT = await mkTeam('작년우수팀', { year: curYear - 1 });
r = await as(ST, `select feature_item('team', $1, '')`, [OT.id]);
ok(r.err?.includes('관리자 권한'), '지난 연도 항목의 지정은 관리자만');
r = await as(AD, `select feature_item('team', $1, '작년 대상')`, [OT.id]);
ok(!r.err && await cnt(`select 1 from audit_logs where action = 'hall.featured_past'`) === 1, '관리자의 지난 연도 지정은 감사 기록');
ok((await db.query(`select year from featured_items where item_id = $1`, [OT.id])).rows[0].year === curYear - 1, '우수 작업물은 그 항목의 연도로 분류');
r = await as(ST, `select unfeature_item('team', $1)`, [OT.id]);
ok(r.err?.includes('관리자 권한'), '지난 연도 항목의 해제도 관리자만');
r = await as(AD, `select unfeature_item('team', $1)`, [OT.id]);
ok(!r.err && await cnt(`select 1 from audit_logs where action = 'hall.unfeatured_past'`) === 1, '관리자의 지난 연도 해제는 감사 기록');
// 직책 기록(명단의 직책 칸)은 직책이 바뀌면 현재 연도 행만 따라간다
await db.query(`insert into membership_history (member_id, year, generation, roles, status) values ($1, $2, 3, array['president'], 'active') on conflict (member_id, year) do update set roles = array['president']`, [TX, curYear - 1]);
await db.query(`insert into membership_history (member_id, year, generation, roles, status) values ($1, $2, 3, '{}', 'active') on conflict (member_id, year) do nothing`, [TX, curYear]);
await as(T, `select appoint_role($1, 'server')`, [TX]);
ok((await db.query(`select roles from membership_history where member_id = $1 and year = $2`, [TX, curYear])).rows[0].roles.includes('server'), '직책을 임명하면 현재 연도 명단의 직책 기록이 따라감');
ok(J((await db.query(`select roles from membership_history where member_id = $1 and year = $2`, [TX, curYear - 1])).rows[0].roles) === '["president"]', '지난 연도 명단의 직책 기록은 그대로(굳음)');
await as(T, `select revoke_role($1, 'server')`, [TX]);
ok(!(await db.query(`select roles from membership_history where member_id = $1 and year = $2`, [TX, curYear])).rows[0].roles.includes('server'), '해임하면 현재 연도 직책 기록에서도 빠짐');

// 35. CSV 명단 가져오기
const ROSTER_YEAR = curYear;
const rrows = (arr) => JSON.stringify(arr);
const rr1 = await signup('ex-email@school.hs.kr', '이메일로찾기');
await as(T, `select approve_user($1, 5)`, [rr1]);
const PX = await signup('px@school.hs.kr', '대기자');   // 승인 대기 회원 (가입 방식: 승인제)
const noOf = async (id) => (await db.query(`select member_no from profiles where id = $1`, [id])).rows[0].member_no;
const TLno = await noOf(TL);
const rows35 = [
  { name: '엘', member_no: TLno, generation: '4', grade: '2' },                                           // 1 기존(회원번호)
  { name: '이메일로찾기', email: 'EX-email@school.hs.kr', grade: '3' },                                    // 2 기존(이메일, 대소문자 무시)
  { name: '신입일', email: 'new1@school.hs.kr', generation: '6', grade: '1', note: '서버 관리자' },       // 3 신규
  { name: '신입이', email: 'new2@school.hs.kr' },                                                         // 4 신규(기수·학년 없음)
  { name: '신입일다시', email: 'NEW1@school.hs.kr', generation: '6' },                                      // 5 파일 내 중복(이메일)
  { name: '충돌', member_no: TLno, email: 'tm@school.hs.kr' },                                             // 6 충돌(회원번호 ≠ 이메일)... 회원번호 중복이 먼저
  { name: '외부', email: 'out@gmail.com', generation: '6' },                                              // 7 오류: 도메인
  { name: '', email: 'noname@school.hs.kr' },                                                             // 8 오류: 이름 없음
  { name: '학년틀림', email: 'g9@school.hs.kr', grade: '9' },                                              // 9 오류: 학년
  { name: '정보없음' },                                                                                    // 10 오류: 이메일·회원번호 없음
  { name: '없는번호', member_no: 'POP-9999' },                                                             // 11 오류: 없는 회원번호
  { name: '기수틀림', email: 'g@school.hs.kr', generation: 'abc' },                                        // 12 오류: 기수
  { name: '대기자', email: 'px@school.hs.kr', generation: '5', grade: '2' },                               // 13 기존(승인 대기) → 활성화
  { name: '엘의새계정', member_no: await noOf(TM), email: 'tm-new@school.hs.kr', generation: '4', grade: '2' }, // 14 기존(회원번호) + 새 이메일 사전 등록
];
rows35.splice(5, 1, { name: '충돌', member_no: await noOf(TX), email: 'tm@school.hs.kr' });                // 6 충돌: 회원번호(TX) ≠ 이메일(TM)
const profilesBefore = await cnt(`select 1 from profiles`);
const invitesBefore = await cnt(`select 1 from account_invites`);
const mhBefore = await cnt(`select 1 from membership_history`);
for (const [uid, label] of [[ST, '부장(운영진)'], [VC, '차장'], [SV2, '서버 관리자'], [TX, '일반 부원']]) {
  r = await as(uid, `select preview_roster($1, $2::jsonb)`, [ROSTER_YEAR, rrows(rows35)]);
  ok(r.err?.includes('관리자 권한'), `${label}은 명단 미리보기를 못 함`);
  r = await as(uid, `select import_roster($1, $2::jsonb)`, [ROSTER_YEAR, rrows(rows35)]);
  ok(r.err?.includes('관리자 권한'), `${label}은 명단 가져오기를 못 함`);
}
r = await as(AD, `select preview_roster($1, $2::jsonb) p`, [ROSTER_YEAR, rrows(rows35)]);
ok(!r.err, '관리자가 명단 미리보기');
const pv = r.rows[0].p;
const st35 = pv.rows.map((x) => x.status);
ok(J(st35) === J(['existing', 'existing', 'new', 'new', 'dup', 'conflict', 'error', 'error', 'error', 'error', 'error', 'error', 'existing', 'existing']), '행 분류: 기존·신규·중복·충돌·오류 (' + st35.join(',') + ')');
ok(pv.rows[0].member_id === TL && pv.rows[1].member_id === rr1 && pv.rows[12].member_id === PX, '기존 회원은 회원번호, 없으면 이메일(대소문자 무시)로 찾음');
ok(pv.rows[12].activate === true && pv.rows[13].invite === true && pv.rows[0].invite === false, '대기 회원은 활성화, 새 이메일은 사전 등록 표시');
ok(pv.rows[6].reason.includes('학교 계정') && pv.rows[7].reason.includes('이름') && pv.rows[8].reason.includes('학년') && pv.rows[9].reason.includes('이메일 또는 회원번호')
  && pv.rows[10].reason.includes('회원번호') && pv.rows[11].reason.includes('기수') && pv.rows[5].reason.includes('서로 다른'), '오류·충돌 사유가 행마다 나옴');
ok(pv.counts.new === 2 && pv.counts.existing === 4 && pv.counts.dup === 1 && pv.counts.conflict === 1 && pv.counts.error === 6, '분류별 개수');
ok(await cnt(`select 1 from profiles`) === profilesBefore && await cnt(`select 1 from account_invites`) === invitesBefore && await cnt(`select 1 from membership_history`) === mhBefore, '미리보기는 아무것도 쓰지 않음');
// 같은 이름의 다른 사람은 절대 합치지 않는다
r = await as(AD, `select preview_roster($1, $2::jsonb) p`, [ROSTER_YEAR, rrows([{ name: '엘', email: 'another-el@school.hs.kr' }])]);
ok(r.rows[0].p.rows[0].status === 'new', '이름이 같아도 이메일·회원번호가 다르면 신규(이름으로 합치지 않음)');
r = await as(AD, `select preview_roster($1, $2::jsonb)`, [1999, rrows(rows35)]);
ok(r.err?.includes('운영 연도가 없'), '없는 연도는 거절');
r = await as(AD, `select preview_roster($1, '[]'::jsonb)`, [ROSTER_YEAR]);
ok(r.err?.includes('가져올 명단'), '빈 명단은 거절');
r = await as(AD, `select preview_roster($1, $2::jsonb)`, [ROSTER_YEAR, rrows(Array.from({ length: 501 }, (_, i) => ({ name: 'n' + i, email: `n${i}@school.hs.kr` })))]);
ok(r.err?.includes('500'), '500행을 넘으면 거절');
r = await as(AD, `select preview_roster($1, '{}'::jsonb)`, [ROSTER_YEAR]);
ok(!!r.err, '배열이 아니면 거절');
// 가져오기
const rolesBefore = await cnt(`select 1 from user_roles`);
r = await as(AD, `select import_roster($1, $2::jsonb) x`, [ROSTER_YEAR, rrows(rows35)]);
ok(!r.err, '관리자가 명단 가져오기 (' + (r.err || '성공') + ')');
const im = r.rows?.[0]?.x || {};
ok(im.created === 2 && im.updated === 4 && im.skipped === 8 && im.invites === 3 && im.activated === 1, '가져오기 결과 집계 ' + J({ c: im.created, u: im.updated, s: im.skipped, i: im.invites, a: im.activated }));
const N1 = (await db.query(`select p.id, p.name, p.status, p.generation, p.member_no from profiles p join account_invites i on i.member_id = p.id where i.email = 'new1@school.hs.kr'`)).rows[0];
ok(N1 && N1.name === '신입일' && N1.status === 'active' && N1.generation === 6 && /^POP-\d{4}$/.test(N1.member_no), '신규: 활동 회원으로 만들어지고 회원번호·기수가 붙음');
ok(await cnt(`select 1 from user_accounts where member_id = '${N1.id}'`) === 0, '신규: 아직 로그인 계정은 없음');
ok(await cnt(`select 1 from account_invites where email in ('new1@school.hs.kr', 'new2@school.hs.kr', 'tm-new@school.hs.kr')`) === 3, '신규·기존의 새 이메일은 사전 등록으로 들어감');
r = await db.query(`select generation, grade, roles, note from membership_history where member_id = $1 and year = $2`, [N1.id, ROSTER_YEAR]);
ok(r.rows[0].generation === 6 && r.rows[0].grade === 1 && r.rows[0].note === '서버 관리자' && r.rows[0].roles.length === 0, '신규: 연도 명단에 기수·학년이 들어가고 직책 칸은 메모로만 저장');
ok(await cnt(`select 1 from user_roles`) === rolesBefore && await rolesOf(N1.id).then((x) => x.length === 0), 'CSV 로는 직책을 주지 않음');
r = await db.query(`select generation, grade from membership_history where member_id = $1 and year = $2`, [TL, ROSTER_YEAR]);
ok(r.rows[0].generation === 4 && r.rows[0].grade === 2, '기존: 연도 명단의 기수·학년이 갱신됨');
ok((await db.query(`select status from profiles where id = $1`, [PX])).rows[0].status === 'active' && await cnt(`select 1 from membership_history where member_id = '${PX}' and year = ${ROSTER_YEAR}`) === 1, '명단에 오른 승인 대기 회원은 활성화됨');
ok(await cnt(`select 1 from audit_logs where action = 'roster.imported'`) === 1 && (await db.query(`select detail from audit_logs where action = 'roster.imported'`)).rows[0].detail.created === 2, '가져오기가 개수와 함께 감사 기록에 남음');
// 멱등: 같은 파일을 다시 가져와도 같은 결과
const afterFirst = [await cnt(`select 1 from profiles`), await cnt(`select 1 from account_invites`), await cnt(`select 1 from membership_history`)];
r = await as(AD, `select import_roster($1, $2::jsonb) x`, [ROSTER_YEAR, rrows(rows35)]);
ok(!r.err && r.rows[0].x.created === 0, '같은 파일을 다시 가져오면 새로 만들어지는 회원이 없음 (' + (r.err || '') + ')');
ok(J([await cnt(`select 1 from profiles`), await cnt(`select 1 from account_invites`), await cnt(`select 1 from membership_history`)]) === J(afterFirst), '재가져오기: 회원·사전 등록·명단 행 수가 그대로');
r = await as(AD, `select preview_roster($1, $2::jsonb) p`, [ROSTER_YEAR, rrows(rows35.slice(2, 4))]);
ok(r.rows[0].p.rows.every((x) => x.status === 'existing'), '재가져오기 미리보기: 앞서 만든 신규는 기존 회원(사전 등록 이메일)으로 분류');
// 이후 Google 가입이 만들어 둔 회원에 자동 연결
const g1 = await signup('new1@school.hs.kr', '홍길동');
ok(await cnt(`select 1 from user_accounts where auth_id = '${g1}' and member_id = '${N1.id}' and status = 'active'`) === 1, '가져온 이메일로 첫 Google 로그인하면 만들어 둔 회원에 자동 연결');
ok(await cnt(`select 1 from profiles where name = '홍길동'`) === 0 && await cnt(`select 1 from account_invites where email = 'new1@school.hs.kr'`) === 0, '새 회원이 따로 만들어지지 않고 사전 등록은 소진됨');
r = await as(g1, `select name, status from profiles where id = $1`, [N1.id]);
ok(r.rows[0]?.name === '신입일' && r.rows[0].status === 'active', '연결된 회원은 이름·활동 상태 그대로 로그인');
// 기존 회원의 새 이메일도 연결
const g2 = await signup('tm-new@school.hs.kr', 'x');
ok(await cnt(`select 1 from user_accounts where auth_id = '${g2}' and member_id = '${TM}'`) === 1, '기존 회원 행의 새 이메일도 첫 로그인 때 그 회원에 연결');
// 부원 명단 방식에서도 사전 등록된 이메일은 가입됨
await db.query(`update settings set signup_mode = 'whitelist'`);
r = await as(AD, `select import_roster($1, $2::jsonb) x`, [ROSTER_YEAR, rrows([{ name: '명단방식', email: 'wl-new@school.hs.kr', generation: '7', grade: '1' }])]);
ok(!r.err && r.rows[0].x.created === 1, '명단 방식에서도 가져오기');
const g3 = await signup('wl-new@school.hs.kr', 'y');
ok(!String(g3).startsWith('ERR:') && await cnt(`select 1 from user_accounts u join profiles p on p.id = u.member_id where u.auth_id = '${g3}' and p.name = '명단방식'`) === 1, '명단(화이트리스트) 방식이어도 가져온 이메일은 가입되고 회원에 연결');
ok(String(await signup('stranger3@school.hs.kr', 'z')).startsWith('ERR:'), '명단 방식에서 명단·사전 등록에 없는 이메일은 여전히 가입 불가');
await db.query(`update settings set signup_mode = 'approval'`);
// 지난 연도 명단에도 가져오기 (직책 기록은 비워 둔다)
r = await as(AD, `select import_roster($1, $2::jsonb) x`, [curYear - 1, rrows([{ name: '작년졸업', email: 'old-grad@school.hs.kr', generation: '2', grade: '3', note: '부장' }])]);
ok(!r.err, '지난 연도 명단에도 가져오기');
{
  const og = (await db.query(`select member_id from account_invites where email = 'old-grad@school.hs.kr'`)).rows[0].member_id;
  r = await db.query(`select generation, grade, roles, note from membership_history where member_id = $1 and year = $2`, [og, curYear - 1]);
  ok(r.rows[0].generation === 2 && r.rows[0].grade === 3 && r.rows[0].roles.length === 0 && r.rows[0].note === '부장' && (await rolesOf(og)).length === 0, '지난 연도 행: 직책은 메모로만 저장되고 부여되지 않음');
  ok(await cnt(`select 1 from audit_logs where action = 'roster.imported'`) >= 4, '모든 가져오기가 감사 기록에 남음');
}

// 36. 저장 공간 관리
const orphOld = `team/${uuidv()}/${uuidv()}-orphan.pdf`, orphNew = `post/${uuidv()}/${uuidv()}-new.png`, refOld = `team/${HT.id}/${uuidv()}-old.pdf`;
await putObj(orphOld, 5000); await putObj(orphNew, 7000);
await db.query(`update storage.objects set created_at = now() - interval '3 days' where name = $1`, [orphOld]);
await putObj(refOld, 2000);
await db.query(`update storage.objects set created_at = now() - interval '3 days' where name = $1`, [refOld]);
await db.query(`insert into team_file_versions (file_id, version_no, orig_name, path, size, uploaded_by) values ($1, 2, 'old.pdf', $2, 2000, $3)`, [HT.file, refOld, TL]);
ok(await cnt(`select 1 from storage.objects where name in ('${orphOld}', '${orphNew}') and private.is_orphan_path(name)`) === 2 && await cnt(`select 1 from storage.objects where name = '${refOld}' and private.is_orphan_path(name)`) === 0, '고아 판정: 어디에도 연결되지 않은 객체만');
const orphExpect = (await db.query(`select count(*)::int n, coalesce(sum((metadata ->> 'size')::bigint), 0)::int b from storage.objects where bucket_id = 'pop-files' and private.is_orphan_path(name)`)).rows[0];
r = await as(AD, `select storage_usage() u`);
const su = r.rows?.[0]?.u;
ok(!r.err && su.available === true && su.limit_bytes === 1073741824, '관리자: 저장 공간 사용량 (한도 1GB)');
ok(su.total_count === await cnt(`select 1 from storage.objects where bucket_id = 'pop-files'`) && su.total_bytes > 0, '합계 개수·바이트');
ok(Array.isArray(su.by_prefix) && su.by_prefix.some((x) => x.prefix === 'team') && su.by_prefix.some((x) => x.prefix === 'post') && su.by_prefix.reduce((a, x) => a + x.bytes, 0) === su.total_bytes, '접두사(team/post/cover)별 합계');
ok(su.largest.length <= 20 && su.largest.every((x, i, a) => i === 0 || a[i - 1].size >= x.size), '큰 파일 목록은 크기순(최대 20개)');
ok(su.largest.some((x) => x.linked && x.linked.includes('팀 파일 · 우수팀')), '큰 파일 목록에 연결된 팀·파일 이름이 붙음');
ok(su.orphan_count === orphExpect.n && su.orphan_bytes === orphExpect.b && su.orphan_bytes >= 12000, '고아 개수·용량 합계');
ok(su.orphans.find((x) => x.path === orphOld)?.deletable === true && su.orphans.find((x) => x.path === orphNew)?.deletable === false && !su.orphans.some((x) => x.path === refOld), '고아 목록: 24시간 지난 것만 삭제 가능, 연결된 파일은 제외');
r = await as(SV2, `select storage_usage() u`);
ok(!r.err && r.rows[0].u.total_count > 0 && r.rows[0].u.by_prefix === null && r.rows[0].u.largest === null && r.rows[0].u.orphans === null, '서버 관리자(server.detail)는 합계만 봄');
await as(T, `select set_role_permission('server', 'server.detail', false)`);
r = await as(SV2, `select storage_usage()`);
ok(r.err?.includes('권한'), '서버 상세 권한을 끄면 저장 공간도 못 봄');
await as(T, `select set_role_permission('server', 'server.detail', true)`);
for (const [uid, label] of [[ST, '부장'], [VC, '차장'], [TX, '일반 부원']]) {
  r = await as(uid, `select storage_usage()`);
  ok(r.err?.includes('권한'), `${label}은 저장 공간 상태를 못 봄`);
}
// 삭제 정책: 관리자 + 고아 + 24시간 경과만
r = await as(ST, `delete from storage.objects where name = $1 returning name`, [orphOld]);
ok((r.rows || []).length === 0, '운영진(부장)은 고아 파일도 못 지움');
for (const [uid, label] of [[TL, '팀장'], [SV2, '서버 관리자'], [VC, '차장']]) {
  r = await as(uid, `delete from storage.objects where name = $1 returning name`, [orphOld]);
  ok((r.rows || []).length === 0, `${label}은 고아 파일을 못 지움`);
}
r = await as(AD, `delete from storage.objects where name = $1 returning name`, [orphNew]);
ok((r.rows || []).length === 0, '관리자도 24시간이 안 지난 고아 파일은 못 지움');
r = await as(AD, `delete from storage.objects where name = $1 returning name`, [refOld]);
ok((r.rows || []).length === 0, '관리자도 연결된 파일(팀 파일 버전)은 못 지움');
r = await as(AD, `delete from storage.objects where name = $1 returning name`, [DT.path]);
ok((r.rows || []).length === 0, '관리자도 일반(연결된) 파일은 못 지움');
r = await as(AD, `delete from storage.objects where bucket_id = 'pop-files' returning name`);
ok((r.rows || []).length === 1 && r.rows[0].name === orphOld, '관리자: 전체 삭제를 시도해도 조건에 맞는 고아 파일 하나만 지워짐');
r = await as(AD, `update storage.objects set name = name || 'x' where name = $1 returning name`, [orphNew]);
ok((r.rows || []).length === 0, '관리자도 Storage 객체를 수정(덮어쓰기)할 수는 없음');
// 정리 기록
r = await as(ST, `select log_orphan_cleanup(array['a'])`);
ok(r.err?.includes('관리자 권한'), '정리 기록은 관리자만');
r = await as(AD, `select log_orphan_cleanup('{}'::text[])`);
ok(r.err?.includes('비어'), '빈 목록은 거절');
r = await as(AD, `select log_orphan_cleanup(array[$1, $2]) n`, [orphOld, orphNew]);
ok(!r.err && r.rows[0].n === 1, '정리 기록: 실제로 사라진 파일 수만 셈(1/2)');
ok((await db.query(`select detail from audit_logs where action = 'storage.orphans_cleaned' order by id desc limit 1`)).rows[0].detail.removed === 1, '고아 파일 정리가 감사 기록에 남음');
r = await as(AD, `select log_orphan_cleanup($1::text[])`, [Array.from({ length: 201 }, (_, i) => 'p' + i)]);
ok(r.err?.includes('200'), '한 번에 200개까지');

// 37. 차시 일괄 편집
const curSess = (await db.query(`select id, no from sessions where year = $1 order by no`, [curYear])).rows;
const itemsFor = (list, edit = {}) => JSON.stringify(list.map((s) => ({ id: s.id, title: edit[s.no]?.title ?? `${s.no}차시 주제`, held_on: edit[s.no]?.held_on ?? `${curYear}-04-${String(s.no).padStart(2, '0')}`, description: edit[s.no]?.description ?? '' })));
r = await as(TX, `select update_sessions_bulk($1, $2::jsonb)`, [curYear, itemsFor(curSess)]);
ok(r.err?.includes('운영진'), '일반 부원은 차시 일괄 편집 불가');
r = await as(SV2, `select update_sessions_bulk($1, $2::jsonb)`, [curYear, itemsFor(curSess)]);
ok(!!r.err, '서버 관리자는 차시 일괄 편집 불가');
r = await as(ST, `select update_sessions_bulk($1, $2::jsonb) n`, [curYear, itemsFor(curSess)]);
ok(!r.err && r.rows[0].n === 10, '운영진이 현재 연도 10개 차시를 한 번에 수정 (' + (r.err || '') + ')');
ok((await db.query(`select title, held_on::text d from sessions where id = $1`, [curSess[2].id])).rows[0].title === '3차시 주제' && (await db.query(`select held_on::text d from sessions where id = $1`, [curSess[2].id])).rows[0].d === `${curYear}-04-03`, '제목·날짜 반영');
r = await as(ST, `select update_sessions_bulk($1, $2::jsonb) n`, [curYear, itemsFor(curSess)]);
ok(!r.err && r.rows[0].n === 0, '바뀐 것이 없으면 0건 (멱등)');
r = await as(ST, `select update_sessions_bulk($1, $2::jsonb)`, [curYear, itemsFor(curSess, { 4: { title: '  ' } })]);
ok(r.err?.includes('제목'), '제목이 비면 거절');
r = await as(ST, `select update_sessions_bulk($1, $2::jsonb)`, [curYear, itemsFor(curSess, { 5: { held_on: '2026-13-45' } })]);
ok(r.err?.includes('날짜'), '날짜 형식이 틀리면 거절');
r = await as(ST, `select update_sessions_bulk($1, $2::jsonb)`, [curYear, itemsFor(curSess, { 1: { title: '바뀌면 안 됨' }, 6: { title: 'x'.repeat(101) } })]);
ok(r.err?.includes('100자') && (await db.query(`select title from sessions where id = $1`, [curSess[0].id])).rows[0].title === '1차시 주제', '하나라도 틀리면 아무것도 바꾸지 않음(원자적)');
r = await as(ST, `select update_sessions_bulk($1, $2::jsonb)`, [curYear, JSON.stringify([{ id: curSess[0].id, title: 'a' }, { id: curSess[0].id, title: 'b' }])]);
ok(r.err?.includes('두 번'), '같은 차시가 두 번이면 거절');
const pastSess = (await db.query(`select id, no from sessions where year = $1 order by no`, [curYear - 1])).rows;
r = await as(ST, `select update_sessions_bulk($1, $2::jsonb)`, [curYear, JSON.stringify([{ id: pastSess[0].id, title: '다른 연도' }])]);
ok(r.err?.includes('연도의 차시가 아닙니다'), '다른 연도의 차시를 섞을 수 없음');
r = await as(ST, `select update_sessions_bulk($1, $2::jsonb)`, [curYear - 1, JSON.stringify(pastSess.map((s) => ({ id: s.id, title: '고침', held_on: '', description: '' })))]);
ok(r.err?.includes('관리자 권한'), '지난 연도 일괄 편집은 운영진도 불가');
const pastAudit = await cnt(`select 1 from audit_logs where action = 'session.updated_past'`);
r = await as(AD, `select update_sessions_bulk($1, $2::jsonb) n`, [curYear - 1, JSON.stringify(pastSess.slice(0, 3).map((s) => ({ id: s.id, title: `옛 ${s.no}차시`, held_on: '', description: '기록' })))]);
ok(!r.err && r.rows[0].n === 3, '관리자는 지난 연도 차시도 일괄 편집');
ok(await cnt(`select 1 from audit_logs where action = 'session.updated_past'`) === pastAudit + 3, '지난 연도 일괄 편집은 바뀐 차시마다 감사 기록');
r = await as(AD, `select update_sessions_bulk($1, '[]'::jsonb)`, [curYear]);
ok(r.err?.includes('수정할 차시'), '빈 목록은 거절');



// 38. 3단계 데이터가 있는 DB 에 schema.sql 을 다시 적용해도 그대로
{
  await as(AD, `select delete_team($1, '재적용 시험')`, [DT3.id]);
  const before = [await cnt(`select 1 from featured_items`), await cnt(`select 1 from team_projects where deleted_at is not null`), await cnt(`select 1 from membership_history`),
    await cnt(`select 1 from account_invites`), await cnt(`select 1 from storage.objects`), await cnt(`select 1 from audit_logs`)];
  let e4 = null;
  try { await db.exec(readFileSync(schemaPath, 'utf8')); } catch (e) { e4 = e.message; }
  ok(!e4, '3단계 데이터가 있는 DB 에 schema.sql 재적용 (' + (e4 || '성공') + ')');
  const after = [await cnt(`select 1 from featured_items`), await cnt(`select 1 from team_projects where deleted_at is not null`), await cnt(`select 1 from membership_history`),
    await cnt(`select 1 from account_invites`), await cnt(`select 1 from storage.objects`), await cnt(`select 1 from audit_logs`)];
  ok(J(before) === J(after), '재적용해도 우수 작업물·삭제된 팀·명단·사전 등록·Storage·감사 기록이 그대로');
  ok(await seeCnt(TX, 'team_projects', `id = '${DT3.id}'`) === 0 && await seeCnt(AD, 'team_projects', `id = '${DT3.id}'`) === 1, '재적용해도 삭제된 팀은 여전히 관리자에게만 보임');
  ok(await cnt(`select 1 from pg_policies where schemaname = 'storage' and policyname like 'pop_files_%'`) === 3, '재적용해도 Storage 정책 3개');
  ok(await cnt(`select 1 from pg_trigger where tgname = 'user_roles_sync_snapshot'`) === 1, '직책 기록 동기화 트리거는 하나만');
}
}

// 23. 기존 데이터 이전 (옛 구조 DB 에 새 schema.sql 적용)
{
  const db2 = new PGlite();
  await db2.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{"provider":"google"}', email_confirmed_at timestamptz default now());
  create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid, provider text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
  -- 옛 구조: 회원 = 로그인 계정, 직책은 role 한 칸
  create table public.profiles (id uuid primary key references auth.users (id) on delete cascade, name text not null,
    role text not null default 'member' check (role in ('member', 'admin', 'teacher')),
    status text not null default 'pending' check (status in ('pending', 'active', 'graduated')), generation int,
    created_at timestamptz not null default clock_timestamp());
  create table public.member_emails (user_id uuid primary key references public.profiles (id) on delete cascade, email text not null unique);`);
  const oldIds = {};
  for (const [key, role, day] of [['member', 'member', '2024-03-01'], ['teacher', 'teacher', '2024-01-01'], ['admin', 'admin', '2024-02-01']]) {
    const id = (await db2.query(`insert into auth.users (email) values ($1) returning id`, [`${key}@old.hs.kr`])).rows[0].id;
    await db2.query(`insert into public.profiles (id, name, role, status, created_at) values ($1, $2, $3, 'active', $4)`, [id, key, role, day]);
    await db2.query(`insert into public.member_emails (user_id, email) values ($1, $2)`, [id, `${key}@old.hs.kr`]);
    oldIds[key] = id;
  }
  const sql = readFileSync(schemaPath, 'utf8');
  let mErr = null;
  try { await db2.exec(sql); } catch (e) { mErr = e.message; }
  ok(!mErr, '옛 구조 DB 에 새 schema.sql 적용 (' + (mErr || '성공') + ')');
  const q2 = async (s, p = []) => (await db2.query(s, p)).rows;
  ok((await q2(`select count(*)::int n from pg_constraint where conrelid = 'public.profiles'::regclass and contype = 'f'`))[0].n === 0, '이전: 회원→로그인 계정 외래 키 제거');
  ok((await q2(`select count(*)::int n from public.user_accounts where member_id = auth_id and status = 'active' and email like '%@old.hs.kr'`))[0].n === 3, '이전: 기존 회원마다 같은 ID 로 계정 연결 생성');
  const rl = async (k) => (await q2(`select coalesce(array_agg(role order by role), '{}') r from public.user_roles where member_id = $1`, [oldIds[k]]))[0].r;
  ok(J(await rl('teacher')) === '["admin","owner"]', '이전: teacher → 최고 관리자 + 관리자');
  ok(J(await rl('admin')) === '["vice"]', '이전: admin → 차장');
  ok(J(await rl('member')) === '[]', '이전: member → 직책 없음');
  const nos = (await q2(`select name, member_no from public.profiles order by member_no`)).map((x) => x.name + ':' + x.member_no).join(',');
  ok(nos === 'teacher:POP-0001,admin:POP-0002,member:POP-0003', '이전: 회원 번호는 가입 순서대로 (' + nos + ')');
  ok((await q2(`select count(*)::int n from public.academic_years where status = 'current'`))[0].n === 1, '이전: 현재 운영 연도 생성');
  ok((await q2(`select count(*)::int n from public.membership_history`))[0].n === 3, '이전: 활동 회원이 현재 연도 명단으로 복사됨');
  await db2.query(`delete from auth.users where id = $1`, [oldIds.member]);
  ok((await q2(`select count(*)::int n from public.profiles where id = $1`, [oldIds.member]))[0].n === 1, '이전 후: 로그인 계정을 지워도 회원이 남음');
  // 다시 적용해도 이미 바꾼 직책이 되살아나지 않는다
  await db2.query(`delete from public.user_roles where role = 'owner'`);
  await db2.query(`delete from public.user_accounts where member_id = $1`, [oldIds.admin]);
  let mErr2 = null;
  try { await db2.exec(sql); } catch (e) { mErr2 = e.message; }
  ok(!mErr2, '이전 후 schema.sql 재실행 (' + (mErr2 || '성공') + ')');
  ok(J(await rl('teacher')) === '["admin"]', '재실행해도 내려놓은 최고 관리자 직책이 되살아나지 않음');
  ok((await q2(`select count(*)::int n from public.user_accounts where member_id = $1`, [oldIds.admin]))[0].n === 0, '재실행해도 해제한 계정 연결이 되살아나지 않음');
  ok((await q2(`select count(*)::int n from public.academic_years`))[0].n === 1, '재실행해도 연도는 한 행');
}

// =====================================================================
// v2.3: 수정 종류, 원본 업데이트 알림·가져오기, 차시 과제 시작 코드
// =====================================================================
{
  const O = await newMember('o23@school.hs.kr', '원작자23');
  const F1 = await newMember('f23@school.hs.kr', '수정자23');
  const F2 = await newMember('g23@school.hs.kr', '수정자23b');
  const VC = await newMember('vc23@school.hs.kr', '차장23');
  await as(T, `select appoint_role($1, 'vice')`, [VC]);
  const AD = T;   // 관리자
  const mk = async (who, title, perm = 'free', extra = {}) => {
    const rr = await as(who, `select create_project($1, '', $2, null, $3::jsonb) id`, [title, perm, files(extra)]);
    if (rr.err) console.log('mk 실패', title, rr.err);
    return rr.rows[0].id;
  };
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  const headOf = async (id) => (await one(`select head_version_id h from projects where id = $1`, [id])).h;
  const notiN = async (who, link) => cnt(`select 1 from notifications where user_id = $1 and link = $2 and not read`, [who, link]);
  const ORG = await mk(O, '원본23');

  // 40. 수정 종류
  r = await as(F1, `select fork_project($1, null, null, 'nope') id`, [ORG]);
  ok(r.err?.includes('수정 종류'), '잘못된 수정 종류는 거절');
  r = await as(F1, `select fork_project($1, '기능판', null, 'feature') id`, [ORG]);
  const K1 = r.rows?.[0]?.id;
  ok(!!K1, '수정 종류를 골라 수정본 생성 (' + (r.err || '') + ')');
  let row = await one(`select fork_kind, synced_parent_version_id s from projects where id = $1`, [K1]);
  ok(row.fork_kind === 'feature', '수정 종류 저장');
  ok(row.s === await headOf(ORG), '수정본은 만든 시점의 원본 버전까지 확인한 것으로 기록');
  const K2 = (await as(F2, `select fork_project($1) id`, [ORG])).rows[0].id;
  ok((await one(`select fork_kind from projects where id = $1`, [K2])).fork_kind === null, '수정 종류는 고르지 않아도 됨');
  const APR = await mk(O, '승인23', 'approval');
  r = await as(F1, `select request_fork($1, '요청본', '부탁', 'fix')`, [APR]);
  ok(!r.err, '수정본 요청에 수정 종류 (' + (r.err || '') + ')');
  const frId = (await one(`select id from fork_requests where project_id = $1`, [APR])).id;
  r = await as(O, `select resolve_fork_request($1, true)`, [frId]);
  ok(!r.err && (await one(`select p.fork_kind k from fork_requests f join projects p on p.id = f.fork_id where f.id = $1`, [frId]))?.k === 'fix', '승인되면 요청한 수정 종류로 수정본 생성');
  r = await as(F1, `select fork_kind from projects where id = $1`, [K1]);
  ok(r.rows[0]?.fork_kind === 'feature', '수정 종류는 부원이 읽을 수 있음');

  // 41. 원본 업데이트 알림
  const sync1 = '#/p/' + K1 + '/sync', sync2 = '#/p/' + K2 + '/sync';
  r = await as(O, `select commit_version($1, $2::jsonb, '원본 개선')`, [ORG, files({ 'main.py': 'print(1)\nprint(3)\n' })]);
  ok(!r.err, '원본 새 버전');
  ok(await notiN(F1, sync1) === 1 && await notiN(F2, sync2) === 1, '원본에 새 버전 → 바로 아래 수정본 작성자에게 알림');
  await as(O, `select commit_version($1, $2::jsonb, '원본 개선2')`, [ORG, files({ 'main.py': 'print(1)\nprint(4)\n' })]);
  ok(await notiN(F1, sync1) === 1, '읽지 않은 같은 알림이 있으면 다시 보내지 않음');
  const orgHead = await headOf(ORG);

  // 42. 원본 변경 가져오기
  r = await as(F2, `select sync_from_parent($1, $2)`, [K1, orgHead]);
  ok(r.err?.includes('작성자만'), '다른 사람의 수정본에는 가져오기 불가');
  r = await as(F1, `select sync_from_parent($1, $2)`, [K1, uuidv()]);
  ok(r.err?.includes('새 버전'), '원본 최신 버전이 아니면 거절');
  r = await as(F1, `select sync_from_parent($1, $2) v`, [ORG, orgHead]);
  ok(r.err?.includes('작성자만') || r.err?.includes('원본이 없는'), '원본 프로젝트 자체에는 가져오기 불가');
  const k1v = await cnt(`select 1 from versions where project_id = $1`, [K1]);
  r = await as(F1, `select sync_from_parent($1, $2) v`, [K1, orgHead]);
  ok(!r.err && r.rows[0].v === null && await cnt(`select 1 from versions where project_id = $1`, [K1]) === k1v, '확인만 하면 새 버전 없음');
  ok((await one(`select synced_parent_version_id s from projects where id = $1`, [K1])).s === orgHead, '확인한 원본 버전이 기록됨');
  ok(await notiN(F1, sync1) === 0, '확인하면 원본 업데이트 알림이 읽음 처리');
  const k2v = await cnt(`select 1 from versions where project_id = $1`, [K2]);
  r = await as(F2, `select sync_from_parent($1, $2, $3::jsonb, '') v`, [K2, orgHead, files({ 'main.py': 'print(1)\nprint(4)\n' })]);
  ok(!r.err && !!r.rows[0].v, '파일을 골라 가져오면 내 수정본에 새 버전 (' + (r.err || '') + ')');
  ok(await cnt(`select 1 from versions where project_id = $1`, [K2]) === k2v + 1, '가져오기로 새 버전 1개');
  ok((await one(`select message from versions where id = $1`, [r.rows?.[0]?.v])).message.includes('원본23'), '변경 설명을 비우면 기본 설명');
  r = await as(F2, `select sync_from_parent($1, $2, $3::jsonb, 'x')`, [K2, orgHead, JSON.stringify([{ path: 'main.py', content: 'x' }])]);
  ok(r.err?.includes('README'), '가져온 파일도 같은 규칙으로 검사 (README 필수)');
  r = await as(F2, `select sync_from_parent($1, $2, $3::jsonb, 'x') v`, [K2, orgHead, files({ 'main.py': 'print(1)\nprint(4)\n' })]);
  ok(!r.err && r.rows[0].v === null, '내 코드와 같으면 새 버전 없이 확인만');
  r = await as(F2, `select sync_from_parent($1, $2, 'null'::jsonb) v`, [K2, orgHead]);
  ok(!r.err && r.rows[0].v === null, 'JSON null 파일 목록은 확인만으로 처리 (' + (r.err || '') + ')');
  r = await as(F1, `select fork_project($1, null, null, 'assignment') id`, [ORG]);
  ok(r.err?.includes('차시 과제'), '차시 없이 "차시 과제" 종류는 거절');
  r = await as(F2, `select request_fork($1, 'x', 'y', 'assignment')`, [APR]);
  ok(r.err?.includes('차시 과제'), '수정본 요청에도 "차시 과제" 종류는 거절');

  // 43. 반영 요청 승인과 원본 업데이트
  await as(F1, `select commit_version($1, $2::jsonb, '내 개선')`, [K1, files({ 'main.py': 'print(1)\nprint(5)\n' })]);
  const mr = (await as(F1, `select create_merge_request($1, '반영 부탁') id`, [K1])).rows[0].id;
  await db.query(`update notifications set read = true where user_id in ($1, $2)`, [F1, F2]);
  await as(O, `select commit_version($1, $2::jsonb, '원본 개선3')`, [ORG, files({ 'main.py': 'print(1)\nprint(6)\n' })]);
  ok(await notiN(F1, sync1) === 1, '반영 요청 대기 중에도 원본 새 버전 알림');
  r = await as(O, `select resolve_merge_request($1, true)`, [mr]);
  ok(!r.err, '반영 요청 승인 (' + (r.err || '') + ')');
  ok((await one(`select synced_parent_version_id s from projects where id = $1`, [K1])).s === await headOf(ORG), '반영 요청이 승인된 수정본은 그 버전까지 확인한 것으로');
  ok(await notiN(F1, sync1) === 0, '반영 요청이 승인되면 그 수정본의 원본 업데이트 알림은 읽음 처리');
  ok(await notiN(F2, sync2) === 1, '다른 수정본 작성자에게는 알림');
  // 기존 DB 이전: 승인된 반영 요청이 있는 수정본은 승인으로 생긴 원본 버전까지 확인한 것으로 채운다 (한 번만)
  const mergedV = (await one(`select merged_version_id m from merge_requests where id = $1`, [mr])).m;
  await db.query(`update projects set synced_parent_version_id = null where id in ($1, $2)`, [K1, K2]);
  await db.query(`delete from private.migrations where name = 'v2.3_synced_parent'`);
  let mErr3 = null; try { await db.exec(readFileSync(schemaPath, 'utf8')); } catch (e) { mErr3 = e.message; }
  ok(!mErr3, 'v2.3 이전 재실행 (' + (mErr3 || '성공') + ')');
  ok((await one(`select synced_parent_version_id s from projects where id = $1`, [K1])).s === mergedV, '이전: 반영 요청이 승인된 수정본은 승인 버전까지 확인한 것으로');
  const k2fork = (await one(`select forked_from_version_id f from versions where project_id = $1 and forked_from_version_id is not null`, [K2])).f;
  ok((await one(`select synced_parent_version_id s from projects where id = $1`, [K2])).s === k2fork, '이전: 그 외 수정본은 만든 시점의 원본 버전으로');
  await db.query(`update projects set synced_parent_version_id = null where id = $1`, [K2]);
  await db.exec(readFileSync(schemaPath, 'utf8'));
  ok((await one(`select synced_parent_version_id s from projects where id = $1`, [K2])).s === null, '이전 채우기는 한 번만 (재실행해도 덮어쓰지 않음)');
  await db.query(`update projects set synced_parent_version_id = $2 where id = $1`, [K2, orgHead]);

  // 44. 숨김·삭제된 원본
  await as(AD, `select set_hidden($1, true)`, [ORG]);
  await db.query(`update notifications set read = true where user_id = $1`, [F2]);
  await db.query(`select private.add_version($1, $2, $3::jsonb, '숨김 중')`, [ORG, O, files({ 'main.py': 'print(9)\n' })]);
  ok(await notiN(F2, sync2) === 0, '숨김 처리된 원본의 새 버전은 알리지 않음');
  r = await as(F2, `select sync_from_parent($1, $2)`, [K2, await headOf(ORG)]);
  ok(r.err?.includes('숨김'), '숨김 원본에서는 가져오기 불가');
  await as(AD, `select set_hidden($1, false)`, [ORG]);
  r = await as(O, `select delete_project($1)`, [APR]);
  const APRF = (await one(`select fork_id from fork_requests where id = $1`, [frId])).fork_id;
  r = await as(F1, `select sync_from_parent($1, $2)`, [APRF, await headOf(APR)]);
  ok(r.err?.includes('삭제'), '삭제된 원본에서는 가져오기 불가');

  // 45. 차시 과제 시작 코드
  const S5 = (await one(`select id from sessions where year = ${curYear} and no = 5`)).id;
  const SP5 = (await one(`select id from sessions where year = ${curYear - 1} and no = 5`)).id;
  const STARTER = await mk(VC, '5차시 시작코드');
  const VIEWONLY = await mk(VC, '보기전용', 'view');
  r = await as(F1, `select set_session_starter($1, $2)`, [S5, STARTER]);
  ok(r.err?.includes('운영진'), '일반 부원은 시작 코드 지정 불가');
  r = await as(VC, `select set_session_starter($1, $2)`, [S5, VIEWONLY]);
  ok(r.err?.includes('수정 자유'), '"수정 자유"가 아닌 프로젝트는 시작 코드로 지정 불가');
  r = await as(VC, `select set_session_starter($1, $2)`, [SP5, STARTER]);
  ok(r.err?.includes('관리자'), '지난 연도 차시의 시작 코드는 관리자만');
  r = await as(VC, `select set_session_starter($1, $2)`, [S5, STARTER]);
  ok(!r.err, '운영진이 시작 코드 지정 (' + (r.err || '') + ')');
  ok(await notiN(F1, `#/activity/${curYear}/5`) === 1, '시작 코드 지정 → 활동 부원에게 알림');
  r = await as(F1, `select starter_project_id s from sessions where id = $1`, [S5]);
  ok(r.rows[0]?.s === STARTER, '부원도 시작 코드를 읽을 수 있음');
  r = await as(F1, `select fork_project($1, '과제', null, null, $2) id`, [ORG, S5]);
  ok(r.err?.includes('시작 코드가 아닙니다'), '시작 코드가 아닌 프로젝트로는 차시 과제를 시작할 수 없음');
  r = await as(F1, `select fork_project($1, '내 과제', null, null, $2) id`, [STARTER, S5]);
  const TASK = r.rows?.[0]?.id;
  ok(!!TASK, '시작 코드로 과제 시작 (' + (r.err || '') + ')');
  ok(await cnt(`select 1 from project_sessions where project_id = $1 and session_id = $2`, [TASK, S5]) === 1, '과제 수정본이 차시에 자동 연결');
  ok((await one(`select fork_kind from projects where id = $1`, [TASK])).fork_kind === 'assignment', '과제 수정본의 종류는 "차시 과제"');
  r = await as(F1, `select fork_project($1, '두 번째', null, null, $2) id`, [STARTER, S5]);
  ok(r.err?.includes('이미 이 차시 과제'), '같은 차시 과제는 한 번만 시작');
  r = await as(AD, `select set_session_starter($1, $2)`, [SP5, STARTER]);
  ok(!r.err && await cnt(`select 1 from audit_logs where action = 'session.starter_past'`) >= 1, '관리자의 지난 연도 시작 코드 지정은 감사 기록에 남음');
  r = await as(F2, `select fork_project($1, '작년', null, null, $2) id`, [STARTER, SP5]);
  ok(r.err?.includes('지난 연도'), '지난 연도 차시로는 과제를 시작할 수 없음');
  r = await as(VC, `select set_session_starter($1, null)`, [S5]);
  ok(!r.err && (await one(`select starter_project_id s from sessions where id = $1`, [S5])).s === null, '시작 코드 해제');
  ok(await cnt(`select 1 from project_sessions where project_id = $1`, [TASK]) === 1, '해제해도 이미 만든 과제의 차시 연결은 남음');
}


// 38b. [v2.4] 프로젝트 목록 대표 이미지
{
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  let r = await as(TM, `select create_project('표지 테스트', '', 'free', 3, $1::jsonb) id`, [JSON.stringify([{ path: 'README.md', content: '# 표지' }, { path: 'index.html', content: '<p>x</p>' }])]);
  const CP = r.rows?.[0]?.id;
  ok(!!CP, '대표 이미지 테스트용 프로젝트 (' + (r.err || '') + ')');
  const ins = (uid, name, size = 50, mime = 'image/png') => as(uid, `insert into storage.objects (bucket_id, name, metadata) values ('pop-files', $1, $2)`, [name, { size, mimetype: mime }]);
  const c1 = `cover/project/${CP}/${uuidv()}-shot.png`;
  r = await ins(TX, c1);
  ok(!!r.err, '다른 부원은 남의 프로젝트 대표 이미지 폴더에 못 올림');
  r = await ins(TM, `cover/project/${CP}/${uuidv()}-note.txt`);
  ok(!!r.err, '대표 이미지 폴더에는 이미지 형식만 올림');
  r = await ins(TM, c1);
  ok(!r.err, '작성자는 대표 이미지를 올림 (' + (r.err || '') + ')');
  ok(await objCount(TX, c1) === 0, '등록 전 대표 이미지는 다른 부원이 못 봄');
  ok(await objCount(TM, c1) === 1, '등록 전 대표 이미지도 작성자는 봄');
  r = await as(TX, `select set_project_cover($1, $2)`, [CP, c1]);
  ok(r.err?.includes('작성자만'), '작성자가 아니면 대표 이미지 지정 불가');
  r = await as(TM, `select set_project_cover($1, $2)`, [CP, `cover/project/${CP}/${uuidv()}-none.png`]);
  ok(r.err?.includes('찾을 수 없습니다'), '올리지 않은 파일은 지정 불가');
  r = await as(TM, `select set_project_cover($1, $2)`, [CP, `cover/team/${CP}/x.png`]);
  ok(r.err?.includes('올바르지 않은 파일 경로'), '다른 폴더의 파일은 지정 불가');
  ok(await one(`select private.is_orphan_path($1) o`, [c1]).then((x) => x.o === true), '지정 전에는 고아 파일');
  r = await as(TM, `select set_project_cover($1, $2)`, [CP, c1]);
  ok(!r.err && (await one(`select cover_path from projects where id = $1`, [CP])).cover_path === c1, '대표 이미지 지정');
  ok(await objCount(TX, c1) === 1, '지정된 대표 이미지는 다른 부원도 봄');
  ok(await one(`select private.is_orphan_path($1) o`, [c1]).then((x) => x.o === false), '지정된 대표 이미지는 고아 파일이 아님');
  r = await as(TM, `select set_project_cover($1, '')`, [CP]);
  ok(!r.err && (await one(`select cover_path from projects where id = $1`, [CP])).cover_path === null, '대표 이미지 지우기');
  ok(await objCount(TX, c1) === 0, '지운 대표 이미지는 다른 부원이 못 봄');
  await as(TM, `select set_project_cover($1, $2)`, [CP, c1]);
  r = await as(ST, `select set_hidden($1, true)`, [CP]);
  ok(!r.err && await objCount(TX, c1) === 0, '숨긴 프로젝트의 대표 이미지는 다른 부원이 못 봄');
}

// 38c. [v2.4] 수정 종류 나중에 바꾸기
{
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  let r = await as(TM, `select create_project('종류 원본', '', 'free', 3, $1::jsonb) id`, [JSON.stringify([{ path: 'README.md', content: '# k' }, { path: 'main.py', content: 'x' }])]);
  const KO = r.rows?.[0]?.id;
  r = await as(TX, `select fork_project($1, '종류 수정본', null, 'feature', null) id`, [KO]);
  const KF = r.rows?.[0]?.id;
  ok(!!KO && !!KF, '수정 종류 테스트용 원본·수정본 (' + (r.err || '') + ')');
  const kindOf = async () => (await one(`select fork_kind k from projects where id = $1`, [KF])).k;
  r = await as(TX, `select set_fork_kind($1, 'fix')`, [KF]);
  ok(!r.err && await kindOf() === 'fix', '작성자는 수정 종류를 바꿈');
  r = await as(TM, `select set_fork_kind($1, 'design')`, [KF]);
  ok(r.err?.includes('작성자 또는 운영진'), '다른 부원은 못 바꿈');
  r = await as(TX, `select set_fork_kind($1, 'nope')`, [KF]);
  ok(r.err?.includes('잘못된 수정 종류'), '없는 종류는 거절');
  r = await as(TX, `select set_fork_kind($1, 'assignment')`, [KF]);
  ok(r.err?.includes('운영진만'), '작성자는 "차시 과제"를 붙일 수 없음');
  r = await as(ST, `select set_fork_kind($1, 'assignment')`, [KF]);
  ok(!r.err && await kindOf() === 'assignment', '운영진은 "차시 과제"를 붙임');
  r = await as(TX, `select set_fork_kind($1, 'fix')`, [KF]);
  ok(r.err?.includes('운영진만') && await kindOf() === 'assignment', '작성자는 "차시 과제"를 뗄 수 없음');
  r = await as(ST, `select set_fork_kind($1, '')`, [KF]);
  ok(!r.err && await kindOf() === null, '운영진은 종류를 지움');
  r = await as(TX, `select set_fork_kind($1, 'practice')`, [KF]);
  ok(!r.err && await kindOf() === 'practice', '지운 뒤 작성자가 다시 고름');
  r = await as(TM, `select set_fork_kind($1, 'fix')`, [KO]);
  ok(r.err?.includes('원본 프로젝트'), '원본에는 수정 종류 없음');
}

// 39. 클라이언트 CSV 파서 (js/util.js 의 parseRosterCsv)
{
  const vm = await import('node:vm');
  const ctx = vm.createContext({});
  vm.runInContext(readFileSync(process.argv[2] ? process.argv[2].replace(/supabase[\/]schema.sql$/, 'js/util.js') : new URL('../js/util.js', import.meta.url), 'utf8') + ';this.parse = parseRosterCsv; this.raw = parseCsv;', ctx);
  const a = ctx.parse('﻿이름,기수,학년,이메일,회원번호,직책\r\n"홍, 길동",4,2,A@x.kr,,"부장,""x"""\r\n김,5,1,b@x.kr,POP-0002,\r\n\r\n');
  ok(a.length === 2 && a[0].name === '홍, 길동' && a[0].note === '부장,"x"' && a[1].member_no === 'POP-0002', 'CSV: BOM·CRLF·따옴표·쉼표 칸 처리');
  ok(ctx.raw('a,"x\ny"\n').length === 1 && ctx.raw('a,"x\ny"\n')[0][1] === 'x\ny', 'CSV: 따옴표 안 줄바꿈');
  let e = ''; try { ctx.parse('기수,학년\n1,2'); } catch (x) { e = x.message; }
  ok(e.includes('이름'), 'CSV: 이름 열이 없으면 오류');
  ok(ctx.parse('이름,이메일\n가,g@x.kr')[0].generation === undefined, 'CSV: 없는 열은 비워 둠');
}

console.log(`\n통과 ${pass} / 실패 ${failN}`);
process.exit(failN ? 1 : 0);
