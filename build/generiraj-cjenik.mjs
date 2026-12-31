// Generira cjenik/index.html iz cjenik_usluga_web.csv + cjenik-postavke.json.
// Pokreće ga Vercel kod svake objave (npm run build).
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const csv = readFileSync(join(root, 'cjenik_usluga_web.csv'), 'utf8').replace(/^\uFEFF/, '');
const cfg = JSON.parse(readFileSync(join(root, 'cjenik-postavke.json'), 'utf8'));
const tpl = readFileSync(join(root, 'build', 'cjenik-predlozak.html'), 'utf8');

const rows = csv
  .split(/\r?\n/)
  .slice(1)
  .filter((l) => l.trim() !== '')
  .map((l) => {
    const [naziv, nova, poseban, sidrena] = l.split(';');
    return { naziv: naziv.trim(), nova: nova.trim(), poseban: (poseban || 'NE').trim(), sidrena: (sidrena || '').trim() };
  });
if (rows.length === 0) throw new Error('Cjenik je prazan – prekidam da se ne objavi prazna stranica.');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const eur = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error('Neispravna cijena u CSV-u: ' + v);
  return n.toLocaleString('hr-HR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
};
const kat = (n) => (/^Radni sat/i.test(n) ? 'Radni sati' : /gum|felg|balansir/i.test(n) ? 'Gume i felge' : 'Ostali radovi');
const datumS = cfg.sidreni_datum || '';

let sekcije = '';
const ponude = [];
for (const k of ['Radni sati', 'Gume i felge', 'Ostali radovi']) {
  const grp = rows.filter((r) => kat(r.naziv) === k);
  if (!grp.length) continue;
  const trs = grp
    .map((r) => {
      const pos = r.poseban === 'DA' ? '<span class="tag">Poseban oblik prodaje</span>' : '';
      return `        <tr><td>${esc(r.naziv)}${pos}</td><td class="num" data-label="Nova cijena">${eur(r.nova)}</td><td class="num base" data-label="Sidrena cijena (${datumS})">${eur(r.sidrena)}</td></tr>`;
    })
    .join('\n');
  sekcije += `
    <h2 class="anton">${k}</h2>
    <div class="tbl"><table>
      <thead><tr><th>Usluga</th><th class="num">Nova cijena</th><th class="num">Sidrena cijena (${datumS})</th></tr></thead>
      <tbody>
${trs}
      </tbody>
    </table></div>
`;
  for (const r of grp) {
    ponude.push(
      JSON.stringify({
        '@type': 'Offer',
        name: r.naziv,
        price: Number(r.nova).toFixed(2),
        priceCurrency: 'EUR',
        priceSpecification: { '@type': 'PriceSpecification', price: Number(r.nova).toFixed(2), priceCurrency: 'EUR', valueAddedTaxIncluded: true },
      })
    );
  }
}

// Arhiva: zadnja 3 spremljena cjenika (cjenik-arhiva/cjenik_GGGG-MM-DD_SS-MM-ss.csv)
const arhivaDir = join(root, 'cjenik-arhiva');
let arhiva = [];
try {
  arhiva = readdirSync(arhivaDir).filter((n) => /^cjenik_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}(-\d{2})?\.csv$/.test(n)).sort().reverse().slice(0, 3);
} catch {}
const arhivaOznaka = (n) => {
  const m = n.match(/^cjenik_(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})/);
  return `${m[3]}.${m[2]}.${m[1]}. u ${m[4]}:${m[5]}`;
};
let arhivaHtml = '';
if (arhiva.length) {
  const li = arhiva
    .map((n, i) => `      <li><a href="/cjenik-arhiva/${n}" download>Cjenik od ${arhivaOznaka(n)}</a>${i === 0 ? ' <span class="tag">trenutni</span>' : ''}</li>`)
    .join('\n');
  arhivaHtml = `
    <h2 class="anton">Zadnji cjenici</h2>
    <p>Zadnj${arhiva.length === 1 ? 'i spremljeni cjenik' : 'a ' + arhiva.length + ' spremljena cjenika'}, od najnovijeg:</p>
    <ul class="arhiva">
${li}
    </ul>
    <p><a class="btn-zip" href="/cjenik-arhiva/zadnji-cjenici.zip" download>⬇ Preuzmi sve (ZIP)</a></p>
`;
}

const sada = new Date();
const html = tpl
  .replace('{{ARHIVA}}', arhivaHtml)
  .replace('{{SEKCIJE}}', sekcije)
  .replace('{{PONUDE}}', ponude.join(',\n        '))
  .replaceAll('{{SIDRENI_DATUM}}', datumS)
  .replace('{{DATUM}}', sada.toLocaleDateString('hr-HR', { timeZone: 'Europe/Zagreb' }))
  .replace('{{GODINA}}', String(sada.getFullYear()));

mkdirSync(join(root, 'cjenik'), { recursive: true });
writeFileSync(join(root, 'cjenik', 'index.html'), html);
console.log(`cjenik/index.html generiran: ${rows.length} stavki, sidrena cijena ${datumS}`);

// Vercel objavljuje sadržaj mape "public": složi u nju sve datoteke stranice.
const out = join(root, 'public');
const izostavi = new Set(['public', 'api', 'build', 'node_modules', '.git', '.vercel', 'package.json', 'package-lock.json', 'vercel.json', '.gitignore', '.gitattributes']);
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const ime of readdirSync(root)) {
  if (izostavi.has(ime)) continue;
  cpSync(join(root, ime), join(out, ime), { recursive: true });
}
console.log('Datoteke stranice kopirane u public/:', readdirSync(out).join(', '));

// ZIP sa zadnja 3 cjenika (bez sažimanja, dovoljno za male CSV datoteke)
if (arhiva.length) {
  const crcTab = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTab[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const lokalni = [];
  const centralni = [];
  let pomak = 0;
  for (const n of arhiva) {
    const m = n.match(/^cjenik_(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})/).slice(1).map(Number);
    const dosDatum = ((m[0] - 1980) << 9) | (m[1] << 5) | m[2];
    const dosVrijeme = (m[3] << 11) | (m[4] << 5);
    let podaci = readFileSync(join(arhivaDir, n));
    // BOM da Excel ispravno prikaže č, ć, ž
    if (!(podaci[0] === 0xef && podaci[1] === 0xbb && podaci[2] === 0xbf)) podaci = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), podaci]);
    const ime = Buffer.from(n, 'utf8');
    const crc = crc32(podaci);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(dosVrijeme, 10); lh.writeUInt16LE(dosDatum, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(podaci.length, 18); lh.writeUInt32LE(podaci.length, 22); lh.writeUInt16LE(ime.length, 26); lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(dosVrijeme, 12); ch.writeUInt16LE(dosDatum, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(podaci.length, 20); ch.writeUInt32LE(podaci.length, 24); ch.writeUInt16LE(ime.length, 28);
    ch.writeUInt32LE(pomak, 42);
    lokalni.push(lh, ime, podaci);
    centralni.push(ch, ime);
    pomak += lh.length + ime.length + podaci.length;
  }
  const cd = Buffer.concat(centralni);
  const kraj = Buffer.alloc(22);
  kraj.writeUInt32LE(0x06054b50, 0); kraj.writeUInt16LE(arhiva.length, 8); kraj.writeUInt16LE(arhiva.length, 10);
  kraj.writeUInt32LE(cd.length, 12); kraj.writeUInt32LE(pomak, 16);
  mkdirSync(join(out, 'cjenik-arhiva'), { recursive: true });
  writeFileSync(join(out, 'cjenik-arhiva', 'zadnji-cjenici.zip'), Buffer.concat([...lokalni, cd, kraj]));
  console.log('ZIP sa zadnjim cjenicima:', arhiva.join(', '));
}
