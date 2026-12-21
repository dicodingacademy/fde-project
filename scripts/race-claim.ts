/**
 * Uji race condition: N siswa mengklaim proyek ber-kuota K secara BERSAMAAN.
 * Hasil yang benar: tepat K sukses, N−K ditolak, taken_slots == K, status 'full'.
 *
 *   npm run test:race -- --students 30 --slots 3
 */
import 'dotenv/config';
import { sign } from 'cookie-signature';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

const args = process.argv.slice(2);
const opt = (n: string, d: number) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? Number(args[i + 1]) : d;
};
const N = opt('students', 30);
const K = opt('slots', 3);
const base = `http://localhost:${process.env.PORT ?? 3000}`;

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool);
  const tag = Date.now().toString(36);

  const { rows: [project] } = await db.execute<{ id: string }>(sql`
    INSERT INTO projects (title, business_name, status, max_slots, published_at)
    VALUES (${'Race test ' + tag}, 'UMKM Uji Race', 'open', ${K}, now()) RETURNING id`);

  const studentIds: string[] = [];
  for (let i = 0; i < N; i++) {
    const { rows: [s] } = await db.execute<{ id: string }>(sql`
      INSERT INTO students (email, name) VALUES (${`race-${tag}-${i}@example.com`}, ${'Race ' + i}) RETURNING id`);
    studentIds.push(s.id);
  }

  // Bentuk cookie sama persis dengan res.cookie(name, obj, { signed: true }) di Express.
  const cookieFor = (uid: string, i: number) => {
    const value = 'j:' + JSON.stringify({ uid, email: `race-${tag}-${i}@example.com`, role: 'student', exp: Date.now() + 3600_000 });
    return `fde_session=${encodeURIComponent('s:' + sign(value, process.env.SESSION_SECRET!))}`;
  };

  const results = await Promise.all(
    studentIds.map(async (uid, i) => {
      const res = await fetch(`${base}/projects/${project.id}/claim`, {
        method: 'POST',
        headers: { Cookie: cookieFor(uid, i), 'HX-Request': 'true' },
      });
      await res.text();
      // Klaim sukses ditandai header HX-Trigger: project-claimed (lihat ProjectsController.claim).
      return res.ok && (res.headers.get('HX-Trigger') ?? '').includes('project-claimed');
    }),
  );

  const ok = results.filter(Boolean).length;
  const { rows: [after] } = await db.execute<{ taken_slots: number; status: string; allocs: number }>(sql`
    SELECT p.taken_slots, p.status,
      (SELECT count(*)::int FROM allocations a WHERE a.project_id = p.id AND a.status = 'active') AS allocs
    FROM projects p WHERE p.id = ${project.id}`);

  console.log(`Siswa: ${N}, kuota: ${K}`);
  console.log(`Sukses: ${ok}, ditolak: ${N - ok}`);
  console.log(`DB → taken_slots=${after.taken_slots}, allocations aktif=${after.allocs}, status=${after.status}`);
  const pass = ok === K && after.taken_slots === K && after.allocs === K && after.status === 'full';
  console.log(pass ? '✔ LULUS: tidak ada overselling' : '✘ GAGAL');

  await db.execute(sql`DELETE FROM allocations WHERE project_id = ${project.id}`);
  await db.execute(sql`DELETE FROM projects WHERE id = ${project.id}`);
  await db.execute(sql`DELETE FROM students WHERE email LIKE ${`race-${tag}-%`}`);
  await pool.end();
  process.exit(pass ? 0 : 1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
