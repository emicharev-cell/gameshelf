// Publica o retira la estantería de quien abre un aviso (issue) con el botón «Publicar» de la web.
// Lo ejecuta .github/workflows/publicar.yml. El texto del aviso es de un desconocido: se lee del archivo del evento,
// nunca pasa por la consola, y solo se guarda si se descifra y queda limpio. Cada persona solo puede tocar SU archivo.
import fs from 'node:fs';
import { decode } from '../js/codec.js';

const ev = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
const login = String(ev.issue?.user?.login || '').toLowerCase();
const finish = (ok, message) => { fs.writeFileSync(process.env.RESULT_FILE || 'result.txt', message); console.log(ok ? 'OK' : 'RECHAZADO', login, '·', message); };
if (!/^[a-z0-9-]{1,39}$/.test(login)) { finish(false, 'Usuario no válido.'); process.exit(0); }
const dir = new URL('../data/users/', import.meta.url), file = new URL(`${login}.json`, dir);

if (ev.issue.title.startsWith('[GameShelf] Retirar')) {
  fs.rmSync(file, { force: true });
  finish(true, 'Listo: tu estantería ya no está publicada. Puede tardar unos minutos en desaparecer. 👋');
} else {
  try {
    const m = /GS1[A-Za-z0-9_-]{20,}/.exec(ev.issue.body || '');
    if (!m) throw new Error('No encuentro el código de tu estantería en el mensaje. Vuelve a pulsar «Publicar» en la web y pega aquí lo que te copia.');
    const c = await decode(m[0]);
    if (c.full) throw new Error('Ese código es una copia privada, no uno para publicar.');
    if (!c.games.length) throw new Error('La estantería está vacía.');
    if (m[0].length > 200_000) throw new Error('La estantería es demasiado grande.');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ login, name: c.name, games: c.games.length, published_at: new Date().toISOString(), code: m[0] }));
    finish(true, `✅ ¡Publicada! ${c.games.length} juegos.\n\nTu dirección fija: https://emicharev-cell.github.io/gameshelf/#u=${login}\n\nPara actualizarla, pulsa otra vez «Publicar o actualizar» en la web.`);
  } catch (e) { finish(false, '❌ No he podido publicarla. ' + e.message); }
}
