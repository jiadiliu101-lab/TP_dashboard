import fs from 'fs';import {C} from './config.mjs';
const raw=JSON.parse(fs.readFileSync('data/raw_logs.json'));
const nm=Object.fromEntries(Object.entries(C).map(([k,v])=>[v.toLowerCase(),k]));
const g={};
for(const l of raw){const k=nm[l.address]+' '+l.topics[0];(g[k]??={n:0,ex:l,nt:l.topics.length,dl:(l.data.length-2)/64}).n++;}
for(const [k,v] of Object.entries(g)){console.log(k,v.n,'topics',v.nt,'datawords',v.dl);console.log('   ',v.ex.topics.slice(1).map(t=>t.slice(26)).join(' '),'|',(v.ex.data.slice(2).match(/.{64}/g)||[]).map(w=>BigInt('0x'+w).toString()).join(' '),v.ex.transactionHash)}
