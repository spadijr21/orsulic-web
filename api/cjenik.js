// Vercel funkcija za admin cjenika.
// Potrebne varijable okruženja (Vercel → Settings → Environment Variables):
//   ADMIN_PASSWORD  – lozinka za admin
//   GITHUB_TOKEN    – fine-grained token s pravom "Contents: Read and write" samo za repozitorij orsulic-web
import crypto from 'node:crypto';

const OWNER = 'spadijr21';
const REPO = 'orsulic-web';
const BRANCH = 'main';
const CSV_PATH = 'cjenik_usluga_web.csv';
const CFG_PATH = 'cjenik-postavke.json';
const HEADER = 'naziv_usluge;maloprodajna_cijena;poseban_oblik_prodaje;bazna_cijena';
const ARHIVA_DIR = 'cjenik-arhiva';
const ARHIVA_BROJ = 3; // koliko zadnjih cjenika se čuva

// Ime arhivske datoteke prema trenutnom vremenu u Hrvatskoj, npr. cjenik_2026-12-31_14-05.csv
function arhivaIme(d = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Zagreb', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(d).map((x) => [x.type, x.value])
  );
  return `cjenik_${p.year}-${p.month}-${p.day}_${p.hour}-${p.minute}-${p.second}.csv`;
}

async function listArhiva() {
  try {
    const j = await gh(`/repos/${OWNER}/${REPO}/contents/${ARHIVA_DIR}?ref=${BRANCH}`);
    return j.filter((f) => f.type === 'file' && /^cjenik_.*\.csv$/.test(f.name)).map((f) => f.name).sort();
  } catch (e) {
    if (String(e.message).startsWith('GitHub 404')) return [];
    throw e;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

async function gh(path, opts = {}) {
  const res = await fetch('https://api.github.com' + path, {
    ...opts,
    headers: {
      Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'orsulic-cjenik-admin',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!res.ok) throw new Error('GitHub ' + res.status + ': ' + (await res.text()).slice(0, 300));
  return res.json();
}

async function readRepoFile(path) {
  const j = await gh(`/repos/${OWNER}/${REPO}/contents/${encodeURIComponent(path)}?ref=${BRANCH}`);
  return Buffer.from(j.content, 'base64').toString('utf8');
}

function parseCsv(text) {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .slice(1)
    .filter((l) => l.trim() !== '')
    .map((l) => {
      const [naziv, nova, poseban, sidrena] = l.split(';');
      return { naziv: naziv || '', nova: nova || '', poseban: (poseban || 'NE').trim(), sidrena: sidrena || '' };
    });
}

function parsePrice(v) {
  const s = String(v ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(s)) return null;
  return Number(s).toFixed(2);
}

function validate(body) {
  const errors = [];
  let datum = String(body.sidreniDatum || '').trim();
  const m = datum.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})\.?$/);
  if (!m) errors.push('Datum sidrene cijene mora biti u obliku 10.09.2026.');
  else datum = `${m[1].padStart(2, '0')}.${m[2].padStart(2, '0')}.${m[3]}.`;

  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (rows.length === 0) errors.push('Cjenik ne može biti prazan.');
  if (rows.length > 300) errors.push('Previše stavki.');
  const clean = rows.map((r, i) => {
    const n = i + 1;
    const naziv = String(r.naziv ?? '').replace(/\s+/g, ' ').trim();
    if (!naziv) errors.push(`Red ${n}: upišite naziv usluge.`);
    if (/[;\r\n]/.test(naziv)) errors.push(`Red ${n}: naziv ne smije sadržavati znak ";".`);
    if (naziv.length > 200) errors.push(`Red ${n}: naziv je predug.`);
    const nova = parsePrice(r.nova);
    const sidrena = parsePrice(r.sidrena);
    if (nova === null) errors.push(`Red ${n}: nova cijena nije ispravan broj.`);
    if (sidrena === null) errors.push(`Red ${n}: sidrena cijena nije ispravan broj.`);
    const poseban = r.poseban === 'DA' ? 'DA' : 'NE';
    return { naziv, nova, poseban, sidrena };
  });
  return { errors, datum, rows: clean };
}

function toCsv(rows) {
  return [HEADER, ...rows.map((r) => [r.naziv, r.nova, r.poseban, r.sidrena].join(';'))].join('\n') + '\n';
}

async function commitFiles(files, message) {
  const base = `/repos/${OWNER}/${REPO}`;
  const ref = await gh(`${base}/git/ref/heads/${BRANCH}`);
  const parentSha = ref.object.sha;
  const parent = await gh(`${base}/git/commits/${parentSha}`);
  const tree = await gh(`${base}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: parent.tree.sha,
      tree: files.map((f) =>
        f.delete
          ? { path: f.path, mode: '100644', type: 'blob', sha: null }
          : { path: f.path, mode: '100644', type: 'blob', content: f.content }
      ),
    }),
  });
  const commit = await gh(`${base}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({ message, tree: tree.sha, parents: [parentSha] }),
  });
  await gh(`${base}/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha }) });
  return commit.sha;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Nedopuštena metoda.' });
  if (!process.env.ADMIN_PASSWORD || !process.env.GITHUB_TOKEN) {
    return res.status(500).json({ error: 'Admin još nije podešen (nedostaju ADMIN_PASSWORD ili GITHUB_TOKEN u Vercelu).' });
  }
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  if (!safeEqual(body.password || '', process.env.ADMIN_PASSWORD)) {
    await sleep(1500);
    return res.status(401).json({ error: 'Pogrešna lozinka.' });
  }

  try {
    if (body.action === 'load') {
      const [csv, cfg] = await Promise.all([readRepoFile(CSV_PATH), readRepoFile(CFG_PATH)]);
      return res.status(200).json({ rows: parseCsv(csv), sidreniDatum: JSON.parse(cfg).sidreni_datum || '' });
    }
    if (body.action === 'save') {
      const v = validate(body);
      if (v.errors.length) return res.status(400).json({ error: v.errors.join('\n') });
      const csvNovi = toCsv(v.rows);
      const novoIme = arhivaIme();
      const postojece = (await listArhiva()).filter((n) => n !== novoIme);
      const zaBrisanje = postojece.slice(0, Math.max(0, postojece.length - (ARHIVA_BROJ - 1)));
      const sha = await commitFiles(
        [
          { path: CSV_PATH, content: csvNovi },
          { path: CFG_PATH, content: JSON.stringify({ sidreni_datum: v.datum }, null, 2) + '\n' },
          { path: `${ARHIVA_DIR}/${novoIme}`, content: csvNovi },
          ...zaBrisanje.map((n) => ({ path: `${ARHIVA_DIR}/${n}`, delete: true })),
        ],
        `Cjenik izmijenjen preko admina (${v.rows.length} stavki, sidrena cijena ${v.datum})`
      );
      return res.status(200).json({ ok: true, commit: sha });
    }
    return res.status(400).json({ error: 'Nepoznata radnja.' });
  } catch (e) {
    return res.status(502).json({ error: 'Greška pri spremanju na GitHub: ' + e.message });
  }
}
