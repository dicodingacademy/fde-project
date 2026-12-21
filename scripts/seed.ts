/**
 * Seed data dev: admin dari ADMIN_EMAILS, beberapa siswa contoh, dan satu proyek terbuka.
 * Aman dijalankan berulang (idempotent).
 */
import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool);

  const adminEmails = (process.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  for (const email of adminEmails) {
    await db.execute(sql`INSERT INTO admins (email) VALUES (${email}) ON CONFLICT (lower(email)) DO NOTHING`);
  }

  const demoStudents = [
    ['siswa1@example.com', 'Ayu Lestari', 'FDE-2026A'],
    ['siswa2@example.com', 'Bima Pratama', 'FDE-2026A'],
    ['siswa3@example.com', 'Citra Dewi', 'FDE-2026B'],
  ];
  for (const [email, name, cohort] of demoStudents) {
    await db.execute(sql`
      INSERT INTO students (email, name, cohort) VALUES (${email}, ${name}, ${cohort})
      ON CONFLICT (lower(email)) DO NOTHING`);
  }

  await db.execute(sql`
    INSERT INTO projects (title, business_name, category, location, summary, needs, status, max_slots, published_at)
    SELECT 'Katalog Online & Pemesanan WhatsApp', 'Keripik Bu Sari', 'Website/Company Profile', 'Bandung, Jawa Barat',
           'UMKM keripik rumahan ingin katalog produk online yang terhubung ke WhatsApp.',
           'Landing page katalog, tombol pesan WA, panduan update produk.', 'open', 2, now()
    WHERE NOT EXISTS (SELECT 1 FROM projects WHERE business_name = 'Keripik Bu Sari')`);
  await db.execute(sql`
    INSERT INTO project_contacts (project_id, pic_name, whatsapp, email)
    SELECT id, 'Sari Wulandari', '081234567890', 'sari@example.com' FROM projects
    WHERE business_name = 'Keripik Bu Sari' ON CONFLICT (project_id) DO NOTHING`);

  // Proyek demo dengan isian lengkap seperti mockup (detail, kontak, jadwal rilis).
  const demoProjects = [
    {
      business: 'Kopi Lereng Merapi',
      title: 'Website profil & katalog untuk Kopi Lereng Merapi',
      category: 'Website/Company Profile',
      location: 'Sleman, DI Yogyakarta',
      status: 'open',
      slots: 3,
      releaseHours: null as number | null,
      tags: ['Landing page', 'Katalog produk', 'SEO lokal'],
      summary: 'Roastery rumahan yang 80% pesanannya masih lewat DM Instagram. Butuh website profil dengan katalog biji kopi dan tombol pesan via WhatsApp agar pembeli luar kota lebih percaya.',
      profile: 'Kopi Lereng Merapi adalah roastery rumahan di lereng selatan Merapi yang mengolah biji arabika dan robusta dari petani sekitar Turi dan Pakem. Selain menjual biji sangrai dalam kemasan 200 g dan 1 kg, mereka mengelola kedai kecil yang ramai dikunjungi pesepeda di akhir pekan.',
      facts: 'Jenis usaha: Roastery & kedai kopi\nBerdiri sejak: 2019\nJumlah karyawan: 4 orang\nKanal penjualan: Instagram, WhatsApp',
      problem: 'Hampir semua pesanan masuk lewat DM Instagram, jadi sering ada yang terlewat kalau sedang ramai. Pembeli dari luar Jogja juga sering ragu karena kami tidak punya website, dan harga serta stok biji kopi harus kami jelaskan satu per satu.',
      problemNote: 'Pemilik memperkirakan 15–20 pesanan per minggu tertunda karena pesan menumpuk. Daftar harga saat ini berupa foto di highlight Instagram yang jarang diperbarui.',
      needs: 'Memberi pembeli luar kota rasa percaya lewat profil usaha, cerita asal biji, dan alamat yang jelas.\nMenampilkan katalog biji kopi dengan harga dan status stok yang bisa diperbarui sendiri oleh pemilik.\nMengarahkan pesanan ke WhatsApp dengan pesan otomatis berisi produk yang dipilih, agar tidak ada lagi DM yang terlewat.',
      outputs: 'Website responsif: Beranda, tentang kami, katalog, kontak. Siap tayang di domain milik UMKM.\nKatalog yang bisa diedit: Panel sederhana atau Google Sheets sebagai sumber data produk.\nSerah terima & panduan: Repositori, kredensial hosting, dan video panduan singkat untuk pemilik.',
      deadline: '2027-01-31',
      duration: '6 minggu',
      workFormat: 'Tim, maks. 3 orang',
      contact: ['Dimas Wicaksono', 'Pemilik · bersedia dihubungi 09:00–17:00 WIB', '081227450918', 'Jl. Kaliurang Km 17,5, Pakembinangun, Pakem, Sleman, DI Yogyakarta 55582', 'https://chat.whatsapp.com/'],
    },
    {
      business: 'Batik Tulis Lasem Rahayu',
      title: 'Chatbot WhatsApp FAQ untuk Batik Tulis Lasem Rahayu',
      category: 'Otomasi & AI',
      location: 'Rembang, Jawa Tengah',
      status: 'scheduled',
      slots: 2,
      releaseHours: 72,
      tags: ['Chatbot', 'WhatsApp API', 'FAQ otomatis'],
      summary: 'Admin kewalahan menjawab pertanyaan ukuran, motif, dan ongkir yang berulang. Ingin chatbot WhatsApp yang menjawab FAQ lalu meneruskan pesanan ke admin.',
      profile: 'Usaha batik tulis keluarga generasi ketiga di Lasem dengan 12 pembatik rumahan.',
      facts: 'Jenis usaha: Batik tulis\nBerdiri sejak: 1998\nJumlah karyawan: 12 orang',
      problem: 'Setiap hari ada puluhan chat menanyakan hal yang sama, sementara admin kami hanya satu orang.',
      problemNote: null,
      needs: 'Menjawab pertanyaan berulang secara otomatis 24 jam.\nMeneruskan calon pembeli serius ke admin.',
      outputs: 'Chatbot WhatsApp: Alur FAQ ukuran, motif, ongkir, dan status pesanan.\nPanduan admin: Cara memperbarui jawaban FAQ tanpa coding.',
      deadline: '2027-02-28',
      duration: '5 minggu',
      workFormat: 'Tim, maks. 2 orang',
      contact: ['Siti Rahayu', 'Pemilik', '081390001122', 'Desa Babagan, Lasem, Rembang', null],
    },
  ];
  for (const d of demoProjects) {
    const releaseAt = d.releaseHours ? new Date(Date.now() + d.releaseHours * 3600_000) : null;
    await db.execute(sql`
      INSERT INTO projects (title, business_name, category, location, status, max_slots, tags, summary, profile,
        business_facts, problem, problem_note, needs, outputs, deadline, duration, work_format, release_at, published_at)
      SELECT ${d.title}, ${d.business}, ${d.category}, ${d.location}, ${d.status}::project_status, ${d.slots},
        string_to_array(${d.tags.join('|')}, '|'), ${d.summary}, ${d.profile}, ${d.facts}, ${d.problem},
        ${d.problemNote}, ${d.needs}, ${d.outputs}, ${d.deadline}::date, ${d.duration}, ${d.workFormat},
        ${releaseAt}::timestamptz, ${d.status === 'open' ? new Date() : null}::timestamptz
      WHERE NOT EXISTS (SELECT 1 FROM projects WHERE business_name = ${d.business})`);
    const [pic, role, wa, address, group] = d.contact;
    await db.execute(sql`
      INSERT INTO project_contacts (project_id, pic_name, pic_role, whatsapp, address, group_url)
      SELECT id, ${pic}, ${role}, ${wa}, ${address}, ${group} FROM projects WHERE business_name = ${d.business}
      ON CONFLICT (project_id) DO NOTHING`);
  }

  console.log(`✔ Seed selesai. Admin: ${adminEmails.join(', ') || '(ADMIN_EMAILS kosong)'}`);
  console.log('  Siswa demo: siswa1@example.com, siswa2@example.com, siswa3@example.com');
  await pool.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
