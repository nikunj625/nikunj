#!/usr/bin/env node
'use strict';
/*
 * Downloads a year of 1-minute index bars from Upstox's public historical
 * candle endpoint. No API key. Indices never expire, so unlike option
 * contracts their minute history stays reachable indefinitely.
 *
 *   node fetch_index_minutes.js 2025-12-15 2026-12-17 data/intraday
 *
 * The endpoint rejects windows longer than about a month, so this walks
 * backwards in 28-day chunks. Output: {"YYYY-MM-DD":[["HH:MM",o,h,l,c],...]}
 */
const https=require('https'), fs=require('fs'), path=require('path');
const INDICES=[['nifty','NSE_INDEX|Nifty 50'],['sensex','BSE_INDEX|SENSEX']];
const get=u=>new Promise(r=>{https.get(u,{headers:{'user-agent':'Mozilla/5.0'}},x=>{
  let b=''; x.on('data',c=>b+=c);
  x.on('end',()=>{try{r(JSON.parse(b))}catch(e){r({err:b.slice(0,150)})}});
}).on('error',e=>r({err:e.message}))});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ymd=d=>d.toISOString().slice(0,10);

(async()=>{
  const from=process.argv[2]||'2025-12-15', to=process.argv[3]||'2026-12-17';
  const dir=process.argv[4]||'data/intraday';
  fs.mkdirSync(dir,{recursive:true});
  for(const [name,key] of INDICES){
    const byDay={}; let hi=new Date(to+'T00:00:00Z'); const lo=new Date(from+'T00:00:00Z');
    while(hi>lo){
      const start=new Date(hi.getTime()-27*864e5);
      let j,tries=0;
      do{
        j=await get('https://api.upstox.com/v3/historical-candle/'+encodeURIComponent(key)+
                    '/minutes/1/'+ymd(hi)+'/'+ymd(start));
        if(!(j.data&&j.data.candles)){ await sleep(1500); tries++; }
      } while(!(j.data&&j.data.candles) && tries<3);
      const c=(j.data&&j.data.candles)||[];
      for(const x of c){
        const d=x[0].slice(0,10);
        (byDay[d]=byDay[d]||[]).push([x[0].slice(11,16),x[1],x[2],x[3],x[4]]);
      }
      process.stderr.write(name+' '+ymd(start)+'..'+ymd(hi)+' -> '+c.length+'\n');
      hi=new Date(start.getTime()-864e5); await sleep(400);
    }
    for(const d of Object.keys(byDay)) byDay[d].sort((a,b)=>a[0]<b[0]?-1:1);
    const out=path.join(dir,name+'_1m.json');
    fs.writeFileSync(out,JSON.stringify(byDay));
    const ds=Object.keys(byDay).sort();
    console.log(name+': '+ds.length+' days, '+ds[0]+' -> '+ds[ds.length-1]+' -> '+out);
  }
})();
