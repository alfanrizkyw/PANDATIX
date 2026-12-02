'use strict';
const path = require('path');
const zlib = require('zlib');

let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch (e) { }

/* Konfigurasi SMTP bisa datang dari env (deploy awal) atau dari panel admin (db.mail). */
let cfg = null;
function setConfig(c) { cfg = (c && typeof c === 'object') ? c : null; }
function val(key, env, dflt) {
  if (cfg && cfg[key] !== undefined && cfg[key] !== null && String(cfg[key]).trim() !== '') return cfg[key];
  const e = process.env[env];
  return (e === undefined || e === null || String(e).trim() === '') ? dflt : e;
}
function configured() {
  return !!nodemailer && !!String(val('user', 'SMTP_USER', '')).trim() && !!String(val('pass', 'SMTP_PASS', '')).trim();
}
function makeTransporter() {
  return nodemailer.createTransport({
    host: String(val('host', 'SMTP_HOST', 'smtp.gmail.com')),
    port: +val('port', 'SMTP_PORT', 465),
    secure: String(val('secure', 'SMTP_SECURE', 'true')) !== 'false',
    auth: { user: val('user', 'SMTP_USER', ''), pass: val('pass', 'SMTP_PASS', '') },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });
}
function fromAddr() {
  const f = String(val('from', 'SMTP_FROM', '')).trim();
  return f ? `"PANDATIX · Lembah Pandawa" <${f}>` : `"PANDATIX · Lembah Pandawa" <${val('user', 'SMTP_USER', '')}>`;
}

/* ---------- QR PNG server-side (pakai lib yang sama dengan frontend) ---------- */
let qrcode = null;
try { qrcode = require(path.join(__dirname, 'public', 'vendor', 'qrcode.js')); } catch (e) { }

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}
function qrPng(text, scale, quiet) {
  if (!qrcode) return null;
  try {
    const q = qrcode(0, 'M'); q.addData(String(text)); q.make();
    const n = q.getModuleCount(), s = (n + quiet * 2) * scale;
    const stride = 1 + s * 4;
    const raw = Buffer.alloc(s * stride, 0xFF); // RGBA putih opak
    for (let y = 0; y < s; y++) raw[y * stride] = 0; // filter byte 0 (None)
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (!q.isDark(r, c)) continue;
      const y0 = (r + quiet) * scale, x0 = (c + quiet) * scale;
      for (let y = y0; y < y0 + scale; y++) {
        const row = y * stride + 1;
        for (let x = x0; x < x0 + scale; x++) raw[row + x * 4] = raw[row + x * 4 + 1] = raw[row + x * 4 + 2] = 0;
      }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(s, 0); ihdr.writeUInt32BE(s, 4); ihdr[8] = 8; ihdr[9] = 6; // depth 8, color RGBA
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  } catch (e) { return null; }
}

/* ---------- helper ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = n => 'Rp ' + Math.round(n).toLocaleString('id-ID');
const wib = t => new Date(+t + 7 * 3600e3);
const BF = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const HF = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
function fDate(t) { const d = wib(t); return d.getUTCDate() + ' ' + BF[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }
function fTime(t) { const d = wib(t); return String(d.getUTCHours()).padStart(2, '0') + '.' + String(d.getUTCMinutes()).padStart(2, '0'); }

async function sendTicketsEmail(order) {
  if (!configured()) return false;
  if (!order || !order.email) return false;
  const host = (order.host && /^[\w.:-]+$/.test(String(order.host))) ? String(order.host) : 'pandatix.vercel.app';
  const link = `https://${host}/#/tiket?id=${encodeURIComponent(order.id)}&key=${encodeURIComponent(order.key)}`;
  const qr = qrPng(link, 8, 4);
  const nTiket = order.items.reduce((s, i) => s + i.qty, 0);
  const rows = order.items.map(i => `
    <tr><td style="padding:9px 0;border-bottom:1px solid #E4ECE6;color:#4A524D;font-size:14px">${esc(i.name)} <span style="color:#8A938D;font-size:12.5px">× ${i.qty}</span></td>
    <td align="right" style="padding:9px 0;border-bottom:1px solid #E4ECE6;color:#181C19;font-weight:700;font-size:14px;white-space:nowrap">${rp(i.price * i.qty)}</td></tr>`).join('');
  const n = order.nama.split(' ').slice(-1)[0] || order.nama;
  const html = `<div style="background:#F3F6F3;padding:28px 14px;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif">
  <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E1EAE3;border-radius:20px;overflow:hidden">
    <div style="background:linear-gradient(135deg,#12482E,#1B6B44);padding:26px 28px">
      <div style="color:#A9E4C6;font-size:11px;font-weight:700;letter-spacing:.22em">LEMBAH PANDAWA</div>
      <div style="color:#FFFFFF;font-size:24px;font-weight:800;letter-spacing:-.02em;margin-top:4px">Tiket Kamu Sudah Terbit</div>
    </div>
    <div style="padding:28px">
      <p style="margin:0 0 18px;color:#4A524D;font-size:14.5px;line-height:1.6">Halo <b style="color:#181C19">${esc(order.nama)}</b>, pembayaran kamu sudah <b style="color:#1B6B44">dikonfirmasi</b>. Simpan email ini dan tunjukkan QR di bawah di pintu masuk setiap wahana.</p>
      <div style="background:#E4F3EA;border:1.5px solid #C2E3D0;border-radius:14px;padding:16px 20px;text-align:center">
        <div style="font-size:11px;font-weight:700;letter-spacing:.14em;color:#4F9C74">KODE BOOKING</div>
        <div style="font-size:27px;font-weight:800;letter-spacing:.12em;color:#12482E;font-family:ui-monospace,Menlo,Consolas,monospace;margin-top:4px">${esc(order.code)}</div>
        <div style="font-size:12px;color:#4F9C74;margin-top:6px">${nTiket} tiket · ${HF[wib(order.confirmedAt || order.createdAt).getUTCDay()]}, ${fDate(order.confirmedAt || order.createdAt)} · ${fTime(order.confirmedAt || order.createdAt)} WIB</div>
      </div>
      ${qr ? `<div style="text-align:center;margin:22px 0"><img src="cid:qr-tiket" width="200" height="200" alt="QR tiket" style="border:1.5px solid #E1EAE3;border-radius:14px;background:#fff"/></div>` : ''}
      <div style="text-align:center;margin:0 0 22px"><a href="${link}" style="display:inline-block;background:linear-gradient(180deg,#1F7449,#175A39);color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:12px 26px;border-radius:999px">Buka Halaman Tiket</a></div>
      <table width="100%" cellpadding="0" cellspacing="0" style="border-top:1.5px solid #E1EAE3;margin-top:6px">${rows}
        <tr><td style="padding:10px 0 4px;color:#7B837E;font-size:13px">Biaya admin loket</td><td align="right" style="padding:10px 0 4px;color:#181C19;font-weight:600;font-size:13.5px">${rp(order.fee)}</td></tr>
        <tr><td style="padding:8px 0;color:#181C19;font-weight:700;font-size:15px">Total</td><td align="right" style="padding:8px 0;color:#1B6B44;font-weight:800;font-size:19px">${rp(order.total)}</td></tr>
      </table>
      <p style="margin:20px 0 0;font-size:12px;color:#8A938D;line-height:1.6">Tiket berlaku hari ini sesuai tanggal tertera. Kalau QR tidak terbuka di aplikasi email, klik tombol di atas. Sampai jumpa di Lembah Pandawa!</p>
    </div>
    <div style="background:#FBFCFB;border-top:1px solid #E1EAE3;padding:16px 28px;text-align:center;font-size:11.5px;color:#9AA39D">PANDATIX · Sistem Tiket Lembah Pandawa</div>
  </div></div>`;
  const text = `Halo ${order.nama},\n\nPembayaran kamu sudah dikonfirmasi. Kode booking kamu:\n\n  ${order.code}\n\n${nTiket} tiket · ${HF[wib(order.confirmedAt || order.createdAt).getUTCDay()]}, ${fDate(order.confirmedAt || order.createdAt)}\n\nBuka halaman tiket kamu di:\n${link}\n\nTunjukkan QR di email ini ke petugas di pintu wahana.\n\n- PANDATIX · Lembah Pandawa`;
  const transporter = makeTransporter();
  const info = await transporter.sendMail({
    from: fromAddr(),
    to: order.email,
    subject: `Tiket PANDATIX kamu sudah terbit · ${order.code}`,
    text,
    html,
    attachments: qr ? [{ filename: 'qr-tiket-pandatix.png', content: qr, cid: 'qr-tiket', contentDisposition: 'inline' }] : []
  });
  return !!info;
}

async function testEmail(to) {
  if (!configured()) { const e = new Error('Pengaturan email belum lengkap.'); e.status = 400; throw e; }
  const info = await makeTransporter().sendMail({
    from: fromAddr(),
    to,
    subject: 'Tes Email PANDATIX',
    text: 'Pengaturan email PANDATIX aktif. QR & kode booking akan terkirim dari alamat ini.',
    html: `<div style="background:#F3F6F3;padding:28px 14px;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif">
  <div style="max-width:480px;margin:0 auto;background:#FFFFFF;border:1px solid #E1EAE3;border-radius:18px;overflow:hidden">
    <div style="background:linear-gradient(135deg,#12482E,#1B6B44);padding:22px 26px"><div style="color:#A9E4C6;font-size:11px;font-weight:700;letter-spacing:.22em">PANDATIX</div><div style="color:#FFFFFF;font-size:20px;font-weight:800;margin-top:4px">Tes Email Berhasil</div></div>
    <div style="padding:24px 26px;color:#4A524D;font-size:14.5px;line-height:1.6">Pengaturan email PANDATIX kamu aktif. QR &amp; kode booking pesanan akan terkirim otomatis dari alamat ini setelah kasir mengonfirmasi pembayaran.</div>
  </div></div>`
  });
  return !!info;
}

module.exports = { sendTicketsEmail, testEmail, setConfig, qrPng };
