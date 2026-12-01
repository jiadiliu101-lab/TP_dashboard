// Copy/inline the static files under public/ so Pages and the standalone HTML
// actually serve note-level.js, network-tree.js, and any future public/*.js.
import fs from 'fs';
import path from 'path';

export function listPublicFiles(publicDir = 'public') {
  if (!fs.existsSync(publicDir)) return [];
  return fs.readdirSync(publicDir)
    .filter(f => f !== 'assets')
    .map(f => path.join(publicDir, f))
    .filter(p => fs.statSync(p).isFile());
}

export function copyPublicAssets(dest = 'site', publicDir = 'public') {
  fs.mkdirSync(dest, {recursive: true});
  const copied = [];
  for (const src of listPublicFiles(publicDir)) {
    const name = path.basename(src);
    fs.copyFileSync(src, path.join(dest, name));
    copied.push(name);
  }
  const assets = path.join(publicDir, 'assets');
  if (fs.existsSync(assets)) {
    fs.rmSync(path.join(dest, 'assets'), {recursive: true, force: true});
    fs.cpSync(assets, path.join(dest, 'assets'), {recursive: true});
    copied.push('assets');
  }
  return copied;
}

const EXT_SRC = /<script\s+src="\.\/([^"]+\.js)"\s*><\/script>/g;

/** Replace <script src="./file.js"> with the file's contents, for the offline HTML. */
export function inlinePublicScripts(html, publicDir = 'public') {
  return String(html || '').replace(EXT_SRC, (m, name) => {
    const src = path.join(publicDir, name);
    if (!fs.existsSync(src)) return m;
    const body = fs.readFileSync(src, 'utf8').replace(/<\/script/gi, '<\\/script');
    return `<script>\n${body}\n</script>`;
  });
}
