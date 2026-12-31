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

const sada = new Date();
const html = tpl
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
