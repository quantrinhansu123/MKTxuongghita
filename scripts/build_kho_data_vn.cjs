// Chuẩn hóa dữ liệu "Kho data VN" từ các CSV xuất từ Google Sheet.
// Dùng: node scripts/build_kho_data_vn.cjs <thư-mục-csv> [đầu-ra.json]
const fs = require('fs');
const path = require('path');

const SHEETS = [
  { region: 'HCM', file: 's_0.csv' },
  { region: 'Đà Nẵng', file: 's_1491525513.csv' },
  { region: 'Hòa Bình', file: 's_1292074025.csv' },
];

function parseCSV(t) {
  const rows = []; let r = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { r.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; r.push(f); f = ''; rows.push(r); r = []; }
    else f += c;
  }
  if (f || r.length) { r.push(f); rows.push(r); }
  return rows;
}

const MOBILE = /^0(3|5|7|8|9)\d{8}$/;
const LANDLINE = /^02\d{9}$/;
const isValid = (d) => MOBILE.test(d) || LANDLINE.test(d);

// Đầu số di động 11 số cũ -> 10 số mới (chuyển đổi 2018)
const OLD_PREFIX = {
  '0120': '070', '0121': '079', '0122': '077', '0126': '076', '0128': '078',
  '0123': '083', '0124': '084', '0125': '085', '0127': '081', '0129': '082',
  '0162': '032', '0163': '033', '0164': '034', '0165': '035', '0166': '036', '0167': '037', '0168': '038', '0169': '039',
  '0186': '056', '0188': '058', '0199': '059',
};

function fixOne(d) {
  if (!d) return '';
  if (d.length === 10 && /^(12|16|18|199)/.test(d)) d = '0' + d;  // mất số 0 đầu của số 11 số cũ
  if (d.length === 11 && OLD_PREFIX[d.slice(0, 4)]) d = OLD_PREFIX[d.slice(0, 4)] + d.slice(4);
  if (d.startsWith('84') && (d.length === 11 || d.length === 12)) d = '0' + d.slice(2);
  if (isValid(d)) return d;
  if (d.length === 9 && /^[35789]/.test(d)) d = '0' + d;            // mất số 0 đầu (di động)
  else if (d.length === 10 && d.startsWith('2')) d = '0' + d;       // mất số 0 đầu (bàn)
  return isValid(d) ? d : '';
}

// Tách chuỗi số dài thành nhiều SĐT liên tiếp (vd: 09189804570939907457...)
function splitDigits(d) {
  const out = []; let i = 0;
  while (i < d.length) {
    let took = false;
    for (const len of d.startsWith('02', i) || d.substr(i, 2) === '02' ? [11, 10] : [10, 11]) {
      const chunk = d.substr(i, len);
      if (chunk.length === len && isValid(chunk)) { out.push(chunk); i += len; took = true; break; }
    }
    if (!took) i++;
  }
  return out;
}

function normalizePhones(raw) {
  const text = String(raw || '').replace(/ /g, ' ');
  const tokens = text.split(/[\/;\n|]|\s-\s|-{1,}|\s{2,}|\s+và\s+/i);
  const found = [];
  const push = (p) => { if (p && !found.includes(p)) found.push(p); };
  for (const tk of tokens) {
    const digits = tk.replace(/\D/g, '');
    if (!digits) continue;
    const one = fixOne(digits);
    if (one) { push(one); continue; }
    // thử từng cụm cách nhau bởi khoảng trắng
    const chunks = tk.trim().split(/\s+/).map((c) => c.replace(/\D/g, '')).filter(Boolean);
    let any = false;
    if (chunks.length > 1) for (const c of chunks) { const p = fixOne(c); if (p) { push(p); any = true; } }
    if (any) continue;
    if (digits.length > 11) splitDigits(digits).forEach(push);
  }
  // Ưu tiên số di động lên trước số bàn
  return [...found.filter((p) => !p.startsWith('02')), ...found.filter((p) => p.startsWith('02'))];
}

function main() {
  const dir = process.argv[2];
  const out = process.argv[3] || path.join(__dirname, '..', 'data', 'kho_data_vn.json');
  if (!dir) { console.error('Thiếu thư mục CSV'); process.exit(1); }
  const result = [];
  for (const { region, file } of SHEETS) {
    const rows = parseCSV(fs.readFileSync(path.join(dir, file), 'utf8').replace(/^﻿/, ''));
    const h = rows.findIndex((r) => r.includes('Tên khách hàng'));
    const hd = rows[h];
    const idx = (n) => hd.indexOf(n);
    let withPhone = 0, total = 0;
    for (const r of rows.slice(h + 1)) {
      const name = (r[idx('Tên khách hàng')] || '').trim();
      if (!name) continue;
      total++;
      const rawPhone = (r[idx('Điện thoại')] || '').trim();
      const phones = normalizePhones(rawPhone);
      if (phones.length) withPhone++;
      result.push({
        region,
        code: (r[idx('Mã khách hàng')] || '').trim(),
        name,
        address: (r[idx('Địa chỉ')] || '').replace(/\s*\n\s*/g, ' | ').trim(),
        phone: phones[0] || '',
        phones,
        raw_phone: rawPhone,
      });
    }
    console.log(`${region}: ${total} dòng, ${withPhone} có SĐT hợp lệ`);
  }
  fs.writeFileSync(out, JSON.stringify(result, null, 1), 'utf8');
  console.log('Đã ghi', result.length, 'dòng ->', out);
}
if (require.main === module) main();
module.exports = { normalizePhones };
