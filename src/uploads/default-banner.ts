import { createHash } from 'node:crypto';

/**
 * Banner bawaan untuk proyek tanpa foto: motif batik yang digenerate (SVG), bukan foto stok.
 * Foto acak dari internet bisa dikira foto usaha UMKM tersebut; motif jelas terbaca sebagai hiasan.
 *
 * "Acak" tapi deterministik: motif, warna, skala, dan sudut diturunkan dari seed (ID proyek),
 * jadi setiap proyek punya banner yang berbeda namun selalu sama tiap kali dibuka.
 */

export const DEFAULT_BANNER_VERSION = 1; // naikkan bila desain motif berubah (memutus cache browser)

export function defaultBannerUrl(seed: string) {
  return `/banners/default/${encodeURIComponent(seed)}.svg?v=${DEFAULT_BANNER_VERSION}`;
}

// Pasangan latar/motif. Marigold sengaja tidak dipakai: warna itu khusus "slot bisa diambil".
const PALETTES: [bg: string, fg: string, accent: string][] = [
  ['#1f3a5f', '#e8ebef', '#7f9cc4'], // nila
  ['#5e3a1f', '#ecd9c0', '#a8743f'], // soga
  ['#16263a', '#3d6aa8', '#9fb3cf'], // tinta
  ['#1f4d3a', '#cfe1d6', '#6f9d84'], // hijau daun
  ['#e8ebef', '#16263a', '#6a7483'], // kertas
  ['#3b2a4a', '#e6dcef', '#9a84b3'], // ungu terong
];

const W = 1200;
const H = 525;

function rng(seed: string) {
  // xorshift32 dari hash seed → angka 0..1 yang bisa diulang
  let x = createHash('sha256').update(seed).digest().readUInt32LE(0) || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

type Motif = (s: number, fg: string, accent: string) => string;

/** Kawung: empat elips mengelilingi satu titik, diulang dalam kisi. */
const kawung: Motif = (s, fg, ac) => {
  const r = s / 2;
  const e = (cx: number, cy: number, rot: number) =>
    `<ellipse cx="${cx}" cy="${cy}" rx="${r * 0.42}" ry="${r * 0.2}" transform="rotate(${rot} ${cx} ${cy})"/>`;
  return `<g fill="none" stroke="${fg}" stroke-width="${s * 0.035}">
    ${e(r, r * 0.55, 90)}${e(r, r * 1.45, 90)}${e(r * 0.55, r, 0)}${e(r * 1.45, r, 0)}
  </g><circle cx="${r}" cy="${r}" r="${s * 0.05}" fill="${ac}"/>
  <circle cx="0" cy="0" r="${s * 0.05}" fill="${ac}"/><circle cx="${s}" cy="0" r="${s * 0.05}" fill="${ac}"/>
  <circle cx="0" cy="${s}" r="${s * 0.05}" fill="${ac}"/><circle cx="${s}" cy="${s}" r="${s * 0.05}" fill="${ac}"/>`;
};

/**
 * Parang: pita diagonal bergelombang. Kurva dari pojok kiri-bawah ke kanan-atas dengan garis singgung
 * yang sama di kedua ujung → menyambung mulus ke ubin berikutnya. Salinan dari 8 ubin tetangga mengisi
 * tepi pita yang terpotong batas ubin (di pojok bertemu empat ubin).
 */
const parang: Motif = (s, fg, ac) => {
  const d = `M0 ${s} C ${0.35 * s} ${0.95 * s}, ${0.15 * s} ${0.55 * s}, ${0.5 * s} ${0.5 * s} S ${0.65 * s} ${0.05 * s}, ${s} 0`;
  const band = (dx: number, dy: number) =>
    `<path d="${d}" transform="translate(${dx} ${dy})" fill="none" stroke="${fg}" stroke-width="${s * 0.09}" stroke-linecap="round"/>`;
  const bands = [-s, 0, s].flatMap((dx) => [-s, 0, s].map((dy) => band(dx, dy))).join('');
  return `${bands}
   <path d="M${s * 0.14} ${s * 0.34} L ${s * 0.34} ${s * 0.14}" stroke="${ac}" stroke-width="${s * 0.035}" stroke-linecap="round"/>
   <circle cx="${s * 0.78}" cy="${s * 0.78}" r="${s * 0.045}" fill="${ac}"/>`;
};

/** Ceplok: bunga empat kelopak dalam kisi persegi. */
const ceplok: Motif = (s, fg, ac) => {
  const c = s / 2;
  const petal = (rot: number) =>
    `<path d="M${c} ${c} C ${c - s * 0.16} ${c - s * 0.12}, ${c - s * 0.12} ${c - s * 0.36}, ${c} ${c - s * 0.4} C ${c + s * 0.12} ${c - s * 0.36}, ${c + s * 0.16} ${c - s * 0.12}, ${c} ${c} Z" transform="rotate(${rot} ${c} ${c})"/>`;
  return `<g fill="${fg}" fill-opacity=".9">${petal(0)}${petal(90)}${petal(180)}${petal(270)}</g>
    <circle cx="${c}" cy="${c}" r="${s * 0.07}" fill="${ac}"/>
    <rect x="0" y="0" width="${s}" height="${s}" fill="none" stroke="${ac}" stroke-opacity=".5" stroke-width="${s * 0.015}"/>`;
};

/** Truntum: bintang kecil bertebaran (dua bintang per ubin, digeser). */
const truntum: Motif = (s, fg, ac) => {
  const star = (cx: number, cy: number, r: number, col: string) => {
    const pts = Array.from({ length: 16 }, (_, i) => {
      const a = (Math.PI / 8) * i;
      const rr = i % 2 ? r * 0.42 : r;
      return `${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`;
    }).join(' ');
    return `<polygon points="${pts}" fill="${col}"/>`;
  };
  return star(s * 0.25, s * 0.25, s * 0.16, fg) + star(s * 0.75, s * 0.75, s * 0.16, fg) + star(s * 0.75, s * 0.25, s * 0.06, ac) + star(s * 0.25, s * 0.75, s * 0.06, ac);
};

const MOTIFS = [kawung, parang, ceplok, truntum];

export function defaultBannerSvg(seed: string): string {
  const r = rng(seed);
  const [bg, fg, ac] = PALETTES[Math.floor(r() * PALETTES.length)]!;
  const motif = MOTIFS[Math.floor(r() * MOTIFS.length)]!;
  const size = Math.round(130 + r() * 80); // 130–210px per ubin
  const angle = Math.round((r() - 0.5) * 24); // miring -12°..12°
  const opacity = (0.55 + r() * 0.3).toFixed(2);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice" role="img" aria-hidden="true">
  <defs>
    <pattern id="m" width="${size}" height="${size}" patternUnits="userSpaceOnUse" patternTransform="rotate(${angle})">
      ${motif(size, fg, ac)}
    </pattern>
  </defs>
  <rect width="100%" height="100%" fill="${bg}"/>
  <rect width="100%" height="100%" fill="url(#m)" opacity="${opacity}"/>
</svg>`;
}
