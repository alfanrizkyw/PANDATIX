'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = +process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUB = path.join(__dirname, 'public');
const ADMIN_FEE = 5000, QTY_MAX = 50, PENDING_TTL = 2 * 3600e3;

/* ---------- gateway pembayaran: Midtrans Snap ---------- */
const MT_SERVER_KEY = String(process.env.MIDTRANS_SERVER_KEY || '').trim();
const MT_CLIENT_KEY = String(process.env.MIDTRANS_CLIENT_KEY || '').trim();
/* bentuk kunci lebih dipercaya daripada env: kunci produksi selalu Mid-server-, kunci uji SB-Mid-server- — salah host bikin semua pembayaran ditolak */
const MT_MODE = /^Mid-server-/i.test(MT_SERVER_KEY) ? 'production' : /^SB-Mid-server-/i.test(MT_SERVER_KEY) ? 'sandbox'
  : String(process.env.MIDTRANS_MODE || '').trim().toLowerCase() === 'production' ? 'production' : 'sandbox';
const MT_HOST = MT_MODE === 'production' ? 'app.midtrans.com' : 'app.sandbox.midtrans.com';
const GW_TTL = 2 * 3600;
/* nama kanal Snap; tiap keluarga dikirim dengan semua varian namanya supaya tidak ada yang hilang */
/* metode yang dibuka untuk pembeli: QRIS, virtual account bank, transfer ke rekening toko, tunai.
   e-wallet sengaja tidak ditawarkan — QRIS sudah bisa discan dari DANA/OVO/GoPay/ShopeePay/LinkAja/bank,
   jadi satu kode QR cukup dan tidak ada kanal yang bisa hilang satu per satu */
const GW_CH = {
  qris: ['other_qris', 'qris'],
  bank: ['bank_transfer', 'bca_va', 'bni_va', 'bri_va', 'cimb_va', 'permata_va', 'danamon_va', 'bsi_va', 'seabank_va', 'other_va', 'echannel'],
};
const GW_BASIC = () => 'Basic ' + Buffer.from(MT_SERVER_KEY + ':').toString('base64');
const GW_PAID = ['settlement', 'capture'];
const GW_DEAD = ['cancel', 'failure', 'expire', 'refund', 'partial_refund', 'refund_verified', 'authorization_required'];

/* ---------- gateway pembayaran: Tripay (sandbox = demo tanpa saldo nyata) ---------- */
const TP_KEY = String(process.env.TRIPAY_API_KEY || '').trim();
const TP_PRIV = String(process.env.TRIPAY_PRIVATE_KEY || '').trim();
const TP_MID = String(process.env.TRIPAY_MERCHANT_CODE || '').trim();
const TP_MODE = String(process.env.TRIPAY_MODE || 'sandbox').trim().toLowerCase() === 'production' ? 'production' : 'sandbox';
const TP_BASE = 'https://tripay.co.id/api' + (TP_MODE === 'sandbox' ? '-sandbox' : '');
const TP_ON = !!(TP_KEY && TP_PRIV && TP_MID);
/* kode kanal Tripay; key = id yang dikirim browser, value = method code Tripay */
const TP_CH = {
  qris: 'QRIS',
  bcava: 'BCAVA', briva: 'BRIVA', bniva: 'BNIVA', mandiriva: 'MANDIRIVA', permatava: 'PERMATAVA',
  cimbva: 'CIMBVA', bsiva: 'BSIVA', danamonva: 'DANAMONVA', ocbcva: 'OCBCVA',
};
const TP_FAM = { QRIS: 'qris' };
const tpFam = code => TP_FAM[code] || (String(code || '').endsWith('VA') ? 'bank' : 'qris');
const CASH_CH = 'tunai';
/* transfer ke rekening toko: nomornya diatur di halaman developer, dicocokkan staf, tidak menyentuh gerbang */
const REK_CH = 'rekening';
/* pesanan tunai dibayar di loket: tidak pernah boleh ditandai lunas lewat jalur simulator */
const isCash = o => !!o && (o.method === CASH_CH || !!(o.pay && o.pay.channel === CASH_CH));
/* pesanan rekening manual tidak ditagihkan ke gerbang: tidak ada kode bayar, hanya instruksi transfer */
const isManual = o => !!(o && o.pay && o.pay.channel === REK_CH);
/* ---------- gateway pembayaran: Xendit (test mode = demo tanpa saldo nyata) ---------- */
const XE_KEY = String(process.env.XENDIT_SECRET_KEY || '').trim();
const XE_CB = String(process.env.XENDIT_CALLBACK_TOKEN || '').trim();
const XE_MODE = /^xnd_live_|^live_/.test(XE_KEY) ? 'live' : 'test';
const XE_BASE = 'https://api.xendit.co';
const XE_API_V = '2024-11-11';
const XE_ON = !!XE_KEY;
/* key = id kanal dari browser (disamakan dengan Tripay supaya UI tidak dua versi), value = channel_code Xendit */
const XE_CH = {
  qris: 'QRIS',
  bcava: 'BCA_VIRTUAL_ACCOUNT', briva: 'BRI_VIRTUAL_ACCOUNT', bniva: 'BNI_VIRTUAL_ACCOUNT',
  mandiriva: 'MANDIRI_VIRTUAL_ACCOUNT', permatava: 'PERMATA_VIRTUAL_ACCOUNT', cimbva: 'CIMB_VIRTUAL_ACCOUNT', bsiva: 'BSI_VIRTUAL_ACCOUNT',
};
const XE_FAM = { QRIS: 'qris' };
/* kanal yang ditolak gerbang disembunyikan setelah dua penolakan berturut-turut, tidak sebelum pembeli sempat mencoba */
const xeBroken = new Set();
const xeRej = new Map();
const xeFam = code => XE_FAM[code] || (String(code || '').endsWith('_VIRTUAL_ACCOUNT') ? 'bank' : 'qris');
/* provider aktif: PAY_PROVIDER memaksa satu gerbang, selain itu pakai gerbang yang kuncinya ada.
   yang sudah live/sandbox-production dipilih lebih dulu supaya kunci uji tidak menutupi pembayaran nyata */
const PAY_PROVIDER = (function () {
  const w = String(process.env.PAY_PROVIDER || 'auto').trim().toLowerCase();
  if (w === 'none' || w === 'off') return '';
  if (w === 'tripay') return TP_ON ? 'tripay' : '';
  if (w === 'midtrans') return MT_SERVER_KEY ? 'midtrans' : '';
  if (w === 'xendit') return XE_ON ? 'xendit' : '';
  const cfg = [];
  if (XE_ON) cfg.push(['xendit', XE_MODE === 'live']);
  if (TP_ON) cfg.push(['tripay', TP_MODE === 'production']);
  if (MT_SERVER_KEY) cfg.push(['midtrans', MT_MODE === 'production']);
  const siap = cfg.find(x => x[1]);
  return siap ? siap[0] : (cfg[0] || ['', false])[0];
})();
const GW_ON = PAY_PROVIDER !== '';
/* ---------- gerbang uji buatan sendiri: semua kanal bisa dites tanpa uang & tanpa akun gateway ---------- */
const TEST_CH = {
  qris: 'qris',
  bcava: 'bank', briva: 'bank', bniva: 'bank', mandiriva: 'bank', permatava: 'bank', cimbva: 'bank', bsiva: 'bank'
};
const TEST_VA = { bcava: '88808', briva: '280670', bniva: '88108', mandiriva: '89208', permatava: '8560', cimbva: '8006', bsiva: '8508' };
let TEST_ON = false;
const providerNow = () => PAY_PROVIDER || (TEST_ON ? 'test' : '');
/* hanya kunci mode produksi/sandbox-production yang bisa memungut uang nyata; kunci mode test menghasilkan kode contoh */
function liveMode(pr) {
  if (pr === 'xendit') return XE_MODE === 'live';
  if (pr === 'tripay') return TP_MODE === 'production';
  if (pr === 'midtrans') return MT_MODE === 'production';
  return false;
}
/* gerbang yang dibuka untuk pembeli: Mode Uji dari halaman developer selalu menang (tidak ada uang yang
   bergerak sampai sakelarnya dimatikan), selain itu pakai kunci gateway yang terpasang */
function gateNow() {
  if (TEST_ON) return 'test';
  return PAY_PROVIDER;
}
/* gerbang yang benar-benar dipakai menagih pesanan ini: kode bayar yang sudah terbit tidak dipindah
   ke gerbang lain cuma karena sakelar Mode Uji diubah di tengah jalan */
function ordGate(o) {
  const p = o.pay || {};
  return (p.provider && (p.qr || p.va || p.token || p.link)) ? p.provider : gateNow();
}
/* Mode Uji menyala berarti pembayaran disimulasikan staf: kunci produksi sekalipun tidak ikut dipanggil */
function canSimulate() {
  if (TEST_ON || providerNow() === 'test') return true;
  if (PAY_PROVIDER === 'xendit') return XE_MODE === 'test';
  if (PAY_PROVIDER === 'tripay') return TP_MODE !== 'production';
  if (PAY_PROVIDER === 'midtrans') return MT_MODE !== 'production';
  return false;
}
/* pengaturan yang diedit dari halaman developer: daftar rekening toko + gambar QRIS statis
   (disimpan di baris state sendiri supaya tidak membebani pembacaan database) */
let cfg = { bankList: [], qrisImg: null, waToko: '' };
const rekOn = () => Array.isArray(cfg.bankList) && cfg.bankList.length > 0;
/* semua kanal yang disediakan gerbang dibuka untuk pembeli: QRIS, virtual account bank,
   transfer ke rekening toko kalau nomornya sudah diisi, plus tunai di loket */
function offerList(pr) {
  const base = pr === 'tripay' ? Object.keys(TP_CH) : pr === 'xendit' ? Object.keys(XE_CH).filter(c => !xeBroken.has(c))
    : pr === 'test' ? Object.keys(TEST_CH) : pr === 'midtrans' ? Object.keys(GW_CH) : [];
  return rekOn() ? base.concat(REK_CH) : base;
}
function payInfo(staff) {
  const pr = gateNow();
  const mode = PAY_PROVIDER === 'xendit' ? XE_MODE : PAY_PROVIDER === 'tripay' ? TP_MODE : PAY_PROVIDER === 'midtrans' ? MT_MODE : 'test';
  const channels = offerList(pr);
  /* pembeli tidak pernah boleh tahu ada mode uji: hanya layar staf yang menampilkan penandanya */
  return { gateway: channels.length > 0, provider: pr, mode, live: liveMode(PAY_PROVIDER), keyProvider: PAY_PROVIDER, clientKey: pr === 'midtrans' ? MT_CLIENT_KEY : '', channels, cash: true, simulate: !!staff && canSimulate(), blocked: staff ? Object.keys(XE_CH).filter(c => xeBroken.has(c)) : [] };
}
/* permintaan dari layar staf (punya sesi peran apa pun, termasuk akun demo) */
function staffViewer(req, q) {
  if (sessionUser(req, String(q.searchParams.get('u') || ''), String(q.searchParams.get('r') || 'admin'))) return true;
  const ck = cookies(req);
  return Object.keys(ck).some(k => (k === 'ptx' || k.startsWith('ptx_r_') || k.startsWith('ptx_u_')) && !!sessionByCookie(req, k));
}
const GW_USERS = {
  midtrans: { id: 'midtrans', name: 'Pembayaran Online' }, tripay: { id: 'tripay', name: 'Pembayaran Online' },
  xendit: { id: 'xendit', name: 'Pembayaran Online' }, test: { id: 'test', name: 'Pembayaran Uji' }
};
const GW_IDS = ['midtrans', 'tripay', 'xendit'];
const chAccept = c => c === CASH_CH || offerList(gateNow()).includes(c);
/* method disimpan sebagai keluarga (qris/ewallet/bank/tunai) supaya laporan tetap seragam lintas gerbang */
const famOf = c => { const g = gateNow(); return c === CASH_CH ? CASH_CH : c === REK_CH ? 'bank' : g === 'test' ? (TEST_CH[c] || 'qris') : g === 'tripay' ? tpFam(TP_CH[c]) : g === 'xendit' ? xeFam(XE_CH[c]) : c; };

/* ---------- katalog ---------- */
const WAHANA = [
  { id: 'ombak-raksasa', nama: 'Roller Coaster Samudra', kategori: 'Ekstrem', harga: 85000, durasi: '3 mnt', tinggi: '120 cm', favorit: true, desc: 'Roller coaster tercepat di Lembah Pandawa, menukik tajam menghadap laut lepas.' },
  { id: 'seluncur-naga', nama: 'Seluncur Naga', kategori: 'Air', harga: 65000, durasi: '2 mnt', tinggi: '120 cm', favorit: true, desc: 'Perosotan air sepanjang 80 meter dengan tikungan berliku menyerupai tubuh naga.' },
  { id: 'bianglala', nama: 'Bianglala Cakrawala', kategori: 'Santai', harga: 45000, durasi: '8 mnt', tinggi: 'Semua usia', favorit: true, desc: 'Kincir raksasa dengan kabin tertutup, pemandangan pantai dari ketinggian 40 meter.' },
  { id: 'kapal-karam', nama: 'Kapal Karam', kategori: 'Ekstrem', harga: 55000, durasi: '10 mnt', tinggi: '130 cm', desc: 'Rumah hantu bertema kapal karam dengan efek suara dan visual yang mendebarkan.' },
  { id: 'kolam-ombak', nama: 'Kolam Ombak Buatan', kategori: 'Air', harga: 50000, durasi: 'Bebas', tinggi: 'Semua usia', favorit: true, desc: 'Kolam ombak buatan dengan gelombang setiap 15 menit sekali.' },
  { id: 'flying-fox', nama: 'Flying Fox Camar', kategori: 'Ekstrem', harga: 70000, durasi: '1 mnt', tinggi: '135 cm', favorit: true, desc: 'Meluncur sejauh 250 meter di atas kanopi pantai dengan kecepatan angin laut.' },
  { id: 'kereta-mini', nama: 'Kereta Mini Pesisir', kategori: 'Santai', harga: 35000, durasi: '12 mnt', tinggi: 'Semua usia', desc: 'Kereta wisata yang berkeliling seluruh area Lembah Pandawa.' },
  { id: 'dunia-air-cilik', nama: 'Dunia Air Cilik', kategori: 'Anak', harga: 40000, durasi: 'Bebas', tinggi: 'Maks 120 cm', desc: 'Area bermain air khusus anak dengan kedalaman aman.' },
  { id: 'rumah-cermin', nama: 'Rumah Kaca Cermin', kategori: 'Santai', harga: 30000, durasi: '5 mnt', tinggi: 'Semua usia', desc: 'Labirin cermin yang memantulkan cahaya ke segala arah.' },
  { id: 'tornado-air', nama: 'Tornado Air', kategori: 'Air', harga: 75000, durasi: '3 mnt', tinggi: '130 cm', favorit: true, desc: 'Perosotan berbentuk corong raksasa yang berputar sebelum menjatuhkan pengunjung.' },
  { id: 'komidi-putar', nama: 'Komidi Putar Bahari', kategori: 'Anak', harga: 25000, durasi: '6 mnt', tinggi: 'Maks 130 cm', desc: 'Komidi putar klasik dengan tema makhluk laut.' },
  { id: 'bumper-boat', nama: 'Bumper Boat', kategori: 'Air', harga: 45000, durasi: '5 mnt', tinggi: '110 cm', desc: 'Perahu kecil yang bisa ditabrakkan satu sama lain di kolam dangkal.' },
  { id: 'taman-lumba', nama: 'Taman Lumba-Lumba', kategori: 'Anak', harga: 35000, durasi: 'Bebas', tinggi: 'Semua usia', desc: 'Area interaktif dengan pertunjukan lumba-lumba mini.' }
];
const PAKET = [
  { id: 'paket-murah', nama: 'Paket Murah', tag: 'Murah', kelas: 'murah', desc: 'Buat yang mau seru-seruan santai tanpa bikin kantong bolong.', wahanaIds: ['dunia-air-cilik', 'komidi-putar', 'taman-lumba'], harga: 55000 },
  { id: 'paket-reguler', nama: 'Paket Reguler', tag: 'Reguler', kelas: 'reguler', desc: 'Pilihan seimbang dengan 3 wahana favorit keluarga.', wahanaIds: ['kereta-mini', 'bianglala', 'kolam-ombak'], harga: 79000 },
  { id: 'paket-mahal', nama: 'Paket Premium', tag: 'Premium', kelas: 'premium', desc: 'Paling lengkap, 3 wahana seru buat sehari penuh keseruan.', wahanaIds: ['kapal-karam', 'bumper-boat', 'flying-fox'], harga: 119000 }
];
const wById = id => WAHANA.find(w => w.id === id);
const pById = id => PAKET.find(p => p.id === id);
for (const p of PAKET) p.normal = p.wahanaIds.reduce((s, i) => s + wById(i).harga, 0);

/* ---------- util ---------- */
const rnd = n => crypto.randomBytes(n).toString('base64url');
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const code = n => Array.from(crypto.randomBytes(n), b => ALPHA[b % 32]).join('');
/* kode tiket berasal dari urutan pesanannya, bukan acakan: mesin mana pun yang menerbitkan tiket yang sama
   menghasilkan kode yang sama, jadi tiket pembeli tetap dikenali petugas di instance lain */
function tkCode(orderId, no) {
  let h = 2166136261 >>> 0;
  const s = 'pandatix:' + orderId + '#' + no;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0 }
  let c = '';
  for (let i = 0; i < 6; i++) { h = (Math.imul(h ^ (h >>> 13), 1274126177) >>> 0); c += ALPHA[h % 32] }
  return 'PT-' + c;
}
const wib = (d = Date.now()) => new Date(+d + 7 * 3600e3);
const dayKey = d => wib(d).toISOString().slice(0, 10);
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
const same = (a, b) => { a = Buffer.from(a); b = Buffer.from(b); return a.length === b.length && crypto.timingSafeEqual(a, b); };

/* ---------- database: Supabase ---------- */
const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Konfigurasi Supabase belum lengkap. Set SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY di environment hosting.');
}
let db = { users: [], petugas: [], orders: [], tickets: [], scans: [], sessions: {}, seq: {}, gone: {}, archive: [] };
let saveT = null, saveInFlight = Promise.resolve(), dbReady = false;
let sessT = null, sessInFlight = Promise.resolve();
const sessGone = new Set(), recGone = { orders: new Set(), tickets: new Set(), users: new Set() };
const sessRowUrl = () => `${SUPABASE_URL}/rest/v1/pandatix_state?id=eq.2`;
const stateUrl = () => `${SUPABASE_URL}/rest/v1/pandatix_state?id=eq.1`;
const sbHeaders = () => ({ 'apikey': SUPABASE_SERVICE_ROLE_KEY, 'Authorization': `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' });
/* ---------- pengaturan toko (baris 3): daftar rekening + gambar QRIS statis ---------- */
const cfgRowUrl = () => `${SUPABASE_URL}/rest/v1/pandatix_state?id=eq.3`;
let cfgQ = Promise.resolve(), cfgAt = 0;
async function cfgRead() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return;
  try {
    const r = await fetch(cfgRowUrl(), { headers: sbHeaders() });
    const rows = await r.json().catch(() => []);
    const d = (rows[0] && rows[0].data && rows[0].data.cfg) || null;
    if (d) cfg = { bankList: Array.isArray(d.bankList) ? d.bankList : [], qrisImg: d.qrisImg || null, waToko: String(d.waToko || '') };
    cfgAt = Date.now();
  } catch (e) { }
}
/* ditulis tunggu sampai selesai: halaman developer langsung membaca hasilnya setelah menyimpan */
function cfgWrite() {
  cfgAt = Date.now();
  cfgQ = cfgQ.then(async () => {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return;
    let rows = [];
    try { rows = await (await fetch(cfgRowUrl(), { headers: sbHeaders() })).json().catch(() => []) } catch (e) { }
    const job = rows.length
      ? { method: 'PATCH', url: cfgRowUrl(), body: JSON.stringify({ data: { cfg } }) }
      : { method: 'POST', url: `${SUPABASE_URL}/rest/v1/pandatix_state`, body: JSON.stringify({ id: 3, data: { cfg } }) };
    const w = await fetch(job.url, { method: job.method, headers: sbHeaders(), body: job.body });
    if (!w.ok) console.error('Gagal menyimpan pengaturan ke Supabase:', w.status, await w.text());
  }).catch(e => console.error('Gagal menyimpan pengaturan ke Supabase:', e.message));
  return cfgQ;
}
/* salinan proses lain harus melihat perubahan tanpa restart: baca ulang kalau cache sudah berumur */
async function cfgFresh(maxMs) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return;
  if (Date.now() - cfgAt < (maxMs || 5000)) return;
  await cfgRead();
}
function rekClean(list) {
  if (!Array.isArray(list)) throw err(400, 'Daftar rekening tidak valid.');
  const out = [];
  for (const r of list.slice(0, 12)) {
    const bank = String((r || {}).bank || '').trim().slice(0, 24);
    const no = String((r || {}).no || '').trim().replace(/[^0-9]/g, '').slice(0, 30);
    const nama = String((r || {}).nama || '').trim().slice(0, 40);
    /* baris yang benar-benar kosong cuma sisa kolom di form: dilewati; baris setengah isi tetap ditolak */
    if (!bank && !no && !nama) continue;
    if (!bank || !no || !nama) throw err(400, 'Setiap rekening butuh nama bank, nomor, dan atas nama.');
    out.push({ bank, no, nama });
  }
  return out;
}
/* ---------- WhatsApp: nomor pembeli + pengirim nota ----------
   nomor dinormalisasi sama seperti Jayanti: 08.. / 8.. / 62.. / +62.. semuanya jadi 62.. */
function waNorm(s) {
  let d = String(s || '').replace(/[^\d]/g, '').replace(/^0+/, '');
  if (!d) return '';
  if (d.startsWith('62')) d = d.slice(2);
  if (!/^8\d{7,12}$/.test(d)) return '';
  return '62' + d;
}
const waOn = () => !!(process.env.FONNTE_TOKEN || (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID));
/* alamat pengirim bisa diganti lewat env untuk uji; bawaannya milik penyedia aslinya */
const WA_FONNTE_URL = String(process.env.FONNTE_URL || 'https://api.fonnte.com/send').trim();
const WA_GRAPH_URL = String(process.env.WHATSAPP_GRAPH_URL || 'https://graph.facebook.com/v20.0').trim().replace(/\/+$/, '');
const rpIdr = n => 'Rp' + String(Math.max(0, Math.round(+n || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
function payWayLabel(o) {
  const ch = String((o.pay && o.pay.channel) || o.method || '');
  if (ch === CASH_CH) return 'Tunai di loket';
  if (ch === REK_CH) return 'Transfer rekening toko';
  if (ch === 'qris' || o.method === 'qris') return 'QRIS';
  if (o.pay && o.pay.va) return 'Virtual account ' + String(ch).toUpperCase();
  return 'Transfer bank';
}
/* tautan tiket milik pembeli: id + kunci kepemilikan, sama seperti yang dipakai halaman #/tiket.
   tk dipakai supaya satu tautan membuka satu tiket tertentu, tetap bisa dibuka dari perangkat lain */
function waTautanTiket(o, origin, tk) {
  const u = String(origin || '').replace(/\/+$/, '');
  if (!u) return '';
  return `${u}/#/tiket?id=${encodeURIComponent(o.id)}&key=${encodeURIComponent(o.key)}&code=${encodeURIComponent(o.code)}`
    + (tk ? '&tk=' + encodeURIComponent(tk) : '');
}
/* teks nota: judul tebal, isi pesanan, lalu satu baris + satu tautan untuk setiap tiket.
   pesanan rombongan besar diringkas supaya pesan tetap di bawah batas teks WhatsApp */
const WA_MAKS_TAUTAN = 20;
function waNotaTeks(o, tickets, origin) {
  const isi = o.items.slice(0, 6).map(i => `${i.qty}× ${i.name}`).join(', ')
    + (o.items.length > 6 ? `, +${o.items.length - 6} item lain` : '');
  const tt = tickets || [];
  const kepala = ['*E-TIKET PANDATIX — Wisata Lembah Pandawa*', 'Pembayaran Berhasil ✅', '',
    `Terima kasih, *${o.nama}*, atas pembayarannya. E-tiket sudah aktif dan siap digunakan.`, '',
    `- *No. Nota:* ${o.nota || o.code}`,
    `- *Kode Pesanan:* ${o.code}`,
    `- *Total Bayar:* ${rpIdr(o.total)} (${payWayLabel(o)})`,
    `- *Rincian:* ${isi}`, '', '*Akses E-Tiket Anda:*', ''];
  const ekor = ['_Instruksi: Buka tautan di atas (dapat diakses dari perangkat mana pun) dan tunjukkan kode QR kepada petugas di pintu masuk wahana. Selamat berwisata, dan ditunggu pemesanan tiket selanjutnya ya!_'];
  const baris = kepala.slice();
  for (const t of tt.slice(0, WA_MAKS_TAUTAN)) baris.push(`*Tiket ${t.no} — ${t.name}*`, waTautanTiket(o, origin, t.code), '');
  if (tt.length > WA_MAKS_TAUTAN) baris.push(`_Sisanya ${tt.length - WA_MAKS_TAUTAN} tiket ada di daftar tiket pesanan ini:_`, waTautanTiket(o, origin), '');
  baris.push(...ekor);
  const teks = baris.join('\n');
  /* batas teks WhatsApp 4096 karakter: kalau masih lewat, kirim versi ringkas dengan satu tautan daftar tiket */
  if (teks.length > 3900) return kepala.concat([waTautanTiket(o, origin), '', ...ekor]).join('\n');
  return teks;
}
function waAlertTeks(o, tickets, origin) {
  const isi = o.items.slice(0, 6).map(i => `${i.qty}× ${i.name}`).join(', ')
    + (o.items.length > 6 ? `, +${o.items.length - 6} item lain` : '');
  const u = String(origin || '').replace(/\/+$/, '');
  /* daftar tiket dipotong: pesanan besar tidak boleh melewati batas teks WhatsApp */
  const kt = tickets || [];
  return [
    '*PEMBAYARAN MASUK — PANDATIX*', '',
    `${o.nota || '-'} · ${o.nama}`,
    `WA pembeli: ${o.wa || 'tidak diisi'}`,
    `${rpIdr(o.total)} · ${payWayLabel(o)}`, '',
    `Isi: ${isi}`,
    `Tiket: ${kt.length ? (kt.slice(0, WA_MAKS_TAUTAN).map(t => t.code).join(', ') + (kt.length > WA_MAKS_TAUTAN ? ` +${kt.length - WA_MAKS_TAUTAN} lainnya` : '')) : '-'}`, '',
    u ? `Cek di panel: ${u}/admin (cari ${o.code})` : `Cari ${o.code} di panel admin.`
  ].join('\n');
}
/* tautan sesi pembayaran: pembeli yang browsernya tidak menyimpan sesi tetap bisa membuka layar bayar
   dan statusnya. halaman #/tunggu mengambil ulang pesanan dari server, jadi statusnya mengikuti keadaan asli */
function waTautanSesi(o, origin) {
  const u = String(origin || '').replace(/\/+$/, '');
  if (!u) return '';
  return `${u}/#/tunggu?id=${encodeURIComponent(o.id)}&key=${encodeURIComponent(o.key)}&code=${encodeURIComponent(o.code)}`;
}
/* gambar QR tiket: kodenya sama yang dipindai di pintu masuk, dibuat server supaya bisa dikirim sebagai foto */
const QR_CACHE = new Map();
async function qrPng(text) {
  const hit = QR_CACHE.get(text); if (hit) return hit;
  let QR = null;
  try { QR = require('qrcode') } catch (e) { return null }
  try {
    const buf = await QR.toBuffer(String(text), { margin: 1, width: 420, errorCorrectionLevel: 'M' });
    if (QR_CACHE.size > 80) QR_CACHE.clear();
    QR_CACHE.set(text, buf);
    return buf;
  } catch (e) { return null }
}
function waQrUrl(o, t, origin) {
  const u = String(origin || '').replace(/\/+$/, '');
  if (!u) return '';
  return `${u}/api/qr/${encodeURIComponent(t.code)}?key=${encodeURIComponent(o.key)}`;
}
const WA_MAKS_FOTO = 3;
function waSesiTeks(o, origin) {
  const sesi = waTautanSesi(o, origin);
  return ['*PANDATIX — Wisata Lembah Pandawa*', 'Menunggu Pembayaran ⏳', '',
    `Halo *${o.nama}*, terima kasih telah melakukan pemesanan. Pembayarannya ditunggu segera yaa agar pesanan dapat langsung diproses. Silakan selesaikan pembayaran sesuai rincian berikut:`, '',
    `- *Kode Pesanan:* ${o.code}`,
    `- *Total Tagihan:* ${rpIdr(o.total)}`,
    `- *Metode:* ${payWayLabel(o)}`, '',
    '*Tautan Pembayaran:*', sesi, '',
    '_Catatan: Tautan ini dapat diakses kembali dari perangkat mana pun. Status pembayaran akan diperbarui secara otomatis setelah transaksi berhasil, dan e-tiket akan langsung dikirimkan ke nomor WhatsApp ini._'
  ].join('\n').slice(0, 3500);
}
async function waKirimSesi(o, origin) {
  const hn = () => ordNow(o);
  try {
    if (!waOn()) { hn().waSesi = 'tanpa-token'; return }
    if (!o.wa || !waTautanSesi(o, origin)) { hn().waSesi = o.wa ? 'tanpa-origin' : 'kosong'; return }
    await waKirim(o.wa, waSesiTeks(o, origin), '', 2600);
    hn().waSesi = 'ok'; save();
  } catch (e) {
    hn().waSesi = 'gagal'; save();
    console.error('[pandatix] Gagal mengirim tautan bayar:', e && e.message);
  }
}
async function waKirim(no, teks, att, ms) {
  if (!no) throw new Error('Nomor tujuan kosong');
  if (process.env.FONNTE_TOKEN) {
    const badan = { target: no, message: teks, delay: '1' };
    if (att) badan.url = att;
    const res = await fetch(WA_FONNTE_URL, {
      method: 'POST',
      headers: { Authorization: String(process.env.FONNTE_TOKEN), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(badan),
      signal: AbortSignal.timeout(ms || 6000),
    });
    if (!res.ok) throw new Error(`Fonnte ${res.status}`);
    const j = await res.json().catch(() => null);
    if (j && j.status === false) throw new Error(j.reason || 'Fonnte menolak pesan');
    return 'fonnte';
  }
    if (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID) {
      const msg = att
        ? { type: 'image', image: { link: att, caption: teks } }
        : { type: 'text', text: { preview_url: true, body: teks } };
      const res = await fetch(`${WA_GRAPH_URL}/${encodeURIComponent(process.env.WHATSAPP_PHONE_NUMBER_ID)}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: no, ...msg }),
        signal: AbortSignal.timeout(ms || 6000),
      });
    if (!res.ok) throw new Error(`WhatsApp Cloud API ${res.status}`);
    return 'cloud';
  }
  throw new Error('Token WhatsApp belum diisi');
}
/* status WhatsApp disimpan ke objek pesanan yang sedang dipakai: salinan lama bisa tertukar saat state disatukan */
function ordNow(o) { return db.orders.find(x => x && x.id === o.id) || o }
/* nota dikirim setelah tiket terbit; kegagalan WhatsApp tidak boleh mengganggu pembayaran */
async function waKirimNota(o, origin) {
  try {
    if (!origin) origin = /^[\w.-]+:\d+$|^localhost|^127\./.test(String(o.host || '')) ? `http://${o.host}` : o.host ? `https://${o.host}` : '';
    if (!o.wa) { ordNow(o).waStat = 'kosong'; return { terkirim: false, alasan: 'Nomor WhatsApp tidak diisi.' } }
    if (!waOn()) { ordNow(o).waStat = 'tanpa-token'; return { terkirim: false, alasan: 'Token WhatsApp belum diisi.' } }
    const tickets = ordTickets(o);
    let err1 = null;
    const mulai = Date.now();
    try { await waKirim(o.wa, waNotaTeks(o, tickets, origin)); } catch (e) { err1 = e }
    /* function hosting punya plafun waktu: alarm ke toko dilewati kalau pengiriman nota sudah lama berjalan */
    if (cfg.waToko && cfg.waToko !== o.wa && Date.now() - mulai < 4500) {
      try { await waKirim(cfg.waToko, waAlertTeks(o, tickets, origin)) } catch (e) { err1 = err1 || e }
    }
    /* foto QR per tiket dikirim terakhir: paket WhatsApp yang menolak lampiran tidak boleh membuat nota teks hilang */
    let imgErr = null;
    for (const t of tickets.slice(0, WA_MAKS_FOTO)) {
      if (Date.now() - mulai > 9000) { imgErr = imgErr || 'waktu pengiriman habis'; break }
      const url = waQrUrl(o, t, origin);
      if (!url || !(await qrPng(t.code))) { imgErr = imgErr || 'gambar QR tidak tersedia'; break }
      const teks = `*QR TIKET ${t.no} — ${t.name}*\nKode: ${t.code}\nBuka tiket: ${waTautanTiket(o, origin, t.code)}`;
      try { await waKirim(o.wa, teks, url, 4000) } catch (e) { imgErr = e.message; break }
    }
    const hn = ordNow(o);
    hn.waQr = imgErr ? 'gagal' : 'ok';
    hn.waStat = err1 ? 'gagal' : 'ok'; hn.waAt = Date.now();
    if (err1) console.error('[pandatix] Gagal mengirim nota WhatsApp:', err1.message);
    return { terkirim: !err1, alasan: err1 ? err1.message : undefined };
  } catch (e) {
    console.error('[pandatix] Pengirim nota WhatsApp error:', e);
    const hn = ordNow(o);
    hn.waStat = 'gagal'; hn.waAt = Date.now();
    return { terkirim: false, alasan: 'Gagal mengirim nota.' };
  }
}
function waInput(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  const n = waNorm(s);
  if (!n) throw err(400, 'Nomor WhatsApp tidak valid, contoh 081234567890.');
  return n;
}
async function loadDatabase() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error('SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib diatur.');
  const r = await fetch(`${SUPABASE_URL}/rest/v1/pandatix_state?select=data&id=eq.1`, { headers: sbHeaders() });
  if (!r.ok) throw new Error(`Gagal membaca database Supabase (${r.status}): ${await r.text()}`);
  const rows = await r.json();
  if (rows.length) {
    db = Object.assign(db, rows[0].data || {});
    for (const key of ['orders', 'tickets', 'users']) for (const id of ((db.gone || {})[key] || []).slice(-4000)) recGone[key].add(id);
  } else {
    const create = await fetch(`${SUPABASE_URL}/rest/v1/pandatix_state`, { method: 'POST', headers: { ...sbHeaders(), 'Prefer': 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ id: 1, data: db }) });
    if (!create.ok) throw new Error(`Gagal membuat state Supabase (${create.status}): ${await create.text()}`);
  }
  db.sessions = await readSessions();
  await cfgRead();
  TEST_ON = !!db.gwTest;
  dbReady = true;
  await migratePetugas();
}
/* sesi login disimpan di baris sendiri (id=2) supaya tidak ikut tertimpa tulis state dari instance lain */
async function readSessions() {
  try {
    const r = await fetch(sessRowUrl(), { headers: sbHeaders() });
    const rows = await r.json().catch(() => []);
    const s = (rows[0] && rows[0].data && rows[0].data.sessions) || {};
    const now = Date.now(), out = {};
    for (const k of Object.keys(s)) if (s[k] && s[k].exp > now) out[k] = s[k];
    return out;
  } catch (e) { return {} }
}
function sessFlush() {
  sessInFlight = sessInFlight.then(async () => {
    const now = Date.now();
    let rows = [];
    try {
      const g = await fetch(sessRowUrl(), { headers: sbHeaders() });
      rows = await g.json().catch(() => []);
    } catch (e) { }
    const remote = (rows[0] && rows[0].data && rows[0].data.sessions) || {};
    const merged = {};
    const put = (k, s) => { if (s && s.exp > now && !sessGone.has(k)) merged[k] = s };
    for (const k of Object.keys(remote)) put(k, remote[k]);
    for (const k of Object.keys(db.sessions)) put(k, db.sessions[k]);
    db.sessions = merged;
    const job = rows.length
      ? { method: 'PATCH', url: sessRowUrl(), body: JSON.stringify({ data: { sessions: merged } }) }
      : { method: 'POST', url: `${SUPABASE_URL}/rest/v1/pandatix_state`, body: JSON.stringify({ id: 2, data: { sessions: merged } }) };
    const w = await fetch(job.url, { method: job.method, headers: sbHeaders(), body: job.body });
    if (!w.ok) console.error('Gagal menyimpan sesi ke Supabase:', w.status, await w.text());
    sessGone.clear();
  }).catch(e => console.error('Gagal menyimpan sesi ke Supabase:', e.message));
}
function sessPersist() {
  if (!dbReady) return;
  if (sessT) clearTimeout(sessT);
  sessT = setTimeout(() => { sessT = null; sessFlush() }, 120);
}
/* sesi staf berlaku sebulan dan diperpanjang diam-diam setiap dipakai: tidak ada lagi logout sendiri
   di tengah kerja hanya karena batas waktu lama (12 jam) habis */
const SES_TTL = 30 * 24 * 3600e3, SES_RENEW = 7 * 24 * 3600e3;
/* ---------- sesi tanpa penyimpanan ----------
   Cookie sesi sekarang berupa token bertanda tangan (HMAC): berisi id akun, masa berlaku, dan sidik jari sandi.
   Instance mana pun bisa memeriksanya sendiri, tanpa membaca/menulis baris sesi di Supabase, jadi tidak ada lagi
   sesi yang hilang karena dua instance menulis bersamaan atau karena Supabase sedang lambat.
   Kunci tanda tangan diturunkan dari SESSION_SECRET kalau ada, kalau tidak dari SUPABASE_SERVICE_ROLE_KEY (sudah ada di hosting). */
const SESS_KEY = crypto.createHash('sha256').update('pandatix-session-v1|' + (process.env.SESSION_SECRET || SUPABASE_SERVICE_ROLE_KEY || '')).digest();
const b64u = b => Buffer.from(b).toString('base64url');
const tokSig = body => crypto.createHmac('sha256', SESS_KEY).update(body).digest('base64url');
/* sidik jari sandi: ganti sandi = semua token lama akun itu otomatis tidak berlaku */
const pwPrint = u => crypto.createHash('sha256').update(String(u.pass) + '|' + String(u.salt)).digest('base64url').slice(0, 10);
const mkTok = (u, exp) => { const body = b64u(JSON.stringify({ uid: u.id, exp: exp || Date.now() + SES_TTL, pv: pwPrint(u) })); return body + '.' + tokSig(body); };
function verifyTok(v) {
  v = String(v || ''); const i = v.indexOf('.'); if (i < 1 || v.length > 400) return null;
  const body = v.slice(0, i), sig = v.slice(i + 1);
  try {
    if (!same(sig, tokSig(body))) return null;
    const t = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return t && t.uid && t.exp > Date.now() ? t : null;
  } catch (e) { return null }
}
const isTok = v => String(v || '').includes('.');
/* akun pemilik token / sesi lama; null kalau tidak sah, nonaktif, atau sandinya sudah diganti */
function userOfSid(sid) {
  if (!sid) return null;
  if (isTok(sid)) { const t = verifyTok(sid); const u = t && db.users.find(x => x.id === t.uid); return u && u.active && t.pv === pwPrint(u) ? u : null }
  const s = db.sessions[sid]; if (!s || s.exp < Date.now()) return null;
  const u = db.users.find(x => x.id === s.uid); return u && u.active ? u : null;
}
/* sesi lama (sebelum token) tetap dikenali supaya tidak ada yang tiba-tiba keluar; dipindahkan ke token saat dipakai */
const sesDel = sid => { if (!sid || isTok(sid)) return; delete db.sessions[sid]; sessGone.add(sid); sessPersist(); };
/* bila cookie sesi tidak dikenal, baca baris sesi sekali: instance lain (Vercel bikin banyak salinan proses) */
let sessReadQ = null;
const sessReadFor = new Map();
const tokMiss = new Map();
async function sessTouch(req) {
  const ck = cookies(req);
  const now = Date.now();
  const ids = Object.keys(ck).filter(k => k === 'ptx' || /^ptx_(r|u)_/.test(k)).map(k => ck[k]).filter(Boolean);
  /* token sah tapi akunnya belum ada di instance ini (akun baru dibuat di instance lain): baca state sekali, bukan melempar ke login */
  const fresh = ids.filter(isTok).map(verifyTok).filter(t => t && !db.users.some(x => x.id === t.uid) && now - (tokMiss.get(t.uid) || 0) > 1500);
  if (fresh.length) { for (const t of fresh) tokMiss.set(t.uid, now); if (tokMiss.size > 300) tokMiss.clear(); await readState(true) }
  const unknown = ids.filter(id => !isTok(id))
    .filter(id => !db.sessions[id] && now - (sessReadFor.get(id) || 0) > 1500);
  /* sid asing WAJIB memicu pembacaan penyimpanan: kalau dilewatkan, instance yang baru bangun
     membuat layar staf melempar ke login padahal orangnya masih punya sesi sah */
  if (!unknown.length) { if (sessReadQ) await sessReadQ; return }
  for (const id of unknown) sessReadFor.set(id, now);
  if (sessReadFor.size > 600) for (const [k, v] of sessReadFor) if (now - v > 6e5) sessReadFor.delete(k);
  if (sessReadQ) { await sessReadQ; if (unknown.every(id => db.sessions[id])) return }
  await (sessReadQ = (async () => {
    try {
      const g = await fetch(sessRowUrl(), { headers: sbHeaders() });
      const rows = await g.json().catch(() => []);
      const remote = (rows[0] && rows[0].data && rows[0].data.sessions) || {};
      const t = Date.now();
      for (const k of Object.keys(remote)) if (remote[k] && remote[k].exp > t && !sessGone.has(k)) db.sessions[k] = remote[k];
    } catch (e) { }
    sessReadQ = null;
  })());
}
const dropRec = (key, item) => {
  if (!item) return;
  const g = recGone[key]; if (g.size > 5000) g.clear();
  const id = key === 'tickets' ? item.code : item.id;
  g.add(id);
  /* tanda hapus ikut tersimpan: instance lain tidak boleh menghidupkan lagi pesanan atau tiket yang sudah dibuang */
  const gone = db.gone = db.gone && typeof db.gone === 'object' ? db.gone : {};
  const arr = Array.isArray(gone[key]) ? gone[key] : (gone[key] = []);
  if (!arr.includes(id)) { arr.push(id); if (arr.length > 4000) arr.splice(0, arr.length - 4000) }
};
const ST_RANK = { pending: 1, expired: 2, failed: 2, cancelled: 2, confirmed: 3, refunded: 4 };
/* identitas tiket = urutannya di dalam pesanan, bukan kode acaknya: dua instance yang mengkonfirmasi
   pesanan yang sama menerbitkan kode berbeda tapi slotnya sama, jadi akhirnya tetap satu tiket per kursi */
const tkSlot = t => (t && t.orderId && t.no ? t.orderId + '#' + t.no : (t || {}).code);
/* instance yang lebih dulu menandai lunas tidak boleh dikalahkan salinan basi dari instance lain */
function pickAhead(key, remote, local) {
  if (!remote) return local;
  if (!local) return remote;
  if (key === 'orders' && remote.status !== local.status) {
    if ((ST_RANK[remote.status] || 0) > (ST_RANK[local.status] || 0)) return remote;
  }
  if (key === 'tickets' && !!remote.used !== !!local.used) return remote.used ? remote : local;
  /* akun: salinan yang diubah belakangan menang (ganti sandi / nonaktifkan di instance lain harus berlaku di mana-mana) */
  if (key === 'users' && (remote.upd || 0) > (local.upd || 0)) return remote;
  return local;
}
/* gabungan dua salinan state: data tambahan dari instance lain tetap ada, hasil lokal yang menang */
function mergeState(local, remote) {
  const out = Object.assign({}, remote, local);
  /* tanda hapus digabung dulu supaya rekaman yang sudah dibuang tidak kembali dari salinan instance lain */
  const gone = {};
  for (const key of ['orders', 'tickets', 'users']) {
    const ids = [...(((local || {}).gone || {})[key] || []), ...(((remote || {}).gone || {})[key] || [])];
    if (ids.length) { gone[key] = [...new Set(ids)].slice(-4000); for (const id of gone[key]) recGone[key].add(id) }
  }
  out.gone = gone;
  for (const key of ['orders', 'tickets', 'users', 'petugas']) {
    if (!Array.isArray(local[key]) && !Array.isArray(remote[key])) continue;
    const idk = key === 'tickets' ? 'code' : 'id';
    const gone = recGone[key];
    /* identitas tiket sudah ditetapkan di tkSlot: kode acaknya boleh beda antar mesin, slotnya tidak */
    const slot = key === 'tickets' ? tkSlot : (x => x[idk]);
    const map = new Map();
    for (const x of remote[key] || []) if (x && !(gone && gone.has(x[idk]))) map.set(slot(x), x);
    for (const x of local[key] || []) {
      if (!x || (gone && gone.has(x[idk]))) continue;
      const prev = map.get(slot(x));
      /* pemakaian tiket digabung, bukan dipilih: satu tiket tidak boleh masuk dua kali lewat instance berbeda */
      if (prev && key === 'tickets') {
        /* kodenya terikat rumus pesanan, jadi salinan dengan kode lain (hasil tempelan) tidak pernah menang
           hanya kalau keduanya sama-sama sah/sama-sama tidak, urutan huruf dipakai sebagai pemutus */
        const sah = t => t.code === tkCode(t.orderId, t.no);
        const keep = sah(prev) !== sah(x) ? (sah(prev) ? prev : x) : (String(prev.code) <= String(x.code) ? prev : x);
        const alt = keep === prev ? x : prev;
        map.set(slot(x), Object.assign({}, alt, keep, { usage: Object.assign({}, alt.usage || {}, keep.usage || {}) }));
      }
      else map.set(slot(x), pickAhead(key, prev, x));
    }
    out[key] = [...map.values()];
  }
  if (Array.isArray(remote.scans) || Array.isArray(local.scans)) {
    const seen = new Set(); const all = [];
    for (const s of [...(remote.scans || []), ...(local.scans || [])]) {
      const k = String(s.petugasId || '') + '|' + (s.at || '') + '|' + String(s.ticket || s.code || '');
      if (seen.has(k)) continue;
      seen.add(k); all.push(s);
    }
    all.sort((a, b) => (a.at || 0) - (b.at || 0));
    out.scans = all.slice(-20000);
  }
  const seq = Object.assign({}, remote.seq || {}, local.seq || {});
  for (const k of Object.keys(remote.seq || {})) seq[k] = Math.max(+remote.seq[k] || 0, +local.seq[k] || 0);
  out.seq = seq;
  return out;
}
const snapLocal = () => { const s = JSON.parse(JSON.stringify(db)); delete s.sessions; return s };
function queueWrite() {
  saveInFlight = saveInFlight.then(async () => {
    let remote = null;
    try {
      const g = await fetch(stateUrl(), { headers: sbHeaders() });
      const rows = await g.json();
      remote = rows[0] && rows[0].data;
    } catch (e) { }
    /* potret diambil setelah baca: antrean tulis yang tertunda tidak boleh menimpa status yang baru masuk */
    const local = snapLocal();
    const data = remote ? mergeState(local, remote) : local;
    for (const key of ['orders', 'tickets', 'users', 'petugas', 'scans', 'seq']) if (data[key]) db[key] = data[key];
    const r = await fetch(stateUrl(), { method: 'PATCH', headers: sbHeaders(), body: JSON.stringify({ data }) });
    if (!r.ok) console.error('Gagal menyimpan data ke Supabase:', r.status, await r.text());
  }).catch(e => console.error('Gagal menyimpan data ke Supabase:', e.message));
}
function save() {
  if (!dbReady) return;
  if (saveT) clearTimeout(saveT);
  saveT = setTimeout(() => { saveT = null; queueWrite() }, 150);
}
/* objek lokal dipertahankan identitasnya: handler yang masih memegang pesanan tidak jadi yatim */
function foldState(remote) {
  const merged = mergeState(snapLocal(), remote);
  let kotor = false;
  for (const key of ['orders', 'tickets', 'users', 'petugas']) {
    if (!Array.isArray(merged[key])) continue;
    const idk = key === 'tickets' ? 'code' : 'id';
    const idf = key === 'tickets' ? tkSlot : (x => x.id);
    const seen = new Set();
    for (const x of (db[key] || []).concat(remote[key] || [])) if (x) seen.add(x[idk]);
    if (seen.size > merged[key].length) kotor = true;
    const keep = new Map((db[key] || []).map(x => [idf(x), x]));
    const slot = new Set();
    const out = [];
    for (const x of merged[key]) {
      const s = idf(x);
      /* satu slot tiket cuma satu baris: baris kembar hasil tempelan tidak boleh menggantikan tiket asli */
      if (key === 'tickets' && slot.has(s)) continue;
      const cur = keep.get(s);
      if (cur && cur !== x) {
        const kod = cur.code;
        Object.assign(cur, x);
        /* kode tiket dicetak ke pembeli: salinan lain tidak boleh menggantinya */
        if (kod) cur.code = kod;
        slot.add(s); out.push(cur); continue
      }
      slot.add(s); out.push(x);
    }
    db[key] = out;
  }
  db.scans = merged.scans;
  db.seq = merged.seq;
  /* baris data masih menyimpan rekaman yang sudah dibuang (tiket kembar, pesanan hasil bersih-bersih) — tulis ulang supaya ikut bersih */
  if (kotor) save();
}
let stateReadAt = 0, stateReadQ = null;
function readState(force) {
  if (!dbReady) return Promise.resolve();
  if (stateReadQ) return stateReadQ;
  if (!force && Date.now() - stateReadAt < 300) return Promise.resolve();
  stateReadAt = Date.now();
  stateReadQ = saveInFlight.then(async () => {
    try {
      const g = await fetch(stateUrl(), { headers: sbHeaders() });
      const rows = await g.json().catch(() => []);
      if (rows[0] && rows[0].data) foldState(rows[0].data);
    } catch (e) { }
  }).catch(() => { }).then(() => { stateReadQ = null });
  return stateReadQ;
}
function addUser(role, username, name, password, extra = {}) {
  const salt = rnd(8);
  const u = { id: rnd(6), role, username, name, salt, pass: hash(password, salt), active: true, createdAt: Date.now(), ...extra };
  db.users.push(u);
  save();
  return u;
}

async function migratePetugas() {
  if (db.petugasMigrated) return;
  if (Array.isArray(db.petugas) && db.petugas.length) {
    for (const p of db.petugas) {
      if (!db.users.some(u => u.id === p.id || u.username === p.id)) {
        const cleanName = (p.name || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
        const cleanId = (p.id || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4);
        let un = ('petugas_' + (cleanName || 'user') + '_' + (cleanId || '1')).replace(/_+/g, '_');
        let counter = 1;
        while (db.users.some(u => u.username === un)) {
          un = 'petugas_' + counter++;
        }
        const salt = rnd(8);
        db.users.push({
          id: p.id,
          role: 'petugas',
          username: un,
          name: p.name || 'Petugas Wahana',
          salt,
          pass: hash('petugas123', salt),
          wahanaId: p.wahanaId || '',
          active: p.active !== false,
          createdAt: p.createdAt || Date.now()
        });
      }
    }
  }
  db.petugas = [];
  db.petugasMigrated = true;
  await flushSave();
}

async function flushSave() {
  /* selalu tulis: handler yang mengubah akun (ganti sandi, nonaktifkan) memanggil flushSave tanpa save() dulu,
     dan dulu itu berarti perubahannya tidak pernah sampai ke Supabase, hanya hidup di memori satu instance */
  if (saveT) { clearTimeout(saveT); saveT = null }
  if (dbReady) queueWrite();
  if (sessT) { clearTimeout(sessT); sessT = null; sessFlush() }
  await saveInFlight;
  await sessInFlight;
}
/* ---------- realtime (SSE) ---------- */
const clients = new Set(); // {res, kind, roles, orderId, petugasId}
function sse(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 1000\n\n');
}
function emit(filter, event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) { if (!filter(c)) continue; try { c.res.write(msg) } catch (e) { clients.delete(c) } }
}
setInterval(() => { for (const c of clients) try { c.res.write('event: ping\ndata: 1\n\n') } catch (e) { clients.delete(c) } }, 15000);

/* ---------- domain ---------- */
function nextSeq(name) { db.seq[name] = (db.seq[name] || 0) + 1; return db.seq[name]; }
function expireOrders() {
  const now = Date.now();
  for (const o of db.orders) if (o.status === 'pending' && now - o.createdAt > PENDING_TTL) o.status = 'expired';
}
function ordTickets(o) { return db.tickets.filter(t => t.orderId === o.id && tkSah(t)); }
/* satu slot tiket cuma boleh punya satu kode: baris ganda yang kodenya tidak cocok dengan pesanannya
   diabaikan di semua layar (scan, loket, dompet) tanpa menunggu barisnya dirapikan */
function tkSah(t) {
  return t.code === tkCode(t.orderId, t.no) || !db.tickets.some(x => x !== t && x.orderId === t.orderId && x.no === t.no && x.code === tkCode(x.orderId, x.no));
}
function pubTicket(t) {
  return {
    code: t.code, no: t.no, total: t.total, type: t.type, refId: t.refId, name: t.name, price: t.price, validDate: t.validDate,
    rides: t.rides.filter(id => wById(id)).map(id => ({ id, nama: wById(id).nama, used: (t.usage || {})[id] ? t.usage[id].at : null }))
  };
}
function pubOrder(o, withTickets = true, staff = false) {
  const r = {
    id: o.id, code: o.code, nota: o.nota, nama: o.nama, method: o.method, items: o.items, subtotal: o.subtotal, fee: o.fee, total: o.total,
    status: o.status, createdAt: o.createdAt, confirmedAt: o.confirmedAt || null, confirmedByName: o.confirmedByName || null
  };
  if (o.pay) r.pay = { channel: o.pay.channel || o.method, status: o.pay.status || null, type: o.pay.type || null, va: o.pay.va || null, qr: o.pay.qr || null, rek: o.pay.rek || null, fraud: o.pay.fraud || null, at: o.pay.at || null, flag: o.pay.flag || null, provider: o.pay.provider || (o.pay.token ? 'midtrans' : null), sandbox: o.pay.sandbox || null, err: staff ? (o.pay.err || null) : null };
  /* status pengiriman saja yang boleh dibaca pembeli; nomornya cuma untuk layar staf */
  r.waStat = o.waStat || null;
  if (staff) { r.wa = o.wa || null; r.waAt = o.waAt || null }
  if (withTickets && o.status === 'confirmed') r.tickets = ordTickets(o).map(pubTicket);
  if (withTickets && o.pay) { r.pay = r.pay || {}; r.pay.token = o.pay.token || null; r.pay.link = o.pay.link || null }
  return r;
}
function titleCaseName(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').slice(0, 60).toLowerCase()
    .replace(/(^|\s)\S/g, ch => ch.toUpperCase());
}
function createOrder(body, host) {
  const nama = titleCaseName(body.nama);
  if (nama.length < 2) throw err(400, 'Nama lengkap wajib diisi.');
  const wa = waInput(body.wa);
  if (!wa) throw err(400, 'Nomor WhatsApp wajib diisi supaya nota bisa dikirim.');
  const channel = String(body.channel || '').trim().toLowerCase();
  const known = TP_CH[channel] || XE_CH[channel] || TEST_CH[channel];
  if (channel !== CASH_CH && !chAccept(channel)) throw err(400, (known || xeBroken.has(channel)) ? 'Metode ini sedang tidak tersedia, pilih yang lain ya.' : 'Pilih metode pembayaran.');
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 20) throw err(400, 'Keranjang kosong.');
  const items = [];
  for (const it of body.items) {
    const qty = Math.floor(+it.qty);
    if (!(qty >= 1 && qty <= QTY_MAX)) throw err(400, 'Jumlah tiket tidak valid.');
    const ref = it.type === 'paket' ? pById(it.id) : wById(it.id);
    if (!ref) throw err(400, 'Item tidak ditemukan.');
    const ex = items.find(x => x.refId === ref.id);
    if (ex) ex.qty = Math.min(QTY_MAX, ex.qty + qty);
    else items.push({ type: it.type === 'paket' ? 'paket' : 'wahana', refId: ref.id, name: ref.nama, price: ref.harga, qty });
  }
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  let c; do { const n = String(Math.floor(Math.random() * 1e8)).padStart(8, '0'); c = `PTX-${n.slice(0, 4)}-${n.slice(4)}` } while (db.orders.some(o => o.code === c));
  const o = {
    id: rnd(9), key: rnd(18), code: c, nama, wa, host: String(host || '').slice(0, 120),
    method: famOf(channel), items, subtotal, fee: ADMIN_FEE, total: subtotal + ADMIN_FEE,
    status: 'pending', createdAt: Date.now(),
    /* transfer ke rekening toko menyimpan salinan daftar rekening saat itu: instruksi tidak berubah di tengah jalan */
    pay: channel === CASH_CH ? { channel, provider: null }
      : channel === REK_CH ? { channel, provider: null, rek: cfg.bankList.slice() }
        : { channel, provider: gateNow() }
  };
  db.orders.push(o); save();
  return o;
}
function normCode(s) {
  s = String(s || '').trim();
  try { const u = new URL(s); s = u.searchParams.get('order') || s; } catch (e) { }
  return s.toUpperCase().replace(/\s+/g, '');
}
async function findOrderByCode(c, force) {
  c = normCode(c);
  let o = db.orders.find(x => x.code === c);
  /* pesanan bisa dibuat di salinan proses lain, jadi cari di baris data sebelum menyerah */
  if (!o && dbReady) { await readState(force); o = db.orders.find(x => x.code === c) }
  return o;
}
async function findOrderById(id) {
  let o = db.orders.find(x => x.id === id);
  if (!o && dbReady) { await readState(); o = db.orders.find(x => x.id === id) }
  return o;
}
async function findTicket(pred) {
  const p = x => pred(x) && tkSah(x);
  let t = db.tickets.find(p);
  if (!t && dbReady) { await readState(); t = db.tickets.find(p) }
  return t;
}
/* uang yang terbukti masuk dari gerbang selalu menagih ulang pesanan yang tadinya kedaluwarsa atau dibatalkan
   pembelinya: pembayarannya nyata, jadi tiketnya tidak boleh hilang cuma karena layar ditutup */
const reviveForPay = o => {
  if (o.status !== 'expired' && o.status !== 'cancelled') return false;
  o.status = 'pending';
  /* umur pesanan dihitung ulang supaya sapuan kedaluwarsa tidak langsung membatalkannya lagi */
  o.createdAt = Date.now();
  return true;
};
async function confirmOrder(o, user, revived) {
  expireOrders();
  /* baca ulang dari baris data bisa mengganti objek pesanan di tengah proses; yang dipegang handler bisa jadi sudah usang.
     kecuali uangnya memang sudah terbukti: baris lama yang masih berbatal/kedaluwarsa tidak boleh menimpa pesanan yang baru dihidupkan */
  const live = db.orders.find(x => x.id === o.id);
  if (live && live !== o && !(revived && ['expired', 'cancelled'].includes(live.status)) && (ST_RANK[live.status] || 0) >= (ST_RANK[o.status] || 0)) Object.assign(o, live);
  if (o.status === 'confirmed') throw err(409, 'Pesanan ini sudah dikonfirmasi sebelumnya.');
  if (o.status !== 'pending' && o.status !== 'failed') throw err(410, 'Pesanan sudah tidak aktif (kedaluwarsa atau dibatalkan), buat pesanan baru ya.');
  const total = o.items.reduce((s, i) => s + i.qty, 0);
  /* tiket yang sudah terbit untuk pesanan ini dihitung dulu supaya konfirmasi ganda tidak pernah menambah tiket */
  const sudah = ordTickets(o).length;
  if (sudah >= total) throw err(409, 'Pesanan ini sudah dikonfirmasi sebelumnya.');
  const now = Date.now(), d = wib(now);
  o.status = 'confirmed'; o.confirmedAt = now; o.confirmedBy = user.id; o.confirmedByName = user.name;
  /* uang yang masuk lewat kunci sandbox gerbang bukan uang nyata: ditandai supaya staf tidak salah baca laporan */
  if (GW_IDS.includes(user.id)) o.pay = Object.assign(o.pay || {}, { sandbox: !liveMode(ordGate(o)) });
  o.nota = 'PTX' + d.toISOString().slice(2, 10).replace(/-/g, '') + String(nextSeq('nota-' + dayKey(now))).padStart(3, '0');
  let no = sudah;
  for (const it of o.items) {
    const rides = it.type === 'paket' ? pById(it.refId).wahanaIds.slice() : [it.refId];
    for (let k = 0; k < it.qty; k++) {
      if (++no <= sudah) continue;
      let c = tkCode(o.id, no);
      /* tabrakan kode dengan pesanan lain (sangat jarang): baru pakai acakan */
      if (db.tickets.some(t => t.code === c && t.orderId !== o.id)) { do { c = 'PT-' + code(6) } while (db.tickets.some(t => t.code === c)) }
      db.tickets.push({ code: c, orderId: o.id, no, total, type: it.type, refId: it.refId, name: it.name, price: it.price, rides, usage: {}, validDate: dayKey(now) });
    }
  }
  save();
  emit(c => c.kind === 'staff', 'order', { id: o.id });
  emit(c => c.kind === 'order' && c.orderId === o.id, 'order', pubOrder(o));
  /* nota dikirim ke WhatsApp pembeli setelah tiket terbit dan ditunggu: di fungsi serverless proses bisa
     dibekukan begitu respons keluar, jadi kiriman yang tidak ditunggu berisiko hilang. hasilnya baru disimpan */
  await waKirimNota(o);
  save();
  emit(c => c.kind === 'staff', 'order', { id: o.id });
  emit(c => c.kind === 'order' && c.orderId === o.id, 'order', pubOrder(o));
  return o;
}
/* ---------- gateway: charge + notifikasi ---------- */
/* gerbang menolak: pesanan jangan hilang — biarkan status gagal supaya bisa dicoba lagi atau ganti metode */
function markPayFail(o, e) {
  o.status = 'failed';
  o.pay = o.pay || { channel: o.method };
  o.pay.err = String((e && (e.gw || e.message)) || 'gateway menolak').slice(0, 300);
  o.pay.status = 'failed'; o.pay.at = Date.now();
  save();
  emit(c => c.kind === 'staff', 'order', { id: o.id });
}
function payDead(o, st) {
  /* gerbang melapor pembayaran mati: simpan alasannya supaya staf tahu kenapa, pembeli tidak perlu tahu */
  o.pay = o.pay || { channel: o.method };
  o.pay.err = 'Gerbang melaporkan pembayaran ' + st + '.'; o.pay.at = Date.now();
}
const snapTime = ms => new Date(+ms + 7 * 3600e3).toISOString().slice(0, 19).replace('T', ' ') + ' +0700';
/* gerbang yang sedang padat bukan kegagalan: pembeli perlu tahu cukup menunggu sebentar */
const payFailMsg = st => st === 429 ? 'Lalu lintas pembayaran sedang padat. Tunggu sebentar lalu coba lagi ya.' : 'Pembayaran tidak dapat dibuat saat ini. Coba lagi sebentar ya.';
async function gwCharge(o, origin) {
  o.pay = o.pay || { channel: o.method };
  /* tunai dan transfer ke rekening toko tidak ditagihkan ke gerbang: kodenya instruksi, bukan tagihan */
  if (o.pay.channel === CASH_CH || o.pay.channel === REK_CH) return o.pay;
  /* tagihan yang sudah terbit di satu gerbang ikut gerbang itu sampai selesai, bukan ikut sakelar Mode Uji */
  const g = ordGate(o);
  if (g === 'test') return testCharge(o);
  if (g === 'tripay') return tpChargeOnce(o, origin);
  if (g === 'xendit') return xeChargeOnce(o, origin);
  if (o.pay.token) return o.pay;
  if (!g) throw err(503, 'Pembayaran online belum diaktifkan. Hubungi admin.');
  const ch = Object.prototype.hasOwnProperty.call(GW_CH, o.pay.channel) ? o.pay.channel : 'qris';
  const endAt = Math.min(o.createdAt + PENDING_TTL, Date.now() + GW_TTL * 1000);
  const mins = Math.max(5, Math.round((endAt - Date.now()) / 6e4));
  const body = {
    transaction_details: { order_id: o.code, gross_amount: Math.round(o.total) },
    expiry: { start_time: snapTime(Date.now()), unit: 'minute', duration: mins },
    page_expiry: { duration: mins, unit: 'minute' },
    item_details: o.items.map(i => ({ id: i.refId, name: String(i.name).slice(0, 50), price: i.price, quantity: i.qty }))
      .concat([{ id: 'biaya-admin', name: 'Biaya admin', price: o.fee, quantity: 1 }]),
    customer_details: { first_name: (o.nama || 'Pelanggan').slice(0, 50) },
    callbacks: {
      finish: origin + '/#/tiket?id=' + o.id + '&key=' + o.key,
      pending: origin + '/#/tunggu?id=' + o.id + '&key=' + o.key,
      error: origin + '/#/tunggu?id=' + o.id + '&key=' + o.key
    }
  };
  if (GW_CH[ch]) body.enabled_payments = GW_CH[ch];
  const r = await fetch(`https://${MT_HOST}/snap/v1/transactions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json', Authorization: GW_BASIC(),
      /* supaya tidak bergantung pada kolom Notification URL di dashboard Midtrans */
      'X-Append-Notification': origin + '/api/payments/midtrans/webhook'
    },
    body: JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.token) {
    const detail = 'HTTP ' + r.status + ' ' + String(JSON.stringify(j)).slice(0, 300);
    console.error('Midtrans charge gagal:', detail);
    o.pay = o.pay || {}; o.pay.err = detail.slice(0, 300); o.pay.at = Date.now();
    const e = err(502, payFailMsg(r.status)); e.gw = detail; throw e;
  }
  o.pay.token = j.token; o.pay.link = j.redirect_url || null; o.pay.txId = j.transaction_id || null; o.pay.at = Date.now(); o.pay.provider = 'midtrans';
  save();
  return o.pay;
}
/* Midtrans: SHA512(order_id+status_code+gross_amount+ServerKey); akun lama masih SHA1 string yang sama */
function gwSign(b) {
  const base = String(b.order_id || '') + String(b.status_code || '') + String(b.gross_amount || '') + MT_SERVER_KEY;
  return [crypto.createHash('sha512').update(base).digest('hex'), crypto.createHash('sha1').update(base).digest('hex')];
}
async function gwNotify(req, res) {
  if (!MT_SERVER_KEY) throw err(503, 'Pembayaran online belum diaktifkan.');
  const b = await readForm(req);
  const sig = String(b.signature_key || '');
  const exp = gwSign(b);
  if (!exp.some(x => sig.length === x.length && same(sig, x))) { console.warn('Notifikasi Midtrans ditolak: signature tidak cocok', b.order_id); throw err(403, 'Signature tidak valid'); }
  const o = await findOrderByCode(b.order_id, true);
  if (!o) return send(res, 200, { ok: false, reason: 'order_not_found' });
  await applyGw(o, b);
  return send(res, 200, { ok: true, order_id: o.code, status: o.status });
}
async function applyGw(o, b) {
  const st = String(b.transaction_status || b.status || '').toLowerCase();
  o.pay = o.pay || { channel: o.method };
  const amt = Math.round(+b.gross_amount || 0);
  Object.assign(o.pay, {
    channel: o.pay.channel || o.method, status: st || o.pay.status, type: b.payment_type || o.pay.type || null,
    va: b.va_number || b.permata_va_number || b.masked_card || o.pay.va || null, fraud: b.fraud_status || null,
    statusCode: b.status_code || null, at: Date.now()
  });
  if (amt !== Math.round(o.total)) o.pay.flag = 'amount';
  else if (GW_PAID.includes(st) && b.fraud_status !== 'deny') {
    const rv = reviveForPay(o);
    if (o.status === 'pending') { try { await confirmOrder(o, GW_USERS.midtrans, rv) } catch (e) { if (e.status !== 409) throw e } }
  } else if (st === 'expire') { if (o.status === 'pending') o.status = 'expired' }
  else if (GW_DEAD.includes(st)) { if (o.status === 'pending') { o.status = 'failed'; payDead(o, st) } }
  save();
  emit(c => c.kind === 'staff', 'order', { id: o.id });
  emit(c => c.kind === 'order' && c.orderId === o.id, 'order', pubOrder(o));
}
/*penjaga: kalau notifikasi webhook terlambat/hilang, status ditanya langsung ke Midtrans saat halaman tunggu polling*/
/* ---------- gerbang uji: artefak pembayaran dibuat sendiri, diselesaikan tanpa uang nyata ---------- */
const emvTag = (id, v) => id + String(v.length).padStart(2, '0') + v;
function testQr(o) {
  const merchant = emvTag('00', 'ID.CO.QRIS.WWW') + emvTag('01', 'ID10' + String(o.code).replace(/\D/g, '').slice(0, 11).padEnd(11, '0')) + emvTag('02', 'PT.PANDATIX') + emvTag('03', 'A');
  let s = emvTag('00', '01') + emvTag('01', '12') + emvTag('26', merchant) + emvTag('51', emvTag('00', 'ID.CO.QRIS.WWW') + emvTag('01', 'PANDATIX'))
    + emvTag('52', '5999') + emvTag('53', '360') + emvTag('54', String(Math.round(o.total))) + emvTag('58', 'ID')
    + emvTag('59', String(o.nama || 'PELANGGAN').toUpperCase().slice(0, 12)) + emvTag('60', 'PANDAAN') + emvTag('62', emvTag('01', o.code)) + '6304';
  return s + crypto.createHash('md5').update(s).digest('hex').slice(0, 4).toUpperCase();
}
function testVa(ch, o) {
  const pre = TEST_VA[ch] || '88808';
  const d = String(o.code).replace(/\D/g, '') + String(Math.round(o.total));
  return pre + (d + '0000000000').slice(0, 10);
}
function testCharge(o) {
  const ch = Object.prototype.hasOwnProperty.call(TEST_CH, o.pay.channel) ? o.pay.channel : 'qris';
  const fam = TEST_CH[ch];
  const endAt = Math.min(o.createdAt + PENDING_TTL, Date.now() + GW_TTL * 1000);
  Object.assign(o.pay, {
    channel: ch, provider: 'test', status: 'pending', at: Date.now(), expiresAt: endAt, txId: 'TEST-' + o.code,
    qr: fam === 'bank' ? null : testQr(o), va: fam === 'bank' ? testVa(ch, o) : null, link: null, err: null
  });
  save();
  return o.pay;
}
/* tombol "sudah bayar" di halaman tunggu: hanya boleh selama mode uji, tidak pernah di gerbang produksi */
async function simSettle(o) {
  if (o.status !== 'pending') throw err(409, 'Pesanan ini sudah ' + o.status + '.');
  o.pay = o.pay || { channel: o.method };
  Object.assign(o.pay, { status: 'succeeded', paidAt: Date.now(), simulated: true, flag: null, at: Date.now() });
  await confirmOrder(o, GW_USERS.test);
  return o;
}
async function gwSync(o, force) {
  if (!GW_ON || !o || o.status !== 'pending' || !o.code) return;
  if (!o.pay) o.pay = { channel: o.method };
  if (o.pay.channel === CASH_CH || o.pay.channel === REK_CH) return;
  if (PAY_PROVIDER === 'tripay' && !o.pay.txId) return;
  if (PAY_PROVIDER === 'xendit' && !o.pay.txId) return;
  if (!force && Date.now() - (o.pay.syncAt || 0) < 20000) return;
  o.pay.syncAt = Date.now();
  if (PAY_PROVIDER === 'tripay') return tpSync(o);
  if (PAY_PROVIDER === 'xendit') return xeSync(o);
  let j;
  try {
    const r = await fetch(`https://${MT_HOST}/v2/${encodeURIComponent(o.code)}/status`, { headers: { Accept: 'application/json', Authorization: GW_BASIC() } });
    if (!r.ok) return;
    j = await r.json();
  } catch (e) { return }
  if (!j || !j.transaction_status) return;
  console.log('Sinkron status Midtrans:', o.code, j.transaction_status);
  await applyGw(o, j);
}
/* ---------- Tripay: charge + callback + sinkron ---------- */
const TP_SIGN = (ref, amount) => crypto.createHmac('sha256', TP_PRIV).update(TP_MID + ref + amount).digest('hex');
const readRaw = req => new Promise((ok, no) => { let s = ''; req.on('data', d => { s += d; if (s.length > 1e5) { req.destroy(); no(err(413, 'Terlalu besar')) } }); req.on('end', () => ok(s)) });
const tpMail = origin => {
  const m = String(process.env.TRIPAY_CONTACT_EMAIL || '').trim();
  if (m && /.+@.+\..+/.test(m)) return m;
  let h = ''; try { h = new URL(origin).hostname } catch (e) { }
  return 'billing@' + (h.includes('.') ? h : 'pandatix.id');
};
async function tpChargeOnce(o, origin) {
  if (o.pay.link) return o.pay;
  if (!TP_ON) throw err(503, 'Pembayaran online belum diaktifkan. Hubungi admin.');
  const code = TP_CH[o.pay.channel] || 'QRIS';
  const amount = Math.round(o.total);
  const endAt = Math.min(o.createdAt + PENDING_TTL, Date.now() + GW_TTL * 1000);
  const body = {
    method: code, merchant_ref: o.code, amount,
    customer_name: (o.nama || 'Pelanggan').slice(0, 50), customer_email: tpMail(origin),
    order_items: o.items.map(i => ({ sku: i.refId, name: String(i.name).slice(0, 50), price: i.price, quantity: i.qty }))
      .concat([{ sku: 'biaya-admin', name: 'Biaya admin', price: o.fee, quantity: 1 }]),
    callback_url: origin + '/api/payments/tripay/callback',
    return_url: origin + '/#/tiket?id=' + o.id + '&key=' + o.key,
    expired_time: Math.floor(endAt / 1000), signature: TP_SIGN(o.code, amount)
  };
  const r = await fetch(TP_BASE + '/transaction/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + TP_KEY },
    body: JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({}));
  const d = j && j.data;
  if (!r.ok || !d || !(d.checkout_url || d.pay_code)) {
    const detail = 'HTTP ' + r.status + ' ' + String(JSON.stringify(j)).slice(0, 300);
    console.error('Tripay charge gagal:', detail);
    o.pay = o.pay || {}; o.pay.err = detail.slice(0, 300); o.pay.at = Date.now();
    const e = err(502, payFailMsg(r.status)); e.gw = detail; throw e;
  }
  /* Tripay menaruh payload QRIS di pay_code: kalau isinya EMVCo asli, tampilkan sebagai QR, bukan angka panjang */
  const tpQr = code === 'QRIS' && /^000201/.test(String(d.pay_code || '')) ? String(d.pay_code) : null;
  Object.assign(o.pay, {
    provider: 'tripay', txId: d.reference || null, link: d.checkout_url || null, qr: tpQr,
    va: (tpQr || code === 'QRIS') ? null : (d.pay_code || null),
    type: d.payment_method_code || code, status: String(d.status || 'unpaid').toLowerCase(), at: Date.now()
  });
  save();
  return o.pay;
}
async function applyTp(o, d) {
  const st = String(d.status || '').toUpperCase();
  o.pay = o.pay || { channel: o.method };
  const pc = String(d.pay_code || '');
  const isQr = /^000201/.test(pc);
  Object.assign(o.pay, {
    provider: 'tripay', channel: o.pay.channel || o.method, status: st.toLowerCase() || o.pay.status,
    type: d.payment_method_code || o.pay.type || null, qr: isQr ? pc : (o.pay.qr || null),
    va: isQr ? (o.pay.va || null) : (pc || o.pay.va || null),
    txId: d.reference || o.pay.txId || null, link: d.checkout_url || o.pay.link || null,
    paidAt: d.paid_at || o.pay.paidAt || null, fraud: null, at: Date.now()
  });
  const got = Math.round(+d.amount || 0);
  if (got && got !== Math.round(o.total)) o.pay.flag = 'amount';
  else if (st === 'PAID') {
    const rv = reviveForPay(o);
    if (o.status === 'pending') { try { await confirmOrder(o, GW_USERS.tripay, rv) } catch (e) { if (e.status !== 409) throw e } }
  } else if (st === 'EXPIRED') { if (o.status === 'pending') o.status = 'expired' }
  else if (st === 'FAILED') { if (o.status === 'pending') { o.status = 'failed'; payDead(o, st) } }
  save();
  emit(c => c.kind === 'staff', 'order', { id: o.id });
  emit(c => c.kind === 'order' && c.orderId === o.id, 'order', pubOrder(o));
}
async function tpNotify(req, res) {
  if (!TP_ON) throw err(503, 'Pembayaran online belum diaktifkan.');
  const raw = await readRaw(req);
  const sig = String(req.headers['x-callback-signature'] || '');
  const exp = crypto.createHmac('sha256', TP_PRIV).update(raw || '').digest('hex');
  if (!same(sig, exp)) { console.warn('Callback Tripay ditolak: signature tidak cocok'); throw err(403, 'Signature tidak valid'); }
  let b; try { b = raw ? JSON.parse(raw) : {} } catch (e) { throw err(400, 'Body tidak valid') }
  const d = b.data || b;
  const o = await findOrderByCode(d.merchant_ref || '', true) || db.orders.find(x => x.pay && x.pay.txId && x.pay.txId === d.reference);
  if (!o) return send(res, 200, { success: false, reason: 'order_not_found' });
  await applyTp(o, d);
  return send(res, 200, { success: true });
}
async function tpSync(o) {
  let j;
  try {
    const r = await fetch(TP_BASE + '/transaction/detail?reference=' + encodeURIComponent(o.pay.txId), { headers: { Accept: 'application/json', Authorization: 'Bearer ' + TP_KEY } });
    if (!r.ok) return;
    j = await r.json();
  } catch (e) { return }
  const d = j && j.data;
  if (!d || !d.status) return;
  console.log('Sinkron status Tripay:', o.code, d.status);
  await applyTp(o, d);
}
/* ---------- Xendit: charge + webhook + sinkron + simulasi demo ---------- */
const XE_BASIC = () => 'Basic ' + Buffer.from(XE_KEY + ':').toString('base64');
const xeHdr = () => ({ 'Content-Type': 'application/json', Accept: 'application/json', Authorization: XE_BASIC(), 'api-version': XE_API_V });
const xeVals = j => (Array.isArray(j.actions) ? j.actions : []).map(a => String((a && (a.value || a.url || a.deeplink)) || ''))
  .concat([String(j.url || ''), String(j.deeplink || ''), String(j.checkout_url || ''), String(((j.channel_response || {}).channel_properties || {}).payment_deeplink || '')]).filter(Boolean);
const xePick = (j, type, desc) => {
  const a = (Array.isArray(j.actions) ? j.actions : []).find(x => x.type === type && (!desc || x.descriptor === desc));
  return a && a.value ? String(a.value) : null;
};
/* sebagian kanal hanya menaruh string QRIS asli di status tagihan, bukan di respons pembuatan */
function xeDig(x, depth = 0) {
  if (depth > 6 || x == null) return '';
  if (typeof x === 'string') return /^000201/.test(x) && x.length >= 120 ? x : '';
  if (typeof x !== 'object') return '';
  for (const k of Object.keys(x)) { const v = xeDig(x[k], depth + 1); if (v) return v }
  return '';
}
/* jumlah yang benar-benar tertangkap hanya ada di payload webhook, hasil polling dianggap sesuai tagihan */
const xeAmount = d => Math.round((Array.isArray(d.captures) ? d.captures.reduce((s, x) => s + (+x.capture_amount || 0), 0) : 0) || +d.amount || 0);
const xeDrops = new Set();const xeAdds = new Set();let gwLast = null;
const xeBadField = j => {
  const e = (j && (j.validation_error || j.error)) || null;
  const arr = e && (Array.isArray(e) ? e : e.errors);
  const f = String((arr && arr[0] && (arr[0].field || arr[0].code)) || '');
  return /^[a-z_][\w.]*$/i.test(f) ? f : '';
};
const xeDrop = (body, f) => {
  const p = f.split('.'); let cur = body;
  for (let i = 0; i < p.length - 1 && cur; i++) cur = cur[p[i]];
  const last = p[p.length - 1];
  if (!cur || !(last in cur)) return false;
  delete cur[last]; return true;
};
/* Xendit juga mengirim bentuk "channel_properties must have required property 'x'" tanpa daftar field: isi field yang kurang */
const xeReq = j => {
  const m = String((j && (j.message || j.detail || '')) || '').match(/'?([\w.]+)'? must have required property '([\w.]+)'/);
  return m ? (m[1] === 'channel_properties' || m[1] === 'customer' ? m[1] + '.' + m[2] : m[2]) : '';
};
/* isi field yang diminta Xendit: nama sudah ada di pesanan, tautan pulang ditukar saat diminta bolak-balik */
function xeFill(body, cp, o, miss) {
  const i = miss.indexOf('.');
  const at = i > 0 ? miss.slice(0, i) : 'channel_properties';
  const k = i > 0 ? miss.slice(i + 1) : miss;
  const bag = at === 'customer' ? body.customer : cp;
  if (!bag || bag[k] !== undefined) return false;
  let v = null;
  if (k === 'cancel_return_url') v = body.failure_return_url || cp.failure_return_url;
  else if (k === 'failure_return_url') v = body.success_return_url || cp.success_return_url;
  else if (k === 'success_return_url') v = body.failure_return_url || cp.failure_return_url;
  else if (k === 'expires_at') v = cp.expires_at;
  else if (k === 'display_name') v = (o.nama || 'Pelanggan').slice(0, 50);
  else if (k === 'customer_id') v = o.code;
  else if (k === 'reference_id') v = o.code;
  else if (k === 'given_names') v = (o.nama || 'Pelanggan').slice(0, 50);
  if (!v) return false;
  bag[k] = v; xeAdds.add(miss); return true;
}
async function xeChargeOnce(o, origin) {
  if (o.pay.provider === 'xendit' && o.pay.txId) return o.pay;
  if (!XE_ON) throw err(503, 'Pembayaran online belum diaktifkan. Hubungi admin.');
  const code = XE_CH[o.pay.channel] || 'QRIS';
  const endAt = Math.min(o.createdAt + PENDING_TTL, Date.now() + GW_TTL * 1000);
  const back = {
    success_return_url: origin + '/#/tiket?id=' + o.id + '&key=' + o.key,
    failure_return_url: origin + '/#/tunggu?id=' + o.id + '&key=' + o.key
  };
  const cp = Object.assign({}, back, { expires_at: new Date(endAt).toISOString() });
  /* QRIS menolak alamat kembali di dalam channel_properties (gerbang membalas 400), jadi untuk QRIS
     alamatnya hanya dikirim di level permintaan; virtual account butuh nama penbayar */
  if (code === 'QRIS') { delete cp.success_return_url; delete cp.failure_return_url; cp.qr_string_type = 'DYNAMIC' }
  else if (code.endsWith('_VIRTUAL_ACCOUNT')) cp.display_name = (o.nama || 'Pelanggan').slice(0, 50);
  const cust = { type: 'INDIVIDUAL', reference_id: o.code, individual_detail: { given_names: (o.nama || 'Pelanggan').slice(0, 50) } };
  const body = Object.assign({
    reference_id: o.code, type: 'PAY', country: 'ID', currency: 'IDR',
    request_amount: Math.round(o.total), capture_method: 'AUTOMATIC', channel_code: code,
    channel_properties: cp,
    description: 'Tiket Wisata Lembah Pandawa ' + o.code,
    customer: cust,
    metadata: { order_code: o.code }
  }, back);
  let r, j;
  for (let i = 0; ; i++) {
    r = await fetch(XE_BASE + '/v3/payment_requests', { method: 'POST', headers: xeHdr(), body: JSON.stringify(body) });
    j = await r.json().catch(() => ({}));
    if (r.ok || j.payment_request_id || j.id) break;
    const bad = r.status === 400 ? xeBadField(j) : '';
    const miss = r.status === 400 ? xeReq(j) : '';
    if (bad && xeDrop(body, bad)) { xeDrops.add(bad); continue }
    if (miss && xeFill(body, cp, o, miss)) continue
    if (r.status === 429 && i < 3) { await new Promise(k => setTimeout(k, [1200, 2600, 4500][i])); continue } /* laju gerbang: jeda makin panjang, bukan langsung error */
    break;
  }
  const pid = j.payment_request_id || j.id;
  if (!r.ok || !pid) {
    const detail = 'HTTP ' + r.status + ' ' + String(JSON.stringify(j)).slice(0, 400);
    gwLast = { at: Date.now(), channel: code, detail };
    /* penolakan validasi yang sama dua kali berturut-turut = bentuk permintaan kanal ini memang tidak diterima,
       jadi kanal itu tidak ditawarkan lagi sampai dicoba ulang dari panel */
    if (r.status === 400 && /API_VALIDATION/i.test(String((j && j.error_code) || ''))) {
      const n = (xeRej.get(o.pay.channel) || 0) + 1; xeRej.set(o.pay.channel, n);
      if (n >= 2) { xeBroken.add(o.pay.channel); console.warn('Kanal disembunyikan dari pembeli:', o.pay.channel, detail.slice(0, 160)) }
    }
    console.error('Xendit charge gagal:', detail);
    o.pay = o.pay || {}; o.pay.err = detail.slice(0, 300); o.pay.at = Date.now();
    const e = err(502, payFailMsg(r.status)); e.gw = detail; throw e;
  }
  /* gerbang membuat tagihan lalu langsung menolaknya (kanal belum diaktifkan dsb.): alasannya disimpan untuk staf
     supaya kendala tidak berdiri tanpa petunjuk — pembeli tetap hanya melihat pesan yang santun */
  const fs = String(j.status || '').toUpperCase();
  if (fs === 'FAILED' || fs === 'ABORTED') {
    const why = j.failure_reason || j.channel_response_code || j.error_code || fs.toLowerCase();
    o.pay.failCode = String(why).slice(0, 60);
    gwLast = { at: Date.now(), channel: code, detail: 'status ' + fs + ' ' + String(why).slice(0, 120) };
    console.warn('Tagihan ' + code + ' ditolak gerbang seketika:', String(why).slice(0, 120));
  }
  const vals = xeVals(j);
  const qr = xePick(j, 'PRESENT_TO_CUSTOMER', 'QR_STRING') || vals.find(v => /^000201/.test(v) && v.length > 120) || xeDig(j);
  const va = xePick(j, 'PRESENT_TO_CUSTOMER', 'VIRTUAL_ACCOUNT_NUMBER') || xePick(j, 'PRESENT_TO_CUSTOMER', 'PAYMENT_CODE');
  /* tidak ada kanal yang dilempar ke halaman gerbang: QRIS dan virtual account punya instruksinya sendiri,
     jadi layar pembayaran selalu milik PandaTix dan tidak pernah kecil/tidak senada */
  const link = '';
  Object.assign(o.pay, {
    provider: 'xendit', txId: pid, link: link || null,
    qr: qr || null,
    va: va || null,
    type: j.channel_code || code, status: String(j.status || 'pending').toLowerCase(), at: Date.now(),
    raw: {
      keys: Object.keys(j).slice(0, 24),
      acts: (j.actions || []).map(a => String(a.type) + ':' + String(a.descriptor) + ':' + String(a.value || '').length),
      chres: Object.keys(j.channel_response || {}),
      chprop: Object.keys(((j.channel_response || {}).channel_properties) || {}),
      qrLen: String(xePick(j, 'PRESENT_TO_CUSTOMER', 'QR_STRING') || '').length
    }
  });
  /* mode uji sering mengirim placeholder QR pendek: coba ambil string QRIS asli dari status tagihan */
  if (code === 'QRIS' && String(o.pay.qr || '').length < 120 && pid) {
    try {
      const g = await fetch(XE_BASE + '/v3/payment_requests/' + encodeURIComponent(pid), { headers: xeHdr() });
      const gj = await g.json().catch(() => ({}));
      const real = xeDig(gj);
      o.pay.raw.getQr = { ok: g.ok, len: real.length, acts: (gj.actions || []).map(a => String(a.type) + ':' + String(a.descriptor) + ':' + String(a.value || '').length) };
      if (real) { o.pay.qr = real; o.pay.raw.qrLen = real.length }
      else if (g.ok) o.pay.raw.getKeys = Object.keys(gj).slice(0, 24);
    } catch (e) { o.pay.raw.getQr = { err: String(e.message || e).slice(0, 120) } }
  }
  /* QRIS cuma bisa discan kalau isinya payload EMVCo asli (mulai 000201). Placeholder dari kunci mode test
     tampak seperti QR tapi tidak dikenali aplikasi mana pun, jadi dibuang supaya pembeli tidak digantung */
  if (xeFam(code) === 'qris' && o.pay.qr && !/^000201/.test(String(o.pay.qr))) {
    const detail = 'QRIS placeholder (kunci mode ' + XE_MODE + '): ' + String(o.pay.qr).slice(0, 60);
    gwLast = { at: Date.now(), channel: code, detail };
    o.pay.qr = null; o.pay.err = detail.slice(0, 300); o.pay.at = Date.now();
  }
  /* gerbang menerima tagihan tapi tidak memberi apa pun untuk dibayar: hitung gagal supaya pembeli bisa coba lagi */
  if (!o.pay.qr && !o.pay.va && !o.pay.link) {
    const detail = 'instruksi bayar kosong' + (o.pay.failCode ? ' — gerbang bilang: ' + o.pay.failCode : '') + ' ' + String(JSON.stringify(o.pay.raw || {})).slice(0, 220);
    gwLast = { at: Date.now(), channel: code, detail };
    o.pay.err = detail.slice(0, 300); o.pay.at = Date.now();
    const e = err(502, payFailMsg(r.status)); e.gw = detail; throw e;
  }
  save();
  return o.pay;
}
async function applyXe(o, d) {
  const st = String(d.status || '').toUpperCase();
  o.pay = o.pay || { channel: o.method };
  Object.assign(o.pay, {
    provider: 'xendit', channel: o.pay.channel || o.method, status: st.toLowerCase() || o.pay.status,
    type: d.channel_code || o.pay.type || null, txId: d.payment_request_id || o.pay.txId || null,
    pyId: d.payment_id || o.pay.pyId || null, failCode: d.failure_code || o.pay.failCode || null,
    paidAt: (Array.isArray(d.captures) && d.captures[0] && d.captures[0].capture_timestamp) || o.pay.paidAt || null,
    fraud: null, at: Date.now()
  });
  const got = xeAmount(d);
  if (got && got !== Math.round(o.total)) o.pay.flag = 'amount';
  else if (got) o.pay.flag = null;
  const cocok = !got || got === Math.round(o.total);
  if (cocok && st === 'SUCCEEDED') {
    const rv = reviveForPay(o);
    if (o.status === 'pending') { try { await confirmOrder(o, GW_USERS.xendit, rv) } catch (e) { if (e.status !== 409) throw e } }
  } else if (st === 'EXPIRED') { if (o.status === 'pending') o.status = 'expired' }
  else if (st === 'FAILED' || st === 'CANCELED') { if (o.status === 'pending') { o.status = 'failed'; payDead(o, st) } }
  save();
  emit(c => c.kind === 'staff', 'order', { id: o.id });
  emit(c => c.kind === 'order' && c.orderId === o.id, 'order', pubOrder(o));
}
async function xeNotify(req, res) {
  if (!XE_ON) throw err(503, 'Pembayaran online belum diaktifkan.');
  const raw = await readRaw(req);
  const tok = String(req.headers['x-callback-token'] || '');
  if (!XE_CB) { console.warn('Webhook Xendit masuk tapi XENDIT_CALLBACK_TOKEN belum diisi, status diambil lewat polling.'); return send(res, 200, { ok: false, reason: 'token_not_configured' }) }
  if (!same(tok, XE_CB)) { console.warn('Webhook Xendit ditolak: callback token tidak cocok'); throw err(403, 'Token tidak valid') }
  let b; try { b = raw ? JSON.parse(raw) : {} } catch (e) { throw err(400, 'Body tidak valid') }
  const ev = String(b.event || '');
  if (!/^payment/.test(ev)) return send(res, 200, { ok: true, ignored: ev });
  const d = b.data || {};
  const o = await findOrderByCode(d.reference_id || '', true) ||
    db.orders.find(x => x.pay && x.pay.txId && (x.pay.txId === d.payment_request_id || x.pay.txId === d.payment_id));
  if (!o) return send(res, 200, { ok: false, reason: 'order_not_found' });
  await applyXe(o, d);
  return send(res, 200, { ok: true, order_id: o.code, status: o.status });
}
async function xeSync(o) {
  let j;
  try {
    const r = await fetch(XE_BASE + '/v3/payment_requests/' + encodeURIComponent(o.pay.txId), {
      headers: { Accept: 'application/json', Authorization: XE_BASIC(), 'api-version': XE_API_V }
    });
    if (!r.ok) return;
    j = await r.json();
  } catch (e) { return }
  if (!j || !j.status) return;
  console.log('Sinkron status Xendit:', o.code, j.status);
  await applyXe(o, j);
}
/* mode test Xendit punya endpoint simulate: bukti bayar tanpa saldo nyata, untuk demo & uji */
async function xeSimulate(o) {
  if (!XE_ON) throw err(503, 'Pembayaran online belum diaktifkan.');
  if (XE_MODE !== 'test') throw err(403, 'Simulasi hanya tersedia saat Xendit mode test.');
  if (!o.pay || !o.pay.txId) throw err(409, 'Pesanan ini belum punya tagihan Xendit.');
  const r = await fetch(XE_BASE + '/v3/payment_requests/' + encodeURIComponent(o.pay.txId) + '/simulate', {
    method: 'POST', headers: xeHdr(), body: JSON.stringify({ amount: Math.round(o.total) })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    console.error('Xendit simulate gagal:', r.status, String(JSON.stringify(j)).slice(0, 300));
    throw err(502, 'Simulasi pembayaran gagal. Cek kunci API Xendit.');
  }
  for (let i = 0; i < 6 && o.status === 'pending'; i++) {
    await new Promise(ok => setTimeout(ok, 1200));
    await xeSync(o);
  }
  return o;
}
async function redeem(p, rawCode, ip) {
  const c = String(rawCode || '').trim().toUpperCase().replace(/\s+/g, '');
  const w = wById(p.wahanaId);
  const log = (result, reason, t) => {
    const e = { at: Date.now(), code: c, wahanaId: p.wahanaId, petugasId: p.id, petugas: p.name, result, reason, nama: t && (db.orders.find(o => o.id === t.orderId) || {}).nama };
    db.scans.push(e); if (db.scans.length > 20000) db.scans.splice(0, 2000); save();
    emit(x => x.kind === 'staff' || (x.kind === 'scan' && x.petugasId === p.id), 'scan', e);
    return e;
  };
  /* tiket yang masih aktif di salinan ini bisa saja sudah dipakai di salinan lain: segarkan dulu biar tidak masuk dua kali */
  const t0 = db.tickets.find(x => x.code === c);
  if (t0 && !(t0.usage || {})[p.wahanaId]) await readState(true);
  const t = await findTicket(x => x.code === c);
  if (!t) { log('invalid', 'not_found'); return { ok: false, reason: 'not_found', msg: 'Tiket tidak ditemukan.' }; }
  const o = await findOrderById(t.orderId);
  if (!o || o.status !== 'confirmed') { log('invalid', 'unpaid', t); return { ok: false, reason: 'unpaid', msg: 'Tiket belum aktif.' }; }
  if (t.validDate !== dayKey()) { log('invalid', 'expired', t); return { ok: false, reason: 'expired', msg: 'Tiket tidak berlaku hari ini.', nama: o.nama }; }
  if (!t.rides.includes(p.wahanaId)) { log('invalid', 'wrong_ride', t); return { ok: false, reason: 'wrong_ride', msg: 'Tiket ini tidak berlaku untuk wahana ' + w.nama + '.', nama: o.nama }; }
  t.usage = t.usage || {};
  const u = t.usage[p.wahanaId];
  if (u) { log('invalid', 'used', t); return { ok: false, reason: 'used', msg: 'Tiket sudah dipakai.', usedAt: u.at, nama: o.nama }; }
  t.usage[p.wahanaId] = { at: Date.now(), by: p.id, byName: p.name };
  log('ok', '', t);
  emit(x => x.kind === 'order' && x.orderId === o.id, 'order', pubOrder(o));
  return { ok: true, msg: 'Tiket valid, silakan masuk.', nama: o.nama, ticketNo: t.no, total: t.total, tiket: t.name };
}
function todayStats(p) {
  const k = dayKey();
  const mine = db.scans.filter(s => s.petugasId === p.id && dayKey(s.at) === k);
  return {
    okCount: mine.filter(s => s.result === 'ok').length, rejected: mine.filter(s => s.result !== 'ok').length,
    recent: mine.slice(-15).reverse()
  };
}
/* pesanan yang dilunasi lewat mode uji atau kunci sandbox gerbang bukan uang nyata: dihitung terpisah
   supaya laporan keuangan tetap jujur walaupun sakelar Mode Uji dibiarkan menyala */
const isUji = o => !!(o && o.pay && (o.pay.simulated || o.pay.sandbox));
function report(range) {
  const done = db.orders.filter(o => o.status === 'confirmed');
  const conf = done.filter(o => !isUji(o));
  const uji = done.filter(isUji);
  const now = Date.now(), today = dayKey(now), yest = dayKey(now - 864e5), month = today.slice(0, 7);
  const sum = f => { const l = conf.filter(f); return { total: l.reduce((s, o) => s + o.total, 0), trx: l.length, tiket: l.reduce((s, o) => s + ordTickets(o).length, 0) }; };
  const days = [];
  for (let i = 6; i >= 0; i--) { const t = now - i * 864e5; const k = dayKey(t); days.push({ key: k, label: wib(t).getUTCDate(), dow: wib(t).getUTCDay(), month: wib(t).getUTCMonth(), ...sum(o => dayKey(o.confirmedAt) === k) }); }
  const by = {};
  for (const o of conf) { const k = dayKey(o.confirmedAt); (by[k] = by[k] || []).push(o); }
  let keys = Object.keys(by).sort().reverse();
  if (range === 'bulan') keys = keys.filter(k => k.startsWith(month));
  else if (range !== 'semua') keys = keys.filter(k => k >= dayKey(now - 6 * 864e5));
  const rows = keys.map(k => ({
    key: k, trx: by[k].length, tiket: by[k].reduce((s, o) => s + ordTickets(o).length, 0), total: by[k].reduce((s, o) => s + o.total, 0),
    ket: [...new Set(by[k].flatMap(o => o.items.map(i => i.name)))].slice(0, 2).join(' & ') + (new Set(by[k].flatMap(o => o.items.map(i => i.name))).size > 2 ? ' +' : '')
  }));
  return {
    today: sum(o => dayKey(o.confirmedAt) === today), yesterday: sum(o => dayKey(o.confirmedAt) === yest), month: sum(o => dayKey(o.confirmedAt).startsWith(month)),
    all: sum(() => true), days, rows, todayKey: today, yesterdayKey: yest,
    uji: { trx: uji.length, total: uji.reduce((s, o) => s + o.total, 0), tiket: uji.reduce((s, o) => s + ordTickets(o).length, 0) }
  };
}

function popularity(range) {
  const now = Date.now(), today = dayKey(now), week = dayKey(now - 6 * 864e5);
  const inRange = at => range === 'hari' ? dayKey(at) === today : range === '7d' ? dayKey(at) >= week : true;
  const visits = {}, issued = {};
  for (const s of db.scans) if (s.result === 'ok' && inRange(s.at)) visits[s.wahanaId] = (visits[s.wahanaId] || 0) + 1;
  const confirmed = new Map(db.orders.filter(o => o.status === 'confirmed').map(o => [o.id, o]));
  for (const t of db.tickets) {
    if (!tkSah(t)) continue;
    const o = confirmed.get(t.orderId);
    if (!o || !inRange(o.confirmedAt)) continue;
    for (const id of t.rides) issued[id] = (issued[id] || 0) + 1;
  }
  const rows = WAHANA.map(w => ({ id: w.id, nama: w.nama, kategori: w.kategori, kunjungan: visits[w.id] || 0, tiket: issued[w.id] || 0 }));
  const totalKunjungan = rows.reduce((s, r) => s + r.kunjungan, 0);
  const basis = totalKunjungan > 0 ? 'kunjungan' : 'tiket';
  rows.sort((a, b) => (b[basis] - a[basis]) || (b.tiket - a.tiket) || a.nama.localeCompare(b.nama));
  return { range, basis, rows, totalKunjungan, totalTiket: rows.reduce((s, r) => s + r.tiket, 0), updatedAt: now };
}

/* ---------- http ---------- */
function err(status, msg) { const e = new Error(msg); e.status = status; return e; }
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.mp4': 'video/mp4', '.webm': 'video/webm', '.webmanifest': 'application/manifest+json' };
const send = (res, status, obj, headers = {}) => { const b = JSON.stringify(obj); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(b); };
/* batas body dinaikkan untuk unggah gambar QRIS (base64) dari halaman developer */
const readBody = (req, max) => new Promise((ok, no) => { let b = ''; const lim = max || 1e5; req.on('data', d => { b += d; if (b.length > lim) { req.destroy(); no(err(413, 'Terlalu besar')); } }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { no(err(400, 'JSON tidak valid')); } }); });
const readForm = req => new Promise((ok, no) => { let raw = ''; req.on('data', d => { raw += d; if (raw.length > 1e5) { req.destroy(); no(err(413, 'Terlalu besar')); } }); req.on('end', () => { try { ok(raw ? JSON.parse(raw) : {}); } catch (e) { const b = {}; for (const [k, v] of new URLSearchParams(raw)) b[k] = v; ok(b) } }); });
const originOf = req => {
  const h = String(req.headers['x-forwarded-host'] || req.headers.host || '').replace(/[^\w.:-]/g, '') || 'localhost:' + PORT;
  const pr = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (/^(localhost|127\.|\[::1\])/.test(h) ? 'http' : 'https');
  return pr + '://' + h;
};
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(s => s.trim().split('=')).filter(a => a[0]).map(a => [a[0], decodeURIComponent(a[1] || '')]));
const uCookie = un => 'ptx_u_' + String(un || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
const rCookie = role => 'ptx_r_' + String(role === '__admin__' ? 'admin' : (role || '')).trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
function sessionByCookie(req, name) {
  return userOfSid(cookies(req)[name]);
}
function sessionUser(req, asUser, asRole) {
  const un = String(asUser || '').trim().toLowerCase();
  if (un) {
    const u = sessionByCookie(req, uCookie(un));
    return (u && u.username === un) ? u : null;
  }
  const rl = String(asRole === '__admin__' ? 'admin' : (asRole || '')).trim().toLowerCase();
  if (rl) {
    if (rl === 'petugas') {
      const u = sessionByCookie(req, rCookie('petugas'));
      return (u && u.role === 'petugas') ? u : null;
    }
    const u = sessionByCookie(req, rCookie(rl));
    if (u && (u.role === rl || u.role === 'admin')) return u;
    if (rl !== 'admin') {
      const adm = sessionByCookie(req, 'ptx_r_admin');
      if (adm && adm.role === 'admin') return adm;
    }
    return sessionByCookie(req, 'ptx');
  }
  return sessionByCookie(req, 'ptx_r_admin') || sessionByCookie(req, 'ptx');
}
function needAs(req, asUser, ...roles) { const u = sessionUser(req, asUser, roles[0]); if (!u || (roles.length && !roles.includes(u.role) && u.role !== 'admin')) throw err(401, 'Silakan masuk terlebih dahulu.'); return u; }
function need(req, ...roles) { return needAs(req, '', ...roles); }
const hits = new Map();
function limit(key, max, ms) { const n = Date.now(), a = (hits.get(key) || []).filter(t => n - t < ms); a.push(n); hits.set(key, a); if (a.length > max) throw err(429, 'Terlalu banyak percobaan, coba sebentar lagi.'); }
const pubUser = u => ({ id: u.id, role: u.role, username: u.username, name: u.name, wahanaId: u.wahanaId, active: u.active, defPw: usesShipPw(u) });
/* sandi bawaan yang pernah ikut tertulis di kode sumber: siapa pun bisa membacanya, jadi akun yang masih memakainya dikunci */
const LOCK_DEF = String(process.env.ENFORCE_STAFF_PW || '1').trim() !== '0';
const SHIP_PW = ['admin123', 'kasir123', 'keuangan123', 'petugas123'];
function usesShipPw(u) { return !!u && SHIP_PW.some(p => same(u.pass, hash(p, u.salt))) }
const pubPetugas = p => {
  const w = wById(p.wahanaId); const k = dayKey(); const n = db.scans.filter(s => s.petugasId === p.id && s.result === 'ok' && dayKey(s.at) === k).length;
  return { id: p.id, name: p.name, username: p.username, wahanaId: p.wahanaId, wahana: w ? w.nama : '-', active: p.active, today: n, lastAt: (db.scans.filter(s => s.petugasId === p.id).slice(-1)[0] || {}).at || null };
};

/* ---------- bersih-bersih (dipakai panel admin & halaman developer) ---------- */
/* hapus pesanan: tiketnya ikut hilang, catatan ringkas tanpa nama pemesan tetap tersimpan untuk laporan */
async function wipeOrders() {
  limit('wipe', 2, 6e4);
  const cut = Date.now();
  const arc = db.orders.map(o => ({ code: o.code, nota: o.nota || null, status: o.status, method: o.method, total: o.total, tickets: ordTickets(o).length, createdAt: o.createdAt, wipedAt: cut }));
  for (const o of db.orders) dropRec('orders', o);
  for (const t of db.tickets) dropRec('tickets', t);
  db.orders = []; db.tickets = [];
  db.archive = ((db.archive || []).concat(arc)).slice(-5000);
  save(); await flushSave();
  emit(c => c.kind === 'staff', 'wipe', { at: cut, removed: arc.length });
  return { removed: arc.length, archived: db.archive.length };
}
/* hapus riwayat tiket: semua tiket terbit dan catatan scan dibuang, pesanan tetap ada */
async function wipeTicketHistory() {
  limit('wipe', 2, 6e4);
  const cut = Date.now(), n = db.tickets.length, s = db.scans.length;
  for (const t of db.tickets) dropRec('tickets', t);
  db.tickets = []; db.scans = [];
  save(); await flushSave();
  emit(c => c.kind === 'staff', 'wipe', { at: cut, removed: n });
  return { tickets: n, scans: s };
}
/* mulai dari nol: transaksi, tiket, scan, arsip dan nomor antrian dibuang. akun staf & pengaturan tetap aman */
async function resetDatabase() {
  limit('wipe', 2, 6e4);
  const cut = Date.now();
  const n = { orders: db.orders.length, tickets: db.tickets.length, scans: db.scans.length, archive: (db.archive || []).length };
  for (const o of db.orders) dropRec('orders', o);
  for (const t of db.tickets) dropRec('tickets', t);
  db.orders = []; db.tickets = []; db.scans = []; db.archive = []; db.seq = {};
  save(); await flushSave();
  emit(c => c.kind === 'staff', 'wipe', { at: cut, removed: n.orders + n.tickets });
  return n;
}
/* hasil pemeriksaan kanal: apa yang benar-benar dikirim ke gerbang, lengkap dengan alasannya kalau menolak */
async function gwProbe(req, u) {
  const ch = String(u.searchParams.get('channel') || 'qris').toLowerCase().replace(/[^a-z0-9_]/g, '');
  const kind = !XE_KEY ? 'kosong' : /^xnd_public/i.test(XE_KEY) ? 'public key (seharusnya secret key)'
    : /^xnd_development_/.test(XE_KEY) ? 'secret test mode' : /^xnd_live_/.test(XE_KEY) ? 'secret live mode'
      : /^\s|\s|["']/.test(XE_KEY) ? 'ada spasi atau tanda kutip di tepi' : 'format tidak dikenal';
  const out = { provider: PAY_PROVIDER, keyLen: XE_KEY.length, keyKind: kind, channel: ch, dropped: [...xeDrops], added: [...xeAdds], last: gwLast };
  const mk = c => ({ id: 'probe', key: 'probe', code: 'PROBE' + Date.now().toString(36).toUpperCase() + c.slice(0, 3).toUpperCase(), nama: 'Probe', total: 60000, createdAt: Date.now(), method: famOf(c), pay: { channel: c } });
  const one = async c => {
    const o = mk(c);
    try {
      await xeChargeOnce(o, originOf(req));
      return { ok: true, status: o.pay.status, type: o.pay.type, qr: !!o.pay.qr, va: !!o.pay.va, link: !!o.pay.link, len: { qr: (o.pay.qr || '').length, va: (o.pay.va || '').length }, raw: o.pay.raw };
    } catch (e) { return { ok: false, error: e.message, gateway: e.gw || null } }
  };
  /* jeda antar kanal: Xendit membatasi laju permintaan (Cloudflare 429) */
  if (ch === 'all') {
    const r = {};
    for (const c of ['qris', 'bcava', 'briva', 'bniva', 'mandiriva', 'permatava', 'cimbva', 'bsiva']) {
      if (Object.keys(r).length) await new Promise(k => setTimeout(k, 1500));
      r[c] = await one(c);
    }
    out.results = r;
  }
  else Object.assign(out, await one(ch));
  out.dropped = [...xeDrops]; out.added = [...xeAdds]; out.last = gwLast;
  return out;
}

async function api(req, res, u) {
  const m = req.method, p = u.pathname;
  const ip = req.socket.remoteAddress;
  await sessTouch(req);
  /* perpanjang sesi yang mendekati habis tanpa sepengetahuan pemakainya: layar staf tidak pernah diusir sendiri */
  const ckR = cookies(req), ren = [], cAttr = `; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SES_TTL / 1000}`;
  for (const nm of Object.keys(ckR)) {
    if (nm !== 'ptx' && !/^ptx_(r|u)_/.test(nm)) continue;
    const v = ckR[nm];
    if (isTok(v)) {
      const t = verifyTok(v);
      if (t && t.exp - Date.now() < SES_RENEW) { const usr = userOfSid(v); if (usr) ren.push(`${nm}=${mkTok(usr)}${cAttr}`) }
    } else {
      /* sesi lama: tukar dengan token bertanda tangan, tanpa perlu login ulang */
      const usr = userOfSid(v); if (usr) ren.push(`${nm}=${mkTok(usr)}${cAttr}`);
    }
  }
  if (ren.length) res.setHeader('Set-Cookie', ren);
  /* layar staff harus melihat tulisan instance lain: segarkan state sebelum menjawab, ditahan 1,5 detik */
  if (m === 'GET' && /^\/api\/(kasir|admin|keuangan|scan|dev)\//.test(p) && Date.now() - stateReadAt > 1500) await readState(true);
  if (m === 'GET' && p === '/api/catalog') return send(res, 200, { wahana: WAHANA, paket: PAKET, fee: ADMIN_FEE, qtyMax: QTY_MAX, today: dayKey(), pay: payInfo(staffViewer(req, u)) });
  if (m === 'GET' && p === '/api/popularity') { const r = u.searchParams.get('range'); return send(res, 200, popularity(['hari', '7d', 'semua'].includes(r) ? r : '7d')); }

  /* notifikasi gateway (body urlencoded, tanpa session) */
  if (m === 'POST' && p === '/api/payments/midtrans/webhook') { limit('gw' + ip, 300, 60e3); return gwNotify(req, res) }
  if (m === 'POST' && p === '/api/payments/tripay/callback') { limit('gw' + ip, 300, 60e3); return tpNotify(req, res) }
  if (m === 'POST' && p === '/api/payments/xendit/webhook') { limit('gw' + ip, 300, 60e3); return xeNotify(req, res) }

  /* pelanggan */
  if (m === 'POST' && p === '/api/orders') {
    /* satu IP bisa jadi wifi bersama ratusan pengunjung: cukup untuk menahan spam, tidak menahan pembeli sungguhan */
    limit('ord' + ip, 120, 60e3);
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').replace(/[^\w.:-]/g, '');
    const o = createOrder(await readBody(req), host);
    try { await gwCharge(o, originOf(req)) }
    catch (e) {
      /* kesalahan input: buang pesanan seperti sebelumnya. tolakan gerbang: simpan sebagai gagal supaya pembeli bisa coba lagi */
      if (!e || !e.gw) {
        const i = db.orders.indexOf(o); if (i >= 0) { dropRec('orders', o); db.orders.splice(i, 1) }
        save(); throw e
      }
      markPayFail(o, e);
      return send(res, 201, { ...pubOrder(o), key: o.key });
    }
    /* tautan sesi pembayaran dikirim begitu tagihan terbit: pembeli yang browsernya tidak menyimpan sesi tetap bisa lanjut */
    await waKirimSesi(o, originOf(req));
    emit(c => c.kind === 'staff', 'order', { id: o.id });
    return send(res, 201, { ...pubOrder(o), key: o.key });
  }
  /* gambar QR tiket untuk lampiran WhatsApp: sama seperti tautan tiket, kunci pesanan wajib ikut */
  const mq = p.match(/^\/api\/qr\/([\w-]{4,24})$/);
  if (mq) {
    if (m !== 'GET') throw err(404, 'Tidak ditemukan');
    limit('qr' + ip, 240, 60e3);
    const tk = db.tickets.find(x => x.code === mq[1] && tkSah(x));
    const oq = tk ? db.orders.find(x => x.id === tk.orderId) : null;
    if (!oq || !same(oq.key, u.searchParams.get('key') || '')) throw err(404, 'Tiket tidak ditemukan.');
    const buf = await qrPng(tk.code);
    if (!buf) throw err(500, 'Gambar QR tidak bisa dibuat.');
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff', 'Content-Length': buf.length });
    return res.end(buf);
  }
  /* tombol "sudah bayar" di halaman tunggu: menyelesaikan pesanan tanpa uang nyata, hanya saat mode uji */
  let mm = p.match(/^\/api\/orders\/([\w-]+)\/simulate$/);
  if (mm) {
    if (m !== 'POST') throw err(404, 'Tidak ditemukan');
    limit('sim' + mm[1], 10, 60e3);
    /* pembeli tidak boleh menandai lunas dirinya sendiri: hanya layar staf, itu pun hanya saat mode uji aktif */
    if (!canSimulate()) throw err(403, 'Mode uji pembayaran tidak aktif.');
    if (!staffViewer(req, u)) throw err(403, 'Hanya staf yang bisa menandai pembayaran uji.');
    const o = await findOrderById(mm[1]);
    if (!o || !same(o.key, u.searchParams.get('key') || '')) throw err(404, 'Pesanan tidak ditemukan.');
    if (isCash(o)) throw err(409, 'Pesanan tunai dibayar langsung di loket.');
    /* rekening toko tidak bisa disimulasikan: mutasinya dilihat langsung oleh staf di layar kasir */
    if (isManual(o)) throw err(409, 'Transfer rekening toko dilunasi dari layar kasir setelah mutasi dicek.');
    expireOrders();
    if (o.status === 'confirmed') throw err(409, 'Pesanan ini sudah dibayar.');
    if (o.status !== 'pending') throw err(410, 'Pesanan sudah tidak aktif. Buat pesanan baru ya.');
    await simSettle(o);
    return send(res, 200, pubOrder(o, true, true));
  }
  mm = p.match(/^\/api\/orders\/([\w-]+)\/pay$/);
  if (mm) {
    if (m !== 'POST') throw err(404, 'Tidak ditemukan');
    limit('pay' + mm[1], 20, 60e3);
    let o = await findOrderById(mm[1]);
    if (!o || !same(o.key, u.searchParams.get('key') || '')) throw err(404, 'Pesanan tidak ditemukan.');
    if (o.status === 'confirmed') throw err(409, 'Pesanan ini sudah dibayar.');
    if (o.status !== 'pending' && o.status !== 'failed') throw err(410, 'Pesanan sudah tidak aktif. Buat pesanan baru ya.');
    /* tagihan bisa saja sudah terbit di instance lain: baca ulang supaya "coba bayar lagi" memakai tagihan yang sama, bukan menerbitkan yang baru */
    if (o.status === 'pending' && o.pay && !(o.pay.txId || o.pay.token || o.pay.qr || o.pay.va || o.pay.link) && Date.now() - stateReadAt > 300) {
      await readState(true);
      const f = db.orders.find(x => x.id === o.id); if (f) o = f;
    }
    if (isCash(o)) throw err(409, 'Pesanan tunai dibayar langsung di loket.');
    /* rekening toko tidak punya tagihan yang bisa dijalankan ulang: instruksinya sudah ada di layar pesanan */
    if (isManual(o)) throw err(409, 'Instruksi transfer rekening toko sudah ada di layar pesanan, tidak perlu dijalankan ulang.');
    o.status = 'pending';
    /* pesanan yang gagal total dicoba dari awal: catatan kegagalan lama dibuang supaya percobaan baru menilai gerbang lagi.
       kalau kode bayar sudah ada, tagihannya dipakai lagi — menerbitkan tagihan kedua cuma membuka celah bayar dua kali */
    if (o.pay && !o.pay.qr && !o.pay.va && !o.pay.link && !o.pay.token) { o.pay.txId = null; o.pay.err = null; o.pay.failCode = null }
    try { await gwCharge(o, originOf(req)) }
    catch (e) {
      /* kode bayar sudah tampil di layar pembeli: gangguan sesaat jangan sampai menghapusnya, cukup dicatat untuk staf */
      if (o.pay && (o.pay.qr || o.pay.va || o.pay.link || o.pay.token)) {
        o.pay.err = String((e && (e.gw || e.message)) || 'gerbang menolak').slice(0, 300); o.pay.at = Date.now();
        save(); emit(c => c.kind === 'staff', 'order', { id: o.id });
      } else markPayFail(o, e)
    }
    return send(res, 200, { ...pubOrder(o), key: o.key });
  }
  /* pembeli menutup sendiri pesanannya yang belum dibayar; kalau uangnya ternyata terlanjur masuk,
     notifikasi gerbang akan menerbitkannya lagi (reviveForPay) supaya tidak ada yang rugi */
  mm = p.match(/^\/api\/orders\/([\w-]+)\/cancel$/);
  if (mm) {
    if (m !== 'POST') throw err(404, 'Tidak ditemukan');
    limit('can' + mm[1], 8, 60e3);
    const o = await findOrderById(mm[1]);
    if (!o || !same(o.key, u.searchParams.get('key') || '')) throw err(404, 'Pesanan tidak ditemukan.');
    if (o.status === 'confirmed') throw err(409, 'Pesanan ini sudah dibayar dan tiketnya sudah terbit.');
    if (o.status !== 'cancelled' && !['pending', 'failed', 'expired'].includes(o.status)) throw err(410, 'Pesanan sudah tidak aktif.');
    if (o.status !== 'cancelled') {
      o.status = 'cancelled'; o.cancelledAt = Date.now();
      save(); await flushSave();
      emit(c => c.kind === 'staff', 'order', { id: o.id });
    }
    return send(res, 200, { ...pubOrder(o), key: o.key });
  }
  /* dompet tiket: beberapa pesanan sekaligus, tiket yang belum dipakai tidak boleh hilang */
  if (m === 'GET' && p === '/api/wallet') {
    limit('wal' + ip, 60, 6e4);
    const refs = String(u.searchParams.get('k') || '').slice(0, 1600).split(',')
      .map(s => s.split(':')).filter(x => x.length === 2 && x[0] && x[1]).slice(0, 10);
    expireOrders();
    const out = [];
    for (const [id, key] of refs) {
      const o = await findOrderById(id);
      if (!o || !same(o.key, key) || (o.status !== 'confirmed' && o.status !== 'pending')) continue;
      out.push(pubOrder(o));
    }
    return send(res, 200, { orders: out });
  }
  mm = p.match(/^\/api\/orders\/([\w-]+)(\/stream)?$/);
  if (mm) {
    expireOrders();
    const o = await findOrderById(mm[1]);
    if (!o || !same(o.key, u.searchParams.get('key') || '')) throw err(404, 'Pesanan tidak ditemukan.');
    if (mm[2]) {
      sse(res); const c = { res, kind: 'order', orderId: o.id }; clients.add(c);
      /* penjaga: halaman tunggu tetap final walau webhook gateway belum terpasang */
      const tick = setInterval(async () => {
        if (o.status !== 'pending') return clearInterval(tick);
        /* webhook bisa mendarat di salinan proses lain: gabung state dulu, baru tanya gateway */
        if (Date.now() - stateReadAt > 2000) await readState(true);
        if (o.status !== 'pending') return clearInterval(tick);
        gwSync(o).catch(() => { });
      }, 12000);
      req.on('close', () => { clearInterval(tick); clients.delete(c) });
      res.write(`event: order\ndata: ${JSON.stringify(pubOrder(o))}\n\n`); return;
    }
    if (o.status === 'pending' && Date.now() - stateReadAt > 700) await readState(true);
    await gwSync(o, u.searchParams.get('sync') === '1');
    return send(res, 200, pubOrder(o));
  }

  /* auth */
  if (m === 'POST' && p === '/api/login') {
    limit('login' + ip, 12, 60e3);
    const ck0 = cookies(req);
    const b = await readBody(req); const usr = db.users.find(x => x.username === String(b.username || '').trim().toLowerCase() && x.active);
    if (!usr || !same(usr.pass, hash(String(b.password || ''), usr.salt))) throw err(401, 'Username atau kata sandi salah.');
    /* akun staf yang masih memakai sandi bawaan tidak boleh dipakai orang luar; admin tetap bisa masuk untuk menggantinya */
    if (LOCK_DEF && usr.role !== 'admin' && usesShipPw(usr)) throw err(403, 'Akun ini masih memakai sandi bawaan. Minta admin menggantinya di Panel → Tim.');
    const reqRole = String(b.role || '').trim().toLowerCase();
    if (reqRole) {
      if (!['admin', 'kasir', 'keuangan', 'petugas'].includes(reqRole)) throw err(400, 'Role tidak valid.');
      const allowed = usr.role === reqRole || (usr.role === 'admin' && (reqRole === 'kasir' || reqRole === 'keuangan'));
      if (!allowed) {
        const RL = { admin: 'Admin', kasir: 'Kasir', keuangan: 'Staff Keuangan', petugas: 'Petugas Wahana' };
        throw err(403, `Akun ini terdaftar sebagai ${RL[usr.role] || usr.role}, bukan ${RL[reqRole] || reqRole}.`);
      }
    }
    const sid = mkTok(usr);
    const setCookies = [
      `${rCookie(usr.role)}=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SES_TTL / 1000}`,
      `${uCookie(usr.username)}=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SES_TTL / 1000}`
    ];
    /* cookie lama ptx tidak ditulis lagi: satu cookie bersama membuat role terakhir menendang role lain */
    if (ck0.ptx && ck0.ptx !== sid) setCookies.push('ptx=; HttpOnly; Path=/; Max-Age=0');
    return send(res, 200, pubUser(usr), { 'Set-Cookie': setCookies });
  }
  if (m === 'POST' && p === '/api/logout') {
    const asUser = String(u.searchParams.get('u') || '').trim().toLowerCase();
    const asRole = String(u.searchParams.get('r') || '').trim().toLowerCase();
    const ck = cookies(req);
    const clearCookies = [];
    if (asUser) {
      const uc = uCookie(asUser);
      if (ck[uc]) {
        if (ck.ptx === ck[uc]) clearCookies.push('ptx=; HttpOnly; Path=/; Max-Age=0');
        if (ck.ptx_r_petugas === ck[uc]) clearCookies.push('ptx_r_petugas=; HttpOnly; Path=/; Max-Age=0');
        sesDel(ck[uc]);
      }
      clearCookies.push(`${uc}=; HttpOnly; Path=/; Max-Age=0`);
    } else if (asRole) {
      const rc = rCookie(asRole);
      if (ck[rc]) {
        const usr = userOfSid(ck[rc]);
        if (usr) clearCookies.push(`${uCookie(usr.username)}=; HttpOnly; Path=/; Max-Age=0`);
        if (ck.ptx === ck[rc]) clearCookies.push('ptx=; HttpOnly; Path=/; Max-Age=0');
        sesDel(ck[rc]);
      }
      clearCookies.push(`${rc}=; HttpOnly; Path=/; Max-Age=0`);
    } else {
      for (const nm of Object.keys(ck)) {
        if (!/^ptx(_r_|_u_)/.test(nm) && nm !== 'ptx') continue;
        if (nm === 'ptx') clearCookies.push('ptx=; HttpOnly; Path=/; Max-Age=0');
        else clearCookies.push(`${nm}=; HttpOnly; Path=/; Max-Age=0`);
        sesDel(ck[nm]);
      }
    }
    save();
    return send(res, 200, { ok: true }, { 'Set-Cookie': clearCookies });
  }
  if (m === 'POST' && p === '/api/demo') {
    if (!DEMO_PW()) throw err(404, 'Demo tidak tersedia.');
    limit('demo' + ip, 10, 60e3);
    const b = await readBody(req);
    if (!same(String(b.password || ''), DEMO_PW())) throw err(401, 'Kata sandi demo salah.');
    const exp = Date.now() + 12 * 3600e3;
    return send(res, 200, { ok: true }, { 'Set-Cookie': `ptx_demo=${demoToken(exp)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${12 * 3600}` });
  }
  if (m === 'POST' && p === '/api/demo-out') {
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'ptx_demo=; HttpOnly; Path=/; Max-Age=0' });
  }

  /* ---------- halaman developer: sakelar mode uji, bersih-bersih, rekening, gambar QRIS, reset ---------- */
  if (m === 'GET' && p === '/api/pay-config') {
    /* daftar rekening toko + gambar QRIS statis: publik (nomor rekening memang untuk pembeli), tanpa sesi */
    await cfgFresh(5000);
    return send(res, 200, { bank: cfg.bankList, qris: cfg.qrisImg ? '/api/qris-qr.png' : null });
  }
  if (m === 'GET' && p === '/api/qris-qr.png') {
    await cfgFresh(5000);
    const m64 = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/is.exec(String(cfg.qrisImg || ''));
    if (!m64) throw err(404, 'Gambar QRIS belum dipasang.');
    const buf = Buffer.from(m64[2], 'base64');
    res.writeHead(200, { 'Content-Type': 'image/' + (/jpg/i.test(m64[1]) ? 'jpeg' : m64[1].toLowerCase()), 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff', 'Content-Length': buf.length });
    return res.end(buf);
  }
  if (m === 'POST' && p === '/api/dev-login') {
    limit('devlogin' + ip, 10, 60e3);
    if (!DEV_PW()) throw err(503, 'Halaman developer terkunci: isi DEV_PASSWORD di environment hosting dulu.');
    const b = await readBody(req);
    const okU = String(b.username || '').trim().toLowerCase() === 'dev';
    const okP = same(String(b.password || ''), DEV_PW());
    if (!okU || !okP) throw err(401, 'Username atau kata sandi salah.');
    const exp = Date.now() + DEV_TTL;
    return send(res, 200, { ok: true }, { 'Set-Cookie': `ptx_dev=${devToken(exp)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${DEV_TTL / 1000}` });
  }
  if (m === 'POST' && p === '/api/dev-logout') {
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'ptx_dev=; HttpOnly; Path=/; Max-Age=0' });
  }
  if (p.startsWith('/api/dev/') && m !== 'GET') needDev(req);
  if (m === 'GET' && p === '/api/dev/state') {
    needDev(req); await cfgFresh(0);
    const pr = payInfo(true);
    return send(res, 200, {
      modeUji: TEST_ON, provider: pr.provider, mode: pr.mode, live: pr.live, gateway: pr.gateway, channels: pr.channels,
      simulate: canSimulate(), orders: db.orders.length, pending: db.orders.filter(o => o.status === 'pending').length,
      /* daftar yang masih bisa dikonfirmasi manual: pesanan hidup, terbaru di atas */
      aktif: db.orders.filter(o => ['pending', 'failed', 'expired'].includes(o.status)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 14)
        .map(o => ({ code: o.code, nama: o.nama, total: o.total, kanal: (o.pay && o.pay.channel) || o.method, status: o.status, menit: Math.max(0, Math.round((Date.now() - (o.createdAt || 0)) / 60000)), tiket: ordTickets(o).length })),
      tickets: db.tickets.length, scans: db.scans.length, archive: (db.archive || []).length,
      bankList: cfg.bankList, qris: cfg.qrisImg ? '/api/qris-qr.png' : null, qrisKB: cfg.qrisImg ? Math.round(cfg.qrisImg.length * 0.75 / 1024) : 0,
      waToko: cfg.waToko || '', waOn: waOn(), notaOk: db.orders.filter(o => o.waStat === 'ok').length, notaGagal: db.orders.filter(o => o.waStat === 'gagal').length
    });
  }
  if (m === 'POST' && p === '/api/dev/mode-uji') {
    TEST_ON = !!(await readBody(req)).on;
    db.gwTest = TEST_ON;
    save(); await flushSave();
    emit(c => c.kind === 'staff', 'paymode', payInfo(true));
    return send(res, 200, { modeUji: TEST_ON, pay: payInfo(true) });
  }
  /* konfirmasi demo dari halaman developer: hanya berlaku selama Mode Uji menyala, jadi tidak pernah
     bisa menandai lunas pesanan yang sebenarnya memakai uang sungguhan */
  if (m === 'POST' && p === '/api/dev/konfirmasi') {
    limit('devkon' + ip, 20, 60e3);
    if (!canSimulate()) throw err(403, 'Nyalakan Mode Uji dulu. Di mode produksi tiket terbit otomatis dari gerbang, tidak ada konfirmasi manual.');
    const b = await readBody(req);
    const o = await findOrderByCode(String(b.code || ''), true);
    if (!o) throw err(404, 'Kode pesanan tidak ditemukan.');
    if (o.status === 'confirmed') throw err(409, 'Pesanan ' + o.code + ' sudah terbit tiketnya.');
    if (isCash(o)) throw err(409, 'Pesanan tunai dilunasi dari layar kasir.');
    if (isManual(o)) throw err(409, 'Transfer rekening toko dilunasi dari layar kasir setelah mutasi dicek.');
    if (o.status === 'cancelled') throw err(410, 'Pesanan ini sudah dibatalkan pembeli.');
    if (o.status !== 'pending') { o.status = 'pending'; o.createdAt = Date.now() }
    await simSettle(o);
    return send(res, 200, { code: o.code, nota: o.nota, tickets: ordTickets(o).map(t => t.code) });
  }
  if (m === 'POST' && p === '/api/dev/wipe-orders') {
    const b = await readBody(req);
    if (String(b.konfirmasi || '').trim().toUpperCase() !== 'HAPUS SEMUA') throw err(400, 'Ketik HAPUS SEMUA untuk melanjutkan.');
    return send(res, 200, await wipeOrders());
  }
  if (m === 'POST' && p === '/api/dev/wipe-tickets') {
    const b = await readBody(req);
    if (String(b.konfirmasi || '').trim().toUpperCase() !== 'HAPUS SEMUA') throw err(400, 'Ketik HAPUS SEMUA untuk melanjutkan.');
    return send(res, 200, await wipeTicketHistory());
  }
  if (m === 'POST' && p === '/api/dev/reset') {
    const b = await readBody(req);
    if (String(b.konfirmasi || '').trim().toUpperCase() !== 'RESET') throw err(400, 'Ketik RESET untuk melanjutkan.');
    return send(res, 200, await resetDatabase());
  }
  if (m === 'POST' && p === '/api/dev/rekening') {
    const b = await readBody(req);
    cfg.bankList = rekClean(b.list);
    await cfgWrite();
    emit(c => c.kind === 'staff', 'paycfg', { bank: cfg.bankList.length });
    return send(res, 200, { bankList: cfg.bankList, channels: offerList(gateNow()) });
  }
  /* nomor WhatsApp toko: dipakai untuk pemberitahuan pembayaran masuk + sapaan bantuan di nota pembeli */
  if (m === 'POST' && p === '/api/dev/wa') {
    const b = await readBody(req);
    const v = String(b.wa || '').trim();
    cfg.waToko = v ? waInput(v) : '';
    await cfgWrite();
    return send(res, 200, { waToko: cfg.waToko, waOn: waOn() });
  }
  /* uji kirim: membuktikan token WhatsApp benar tanpa harus menunggu pesanan nyata */
  if (m === 'POST' && p === '/api/dev/wa-test') {
    limit('dewatest' + ip, 5, 60e3);
    const b = await readBody(req);
    const no = waInput(b.wa);
    if (!no) throw err(400, 'Isi nomor WhatsApp tujuan dulu.');
    if (!waOn()) throw err(503, 'Token WhatsApp belum diisi: isi FONNTE_TOKEN atau WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID di environment hosting.');
    try { await waKirim(no, '*PANDATIX*\n\nPengiriman WhatsApp sudah tersambung. Nota pesanan akan masuk otomatis ke nomor pembeli setelah pembayaran lunas.') }
    catch (e) { throw err(502, 'Pengirim menolak pesan: ' + String(e.message || e).slice(0, 160)) }
    return send(res, 200, { ok: true });
  }
  if (m === 'POST' && p === '/api/dev/qris-img') {
    /* gambar QRIS asli berukuran ratusan KB: badan permintaan boleh lebih besar dari batas umum */
    const b = await readBody(req, 3e6);
    const v = String(b.image || '');
    if (!v) { cfg.qrisImg = null; await cfgWrite(); return send(res, 200, { qris: null }) }
    const m64 = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/is.exec(v);
    if (!m64) throw err(400, 'File harus gambar PNG, JPG, atau WEBP.');
    if (m64[2].length > 2 * 1024 * 1024) throw err(413, 'Gambar terlalu besar, maksimal 2 MB.');
    cfg.qrisImg = 'data:image/' + (/jpg/i.test(m64[1]) ? 'jpeg' : m64[1].toLowerCase()) + ';base64,' + m64[2];
    await cfgWrite();
    emit(c => c.kind === 'staff', 'paycfg', { qris: true });
    return send(res, 200, { qris: '/api/qris-qr.png', qrisKB: Math.round(cfg.qrisImg.length * 0.75 / 1024) });
  }
  if (m === 'GET' && p === '/api/dev/gw-probe') {
    needDev(req);
    return send(res, 200, await gwProbe(req, u));
  }
  if (m === 'GET' && p === '/api/me') {
    const asUser = String(u.searchParams.get('u') || '').trim().toLowerCase();
    const asRole = String(u.searchParams.get('r') || '').trim().toLowerCase();
    const usr = sessionUser(req, asUser, asRole);
    return send(res, 200, usr ? pubUser(usr) : null);
  }
  if (m === 'GET' && p === '/api/sessions') {
    const out = {};
    for (const rl of ['admin', 'kasir', 'keuangan', 'petugas']) {
      const usr = sessionByCookie(req, rCookie(rl));
      if (usr && (usr.role === rl || (rl !== 'petugas' && usr.role === 'admin'))) out[rl] = pubUser(usr);
    }
    return send(res, 200, out);
  }

  if (p === '/api/stream') {
    /* stream staff harus mengenali semua role: dulu hanya sesi admin yang lolos sehingga kasir/keuangan selalu "Terputus" */
    const usr = sessionUser(req, String(u.searchParams.get('u') || '').trim().toLowerCase(), String(u.searchParams.get('r') || 'admin').trim().toLowerCase());
    if (!usr || !['admin', 'kasir', 'keuangan', 'petugas'].includes(usr.role)) throw err(401, 'Silakan masuk terlebih dahulu.');
    sse(res); const c = { res, kind: 'staff' }; clients.add(c); req.on('close', () => clients.delete(c));
    return;
  }

  /* kasir */
  if (p === '/api/kasir/lookup' && m === 'GET') {
    need(req, 'kasir'); expireOrders();
    const raw = String(u.searchParams.get('code') || '').trim(), q = normCode(raw);
    let o = await findOrderByCode(raw, true);
    if (!o) { const t = await findTicket(x => x.code === q || x.code === raw.toUpperCase()); if (t) o = await findOrderById(t.orderId) }
    if (!o) throw err(404, 'Kode pesanan tidak ditemukan.'); return send(res, 200, pubOrder(o, false, true));
  }
  if (p === '/api/kasir/confirm' && m === 'POST') {
    const usr = need(req, 'kasir'); const o = await findOrderByCode((await readBody(req)).code, true);
    if (!o) throw err(404, 'Kode pesanan tidak ditemukan.');
    /* kasir hanya boleh menandai lunas pesanan tunai dan transfer ke rekening toko (mutuannya dicocokkan manual);
       pembayaran gerbang terbit otomatis — saat mode uji menyala tidak ada uang sungguhan, jadi loket boleh menutup pesanan uji */
    if (o.method !== CASH_CH && !isManual(o) && usr.role !== 'admin' && gateNow() !== 'test') throw err(403, 'Pembayaran online terbit otomatis, tidak perlu ditandai manual.');
    await confirmOrder(o, usr); return send(res, 200, pubOrder(o, true, true));
  }
  /* bukti bayar tanpa saldo nyata untuk mode uji: Xendit lewat endpoint simulate resmi, sisunya lewat gerbang uji */
  /* sakelar mode uji: semua kanal pembayaran bisa dites tanpa uang & tanpa akun gateway */
  if (p === '/api/admin/gw-test' && m === 'POST') {
    need(req, '__admin__');
    TEST_ON = !!(await readBody(req)).on;
    db.gwTest = TEST_ON;
    save(); await flushSave();
    emit(c => c.kind === 'staff', 'paymode', payInfo(true));
    return send(res, 200, payInfo(true));
  }
  if (p === '/api/admin/gw-simulate' && m === 'POST') {
    need(req, '__admin__');
    const o = await findOrderByCode((await readBody(req)).code, true);
    if (!o) throw err(404, 'Kode pesanan tidak ditemukan.');
    if (!canSimulate()) throw err(403, 'Mode uji pembayaran tidak aktif.');
    if (isCash(o)) throw err(409, 'Pesanan tunai dibayar langsung di loket.');
    /* transfer ke rekening toko tidak punya tagihan di gerbang: hanya kasir yang boleh melunasinya, setelah mutasi dilihat */
    if (isManual(o)) throw err(409, 'Transfer rekening toko dilunasi kasir setelah mutasi dicek, bukan lewat simulasi.');
    if (o.status !== 'pending') throw err(409, 'Pesanan ini sudah ' + o.status + '.');
    if (o.pay && o.pay.provider === 'xendit' && o.pay.txId) await xeSimulate(o);
    else await simSettle(o);
    return send(res, 200, pubOrder(o, true, true));
  }
  /* bersihkan pesanan uji: tiket ikut hilang, catatan ringkas tanpa nama pemesan tetap tersimpan untuk laporan */
  if (p === '/api/admin/wipe' && m === 'POST') {
    need(req, '__admin__');
    const b = await readBody(req);
    if (String(b.konfirmasi || '').trim().toUpperCase() !== 'HAPUS SEMUA') throw err(400, 'Ketik HAPUS SEMUA untuk melanjutkan.');
    return send(res, 200, await wipeOrders());
  }
  /* diagnosa gerbang: panggilan percobaan, kunci tidak pernah ikut terbawa */
  if (p === '/api/admin/gw-probe' && m === 'GET') {
    need(req, '__admin__');
    return send(res, 200, await gwProbe(req, u));
  }
  if (p === '/api/kasir/history' && m === 'GET') {
    const usr = need(req, 'kasir'); expireOrders();
    const l = db.orders.filter(o => o.status === 'confirmed' && (usr.role === 'admin' || o.confirmedBy === usr.id || GW_IDS.includes(o.confirmedBy))).sort((a, b) => b.confirmedAt - a.confirmedAt).slice(0, 40);
    return send(res, 200, { orders: l.map(o => pubOrder(o, false, true)), pending: db.orders.filter(o => o.status === 'pending').length });
  }

  /* keuangan */
  if (p === '/api/keuangan/report' && m === 'GET') { need(req, 'keuangan'); return send(res, 200, report(u.searchParams.get('range'))); }
  if (p === '/api/keuangan/export' && m === 'GET') {
    need(req, 'keuangan'); const r = report(u.searchParams.get('range') || 'semua');
    const csv = 'Tanggal,Transaksi,Tiket,Pemasukan\n' + r.rows.map(x => [x.key, x.trx, x.tiket, x.total].join(',')).join('\n')
      + (r.uji.trx ? '\nPesanan uji (tidak dihitung sebagai pemasukan),' + [r.uji.trx, r.uji.tiket, r.uji.total].join(',') + '\n' : '');
    res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="laporan-pandatix.csv"' }); return res.end(csv);
  }

  /* admin */
  if (p.startsWith('/api/admin/')) {
    need(req, '__admin__');
    if (p === '/api/admin/overview') {
      const k = dayKey();
      return send(res, 200, {
        wahana: WAHANA.map(w => ({ id: w.id, nama: w.nama, kategori: w.kategori })),
        petugas: db.users.filter(x => x.role === 'petugas').map(pubPetugas),
        users: db.users.filter(x => x.role !== 'admin' && x.role !== 'petugas').map(pubUser),
        stats: { scansToday: db.scans.filter(s => dayKey(s.at) === k && s.result === 'ok').length, rejectedToday: db.scans.filter(s => dayKey(s.at) === k && s.result !== 'ok').length, pending: db.orders.filter(o => o.status === 'pending').length, orders: db.orders.length, tickets: db.tickets.length },
        recent: db.scans.slice(-30).reverse()
      });
    }
    if (p === '/api/admin/petugas' && m === 'POST') {
      const b = await readBody(req);
      const name = String(b.name || '').trim().slice(0, 50);
      const un = String(b.username || '').trim().toLowerCase();
      const pw = String(b.password || '');
      if (name.length < 2) throw err(400, 'Nama petugas wajib diisi.');
      if (!/^[a-z0-9_.]{3,20}$/.test(un)) throw err(400, 'Username 3-20 karakter (huruf kecil, angka, titik, garis bawah).');
      if (pw.length < 6) throw err(400, 'Kata sandi minimal 6 karakter.');
      if (!wById(b.wahanaId)) throw err(400, 'Pilih wahana.');
      if (db.users.some(x => x.username === un)) throw err(409, 'Username sudah dipakai.');
      const pt = addUser('petugas', un, name, pw, { wahanaId: b.wahanaId });
      await flushSave();
      return send(res, 201, pubPetugas(pt));
    }
    mm = p.match(/^\/api\/admin\/petugas\/([\w-]+)(?:\/(password|toggle))?$/);
    if (mm) {
      const pt = db.users.find(x => x.id === mm[1] && x.role === 'petugas');
      if (!pt) throw err(404, 'Petugas tidak ditemukan.');
      if (m === 'DELETE') {
        const i0 = db.users.indexOf(pt); if (i0 >= 0) { dropRec('users', pt); db.users.splice(i0, 1) }
        for (const sid of Object.keys(db.sessions)) {
          if (db.sessions[sid] && db.sessions[sid].uid === pt.id) sesDel(sid);
        }
        await flushSave();
        emit(c => c.kind === 'scan' && c.petugasId === pt.id, 'revoked', {});
        return send(res, 200, { ok: true });
      }
      if (mm[2] === 'toggle') {
        pt.active = !pt.active; pt.upd = Date.now();
        await flushSave();
        if (!pt.active) emit(c => c.kind === 'scan' && c.petugasId === pt.id, 'revoked', {});
        return send(res, 200, pubPetugas(pt));
      }
      if (mm[2] === 'password') {
        const pw = String((await readBody(req)).password || '');
        if (pw.length < 6) throw err(400, 'Kata sandi minimal 6 karakter.');
        pt.salt = rnd(8); pt.upd = Date.now();
        pt.pass = hash(pw, pt.salt);
        await flushSave();
        return send(res, 200, { ok: true });
      }
      if (m === 'PATCH') {
        const b = await readBody(req);
        pt.upd = Date.now();
        if (b.name) pt.name = String(b.name).trim().slice(0, 50);
        if (b.wahanaId && b.wahanaId !== pt.wahanaId) {
          if (!wById(b.wahanaId)) throw err(400, 'Wahana tidak valid.');
          pt.wahanaId = b.wahanaId;
          emit(c => c.kind === 'scan' && c.petugasId === pt.id, 'revoked', {});
        }
        if (typeof b.active === 'boolean') pt.active = b.active;
        await flushSave();
        return send(res, 200, pubPetugas(pt));
      }
    }
    if (p === '/api/admin/users' && m === 'POST') {
      const b = await readBody(req); const un = String(b.username || '').trim().toLowerCase();
      if (!/^[a-z0-9_.]{3,20}$/.test(un)) throw err(400, 'Username 3-20 karakter (huruf kecil, angka, titik, garis bawah).');
      if (!['kasir', 'keuangan'].includes(b.role)) throw err(400, 'Peran tidak valid.');
      if (String(b.password || '').length < 6) throw err(400, 'Kata sandi minimal 6 karakter.');
      if (String(b.name || '').trim().length < 2) throw err(400, 'Nama wajib diisi.');
      if (db.users.some(x => x.username === un)) throw err(409, 'Username sudah dipakai.');
      const nu = addUser(b.role, un, String(b.name).trim().slice(0, 50), String(b.password));
      await flushSave();
      return send(res, 201, pubUser(nu));
    }
    mm = p.match(/^\/api\/admin\/users\/([\w-]+)(?:\/(password|toggle))?$/);
    if (mm) {
      const usr = db.users.find(x => x.id === mm[1] && x.role !== 'admin'); if (!usr) throw err(404, 'Akun tidak ditemukan.');
      if (m === 'DELETE') {
        const i1 = db.users.indexOf(usr); if (i1 >= 0) { dropRec('users', usr); db.users.splice(i1, 1) }
        for (const sid of Object.keys(db.sessions)) {
          if (db.sessions[sid] && db.sessions[sid].uid === usr.id) sesDel(sid);
        }
        await flushSave();
        return send(res, 200, { ok: true });
      }
      if (mm[2] === 'toggle') { usr.active = !usr.active; usr.upd = Date.now(); await flushSave(); return send(res, 200, pubUser(usr)); }
      if (mm[2] === 'password') { const pw = String((await readBody(req)).password || ''); if (pw.length < 6) throw err(400, 'Kata sandi minimal 6 karakter.'); usr.salt = rnd(8); usr.pass = hash(pw, usr.salt); usr.upd = Date.now(); await flushSave(); return send(res, 200, { ok: true }); }
    }
    throw err(404, 'Tidak ditemukan');
  }

  /* petugas wahana (scan) */
  if (p.startsWith('/api/scan/')) {
    const asUser = String(u.searchParams.get('u') || '').trim().toLowerCase();
    const usr = needAs(req, asUser, 'petugas');
    let targetWahanaId = usr.wahanaId;
    if (usr.role === 'admin') {
      const targetPt = asUser ? db.users.find(x => x.username === asUser && x.role === 'petugas') : null;
      targetWahanaId = u.searchParams.get('wahanaId') || (targetPt && targetPt.wahanaId) || usr.wahanaId || WAHANA[0].id;
    }
    const w = wById(targetWahanaId);
    if (!w) throw err(400, 'Petugas belum ditugaskan ke wahana.');
    const ptContext = { id: usr.id, name: usr.name, wahanaId: w.id };
    if (p === '/api/scan/me') return send(res, 200, { id: usr.id, name: usr.name, username: usr.username, wahana: { id: w.id, nama: w.nama, kategori: w.kategori }, ...todayStats(ptContext) });
    if (p === '/api/scan/stream') { sse(res); const c = { res, kind: 'scan', petugasId: usr.id }; clients.add(c); req.on('close', () => clients.delete(c)); return; }
    if (p === '/api/scan/redeem' && m === 'POST') { limit('scan' + usr.id, 120, 60e3); const r = await redeem(ptContext, (await readBody(req)).code, ip); return send(res, 200, { ...r, ...todayStats(ptContext) }); }
  }
  throw err(404, 'Tidak ditemukan');
}

/* ---------- halaman demo: dibuka dengan kata sandi dari env DEMO_PASSWORD ---------- */
const DEMO_PW = () => String(process.env.DEMO_PASSWORD || '').trim();
const demoSign = exp => crypto.createHmac('sha256', 'pandatix-demo-v1:' + DEMO_PW()).update(String(exp)).digest('hex');
const demoToken = exp => exp + ':' + demoSign(exp);
function demoOk(req) {
  const v = cookies(req).ptx_demo || '';
  const i = v.indexOf(':'); if (i < 1) return false;
  const exp = +v.slice(0, i);
  return exp > Date.now() && same(v.slice(i + 1), demoSign(exp));
}
const needDev = req => { if (!devOk(req)) throw err(401, 'Masuk sebagai developer terlebih dahulu.'); };
/* halaman developer: kuncinya hanya env DEV_PASSWORD — kode sumber ini terbuka, jadi tidak ada sandi bawaan
   yang bisa dipakai orang lain untuk menghapus data toko */
const DEV_TTL = 30 * 24 * 3600e3;
const DEV_PW = () => String(process.env.DEV_PASSWORD || '').trim();
const devSign = exp => crypto.createHmac('sha256', 'pandatix-dev-v1:' + DEV_PW()).update(String(exp)).digest('hex');
const devToken = exp => exp + ':' + devSign(exp);
function devOk(req) {
  if (!DEV_PW()) return false;
  const v = cookies(req).ptx_dev || '';
  const i = v.indexOf(':'); if (i < 1) return false;
  const exp = +v.slice(0, i);
  return exp > Date.now() && same(v.slice(i + 1), devSign(exp));
}
const demoGate = () => `<!doctype html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>Kata Sandi Demo — PANDATIX</title><style>
:root{--g:#1B6B44;--gd:#124A2F;--ink:#181C19;--line:#E2E6E2;--bg:#F6F4EF}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);
font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:var(--ink);padding:20px}
.card{width:100%;max-width:380px;background:#fff;border:1px solid var(--line);border-radius:20px;padding:26px 22px}
.logo{font-weight:800;letter-spacing:.14em;color:var(--g);font-size:14px}
h1{font-size:22px;margin:6px 0 4px}p{color:#5B635C;margin:0 0 20px;font-size:14px}
label{display:block;font-size:13px;font-weight:600;margin-bottom:6px}
input{width:100%;padding:14px;border:1.5px solid var(--line);border-radius:12px;font:inherit;background:#FCFCFA}
input:focus{outline:none;border-color:var(--g);box-shadow:0 0 0 3px rgba(27,107,68,.14)}
button{width:100%;margin-top:14px;padding:14px;border:0;border-radius:12px;background:var(--g);color:#fff;
font:inherit;font-weight:700;cursor:pointer;min-height:48px}button:hover{background:var(--gd)}
.err{color:#B42318;font-size:13px;margin-top:12px;min-height:18px}
small{display:block;margin-top:18px;color:#7A837B;font-size:12px;text-align:center}
</style></head><body><form class="card" id="f" autocomplete="off">
<div class="logo">PANDATIX</div><h1>Mode Demo</h1>
<p>Lihat alur pembayaran, kasir, scan tiket, admin, dan keuangan tanpa data asli.</p>
<label for="pw">Kata sandi demo</label>
<input id="pw" name="password" type="password" inputmode="text" autocomplete="current-password" placeholder="Kata sandi demo">
<button type="submit">Masuk ke Demo</button><div class="err" id="e" role="alert"></div>
<small>Semua data di halaman demo hanya simulasi.</small>
</form><script>
f.addEventListener('submit',async function(ev){ev.preventDefault();e.textContent='';
try{const r=await fetch('/api/demo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:pw.value})});
if(!r.ok)throw 0;location.href='/demo'}catch(x){e.textContent='Kata sandi demo salah.'}});
</script></body></html>`;

const PAGES = { '/': 'index.html', '/login': 'login.html', '/staff': 'login.html', '/admin': 'admin.html', '/kasir': 'kasir.html', '/keuangan': 'keuangan.html', '/scan': 'scan.html', '/demo': 'demo.html', '/dev': 'dev.html' };
const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x'); let p = decodeURIComponent(u.pathname);
    if (p.startsWith('/api/')) {
      if (req.method !== 'GET' && !String(req.headers['content-type'] || '').includes('json') && req.method !== 'DELETE' && p !== '/api/demo-out' && p !== '/api/payments/midtrans/webhook' && p !== '/api/payments/tripay/callback' && p !== '/api/payments/xendit/webhook') throw err(415, 'Content-Type harus JSON');
      return await api(req, res, u);
    }
    const pp = p.replace(/\/$/, '') || '/';
    if ((pp === '/demo' || pp === '/demo.html') && !demoOk(req)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(demoGate());
    }
    let file = PAGES[p.replace(/\/$/, '') || '/'];
    if (/^\/scan\/[a-z0-9_.]{3,20}$/i.test(p.replace(/\/$/, ''))) file = 'scan.html';
    if (/^\/s\/[\w-]{10,}$/.test(p)) file = 'scan.html';
    if (!file) { file = p.slice(1); if (file.includes('..')) throw err(400, 'Bad path'); }
    const fp = path.join(PUB, file);
    if (!fp.startsWith(PUB) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) throw err(404, 'Halaman tidak ditemukan');
    const ext = path.extname(fp);
    const type = MIME[ext] || 'application/octet-stream';
    const size = fs.statSync(fp).size;
    const base = { 'Content-Type': type, 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Accept-Ranges': 'bytes' };
    const range = req.headers.range;
    if (range && /^bytes=\d*-\d*$/.test(range)) {
      const [s, e] = range.replace('bytes=', '').split('-');
      let start = s ? parseInt(s, 10) : 0;
      let end = e ? parseInt(e, 10) : size - 1;
      if (isNaN(start) || isNaN(end) || start > end || start >= size) { res.writeHead(416, { ...base, 'Content-Range': `bytes */${size}` }); return res.end(); }
      if (end >= size) end = size - 1;
      res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
      return fs.createReadStream(fp, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...base, 'Content-Length': size });
    fs.createReadStream(fp).pipe(res);
  } catch (e) {
    if (res.headersSent) return res.end();
    const status = e.status || 500; if (status === 500) console.error(e);
    if (req.url.startsWith('/api/')) send(res, status, { error: e.message }); else { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(e.message); }
  }
});
async function start() {
  await loadDatabase();
  if (!db.users.length) {
    const ap = process.env.ADMIN_PASSWORD || 'admin123';
    addUser('admin', 'admin', 'Administrator', ap);
    addUser('kasir', 'kasir01', 'Hendra Setiawan', 'kasir123');
    addUser('keuangan', 'keuangan01', 'Hendra Setiawan', 'keuangan123');
    addUser('petugas', 'petugas01', 'Budi Santoso', 'petugas123', { wahanaId: WAHANA[0].id });
    console.log('Akun awal dibuat: admin, kasir01, keuangan01, petugas01. Sandinya sandi bawaan yang ada di kode sumber — ganti semuanya sekarang lewat /admin (tab Tim); akun staf dikunci sampai diganti.');
    await flushSave();
  }
  server.listen(PORT, () => console.log('PANDATIX berjalan di port ' + PORT + ' dengan database Supabase'));
}
process.on('SIGINT', async () => { try { await flushSave(); } catch (e) { } process.exit(0); });
process.on('SIGTERM', async () => { try { await flushSave(); } catch (e) { } process.exit(0); });
start().catch(e => { console.error('Startup gagal:', e.message); process.exit(1); });
