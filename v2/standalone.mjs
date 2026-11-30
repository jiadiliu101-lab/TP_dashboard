import fs from 'fs';
export function buildStandalone(db){const html=fs.readFileSync('public/index.html','utf8').replace('<script id="embed"></script>','<script id="embed">window.__DB__='+JSON.stringify(db).replace(/</g,'\\u003c')+'</script>');fs.writeFileSync('exports/tp_dashboard_standalone.html',html);}
