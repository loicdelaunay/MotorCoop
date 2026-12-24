/**
 * Trouve le bloc « server » de nginx qui répond pour un domaine en HTTPS, et y ajoute une ligne include.
 *
 *   nginx -T | node nginx-site.mjs --domain exemple.fr --snippet /etc/nginx/snippets/moto-coop.conf [--port 443] [--out fichier]
 *
 * Ne modifie rien lui-même : le fichier corrigé est écrit dans --out, setup.sh fait la suite.
 * Première ligne affichée, le verdict ; ensuite, un bloc par ligne : « fichier<TAB>ligne<TAB>noms ».
 *   ok         un seul bloc possible, --out contient son fichier avec la ligne en plus
 *   present    ce bloc inclut déjà le fichier du jeu
 *   redirect   le bloc renvoie tout ailleurs : une ligne de plus n'y servirait à rien
 *   ambiguous  plusieurs blocs possibles
 *   none       aucun ; les blocs affichés sont ceux qui écoutent sur ce port
 */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Laissé en fin de ligne : uninstall.sh et les relances reconnaissent notre ajout. */
export const MARK = '# MotorCoop (deploy/setup.sh)';

/** Découpe la sortie de « nginx -T » : chemin → contenu. Le premier fichier est la configuration principale. */
export function splitDump(dump) {
  const files = new Map();
  const heads = [...dump.matchAll(/^# configuration file (.+):\n/gm)];
  heads.forEach((h, i) => {
    // nginx ajoute un retour à la ligne après chaque fichier
    const text = dump.slice(h.index + h[0].length, heads[i + 1]?.index ?? dump.length).replace(/\n$/, '');
    if (!files.has(h[1])) files.set(h[1], text);
  });
  return files;
}

/** Arbre des directives : { name, args, at, block, close } ; at et close sont des positions dans le texte. */
export function parse(text) {
  let i = 0;
  const skipLua = () => {
    // le Lua d'OpenResty a ses propres accolades : on saute jusqu'à celle qui équilibre
    for (let depth = 1; i < text.length && depth > 0; i++) depth += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0;
  };
  const readBlock = () => {
    const items = [];
    let words = [];
    let at = 0;
    while (i < text.length) {
      const c = text[i];
      if (/\s/.test(c)) i++;
      else if (c === '#') while (i < text.length && text[i] !== '\n') i++;
      else if (c === ';') {
        i++;
        if (words.length) items.push({ name: words[0], args: words.slice(1), at });
        words = [];
      } else if (c === '{') {
        i++;
        const item = { name: words[0] ?? '', args: words.slice(1), at, block: [], close: 0 };
        if (/_by_lua_block$/.test(item.name)) skipLua();
        else item.block = readBlock();
        item.close = i - 1;
        items.push(item);
        words = [];
      } else if (c === '}') {
        i++;
        return items;
      } else {
        if (!words.length) at = i;
        let word = '';
        if (c === '"' || c === "'") {
          for (i++; i < text.length && text[i] !== c; i++) word += text[i] === '\\' ? text[i] + (text[++i] ?? '') : text[i];
          i++;
        } else {
          for (; i < text.length && !/[\s;]/.test(text[i]) && (text[i] !== '{' || text[i - 1] === '$'); i++) word += text[i] === '\\' ? text[i] + (text[++i] ?? '') : text[i];
        }
        words.push(word);
      }
    }
    return items;
  };
  return readBlock();
}

const globToRegExp = (glob) =>
  new RegExp(`^${glob.replace(/\[[^\]]+\]|[\s\S]/g, (c) => (c === '*' ? '[^/]*' : c === '?' ? '[^/]' : c.length > 1 ? c.replace(/^\[!/, '[^') : c.replace(/[\\^$.|+(){}[\]]/, '\\$&')))}$`);

/** Tous les blocs server du contexte http, avec leurs directives, y compris celles des fichiers inclus. */
export function httpServers(files) {
  const trees = new Map([...files].map(([path, text]) => [path, parse(text)]));
  const [main] = files.keys();
  const included = (pattern) => {
    const re = globToRegExp(resolve(dirname(main), pattern));
    return [...files.keys()].filter((p) => re.test(resolve(dirname(main), p)));
  };
  /** Déroule les include d'une liste de directives ; `seen` évite les boucles. */
  function* flat(items, file, seen = [file]) {
    for (const d of items) {
      yield { ...d, file };
      if (d.name !== 'include' || !d.args[0]) continue;
      for (const path of included(d.args[0])) if (!seen.includes(path)) yield* flat(trees.get(path), path, [...seen, path]);
    }
  }
  const servers = [];
  if (!main) return servers;
  for (const http of flat(trees.get(main), main)) {
    if (http.name !== 'http' || !http.block) continue;
    for (const s of flat(http.block, http.file)) {
      if (s.name !== 'server' || !s.block) continue;
      const all = [...flat(s.block, s.file)];
      servers.push({
        file: s.file,
        line: files.get(s.file).slice(0, s.at).split('\n').length,
        close: s.close,
        listens: all.filter((d) => d.name === 'listen').map((d) => d.args),
        names: all.filter((d) => d.name === 'server_name').flatMap((d) => d.args.map((n) => (n.startsWith('~') ? n : n.toLowerCase()))),
        includes: all.filter((d) => d.name === 'include' && d.args[0]).map((d) => globToRegExp(resolve(dirname(main), d.args[0]))),
        redirects: all.some((d) => d.name === 'return'),
      });
    }
  }
  return servers;
}

const listensOn = (server, port) => server.listens.some(([a = '']) => !a.startsWith('unix:') && (/^\d+$/.test(a) ? a : (/:(\d+)$/.exec(a)?.[1] ?? '80')) === String(port));

/** Force d'un nom, dans l'ordre où nginx choisit : exact, *.domaine, domaine.*, expression régulière. 0 : aucun rapport. */
function rank(name, domain) {
  if (name === domain || name === `.${domain}`) return 4;
  if (/^\*?\./.test(name) && domain.endsWith(name.replace(/^\*/, ''))) return 3;
  if (name.endsWith('.*') && domain.startsWith(name.slice(0, -1))) return 2;
  if (name.startsWith('~')) {
    try {
      return new RegExp(name.slice(1).replace(/^\*/, '').replaceAll('(?P<', '(?<'), 'i').test(domain) ? 1 : 0;
    } catch {
      return 0;
    }
  }
  return 0;
}

export function findSite(files, { domain, snippet, port = 443 }) {
  const https = httpServers(files).filter((s) => listensOn(s, port));
  const strength = (s) => Math.max(0, ...s.names.map((n) => rank(n, domain)));
  const best = Math.max(0, ...https.map(strength));
  let found = best ? https.filter((s) => strength(s) === best) : [];
  // Un seul bloc HTTPS, sans nom : nginx l'utilise forcément.
  if (!best && https.length === 1 && https[0].names.every((n) => n === '' || n === '_')) found = https;

  if (!found.length) return { verdict: 'none', servers: https };
  if (found.some((s) => s.includes.some((re) => re.test(resolve(snippet))))) return { verdict: 'present', servers: found };
  if (found.length > 1) return { verdict: 'ambiguous', servers: found };
  return { verdict: found[0].redirects ? 'redirect' : 'ok', servers: found };
}

/** Ajoute la ligne juste avant l'accolade fermante du bloc, sans toucher au reste. */
export function addInclude(text, close, snippet) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lineStart = text.lastIndexOf('\n', close - 1) + 1;
  const indent = text.slice(lineStart, close);
  const line = `include ${snippet}; ${MARK}${eol}`;
  if (/^[ \t]*$/.test(indent)) return `${text.slice(0, lineStart)}${indent}    ${line}${text.slice(lineStart)}`;
  return `${text.slice(0, close)}${eol}    ${line}${text.slice(close)}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const option = (name) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const snippet = option('snippet');
  // latin1 : chaque octet est rendu tel quel, quel que soit l'encodage du fichier
  const files = splitDump(readFileSync(0, 'latin1'));
  const { verdict, servers } = findSite(files, { domain: option('domain'), snippet, port: option('port') });
  if (verdict === 'ok' && option('out')) {
    const [{ file, close }] = servers;
    if (readFileSync(file, 'latin1') !== files.get(file)) throw new Error(`${file} a changé pendant la lecture`);
    writeFileSync(option('out'), addInclude(files.get(file), close, snippet), 'latin1');
  }
  console.log(verdict);
  for (const s of servers) console.log(`${s.file}\t${s.line}\t${s.names.join(' ') || '(sans nom)'}`);
}
