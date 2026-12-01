import fs from 'fs';
import {inlinePublicScripts} from './lib/public-assets.mjs';
export function buildStandalone(db){
  let html=fs.readFileSync('public/index.html','utf8');
  html=inlinePublicScripts(html);
  html=html.replace('<script id="embed"></script>','<script id="embed">window.__DB__='+JSON.stringify(db).replace(/</g,'\\u003c')+'</script>');
  fs.writeFileSync('exports/tp_dashboard_standalone.html',html);
}
