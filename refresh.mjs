import {runIndexer} from './indexer.mjs';import {processAll} from './process.mjs';import {writeAll} from './exporter.mjs';import {buildStandalone} from './standalone.mjs';
export async function refresh(){await runIndexer();const db=await processAll();writeAll(db);buildStandalone(db);return db;}
if(import.meta.url===`file://${process.argv[1]}`) refresh().then(db=>console.log('done',db.summary));
