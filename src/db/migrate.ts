/**
 * Terapkan migrasi drizzle/*.sql. Dikompilasi ke dist/db/migrate.js agar bisa dijalankan di image
 * produksi tanpa tsx (lihat docker/entrypoint.sh). Dev: `npm run db:migrate`.
 */
import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { join } from 'node:path';
import { Pool } from 'pg';

// src/db → ../../drizzle, dist/db → ../../drizzle: sama-sama akar proyek.
const MIGRATIONS_DIR = join(__dirname, '..', '..', 'drizzle');

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_DIR });
    console.log('✔ Migrasi selesai');
  } finally {
    await pool.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
