'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {validateStay,normalizeStay,normalizeRates}=require('./stays.cjs');
const CABINS = new Set(['economy','premium_economy','business','first']);
const STATIC = {'/stays':['stays.html','text/html; charset=utf-8'],'/stays.js':['stays.js','text/javascript; charset=utf-8'],'/stays.css':['stays.css','text/css; charset=utf-8'],'/stay.webp':['stay.webp','image/webp'],'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/flight.webp':['flight.webp','image/webp'],'/icon.png':['icon.png','image/png']};
const fail = (status,message) => Object.assign(new Error(message),{status});
const hash = value => crypto.createHash('sha256').update(value).digest();
const secureEqual = (expected,provided) => typeof provided==='string' && provided.length<=256 && crypto.timingSafeEqual(hash(expected),hash(provided));
const safeString = value => typeof value==='string' ? value.slice(0,240) : '';
const safeArray = value => Array.isArray(value)?value:[];
function validateSearch(body,now=Date.now()){
  if(!body||typeof body!=='object'||Array.isArray(body))throw fail(400,'Enter a valid search.');
  const origin=String(body.origin||'').trim().toUpperCase(),destination=String(body.destination||'').trim().toUpperCase(),date=String(body.date||''),cabin=String(body.cabin||'economy');
  if(!/^[A-Z]{3}$/.test(origin)||!/^[A-Z]{3}$/.test(destination)||origin===destination)throw fail(400,'Enter two different three-letter airport or city codes.');
  const today=new Date(now).toISOString().slice(0,10),max=new Date(now+330*86400000).toISOString().slice(0,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date<today||date>max)throw fail(400,'Choose a valid departure date within 330 days.');
  if(!CABINS.has(cabin))throw fail(400,'Select a cabin.');
  return {slices:[{origin,destination,departure_date:date}],passengers:[{type:'adult'}],cabin_class:cabin,max_connections:body.direct===true?0:1};
}
function normalizeOffer(o,handle){
  if(!o||o.live_mode===true||!o.id||typeof o.total_amount!=='string'||!/^\d+(\.\d+)?$/.test(o.total_amount)||!/^[A-Z]{3}$/.test(o.total_currency||''))return null;
  const slices=safeArray(o.slices).slice(0,2).map(s=>({duration:safeString(s.duration),segments:safeArray(s.segments).slice(0,4).map(seg=>({origin:safeString(seg.origin?.iata_code),destination:safeString(seg.destination?.iata_code),departing_at:safeString(seg.departing_at),arriving_at:safeString(seg.arriving_at),operating_carrier:safeString(seg.operating_carrier?.name)||'Operating carrier not supplied',marketing_carrier:safeString(seg.marketing_carrier?.name),flight_number:safeString(seg.marketing_carrier?.iata_code)+safeString(seg.marketing_carrier_flight_number),cabin:safeString(seg.passengers?.[0]?.cabin_class_marketing_name)||safeString(seg.passengers?.[0]?.cabin_class)||'Cabin not supplied'}))}));
  if(!slices.length||slices.some(s=>!s.segments.length))return null;
  return {handle,total_amount:o.total_amount,total_currency:o.total_currency,expires_at:safeString(o.expires_at),fare_brand:safeString(o.slices?.[0]?.fare_brand_name),owner:safeString(o.owner?.name),slices};
}
function normalizeSeats(maps){
  return safeArray(maps).slice(0,4).map((m,i)=>({segment:i+1,cabins:safeArray(m.cabins).slice(0,8).map(c=>({cabin:safeString(c.cabin_class)||'Cabin',rows:safeArray(c.rows).slice(0,100).map(r=>({sections:safeArray(r.sections).slice(0,6).map(s=>safeArray(s.elements).filter(e=>e.type==='seat').slice(0,12).map(e=>({designator:safeString(e.designator),available:safeArray(e.available_services).length>0,price:safeString(e.available_services?.[0]?.total_amount),currency:safeString(e.available_services?.[0]?.total_currency)})))})).filter(r=>r.sections.some(s=>s.length))}))})).filter(m=>m.cabins.some(c=>c.rows.length));
}
async function bodyJSON(req){
  if(!String(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))throw fail(415,'Send JSON.');
  const chunks=[];let n=0;
  for await(const chunk of req){n+=chunk.length;if(n>4096)throw fail(413,'Request is too large.');chunks.push(chunk)}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw fail(400,'Invalid JSON request.')}
}
function createApp({token=process.env.DUFFEL_ACCESS_TOKEN||'',code=process.env.PILOT_ACCESS_CODE||'',fetcher=globalThis.fetch,clock=Date.now,limit=40}={}){
  token=token.trim();
  const testToken=token.startsWith('duffel_test_')&&token.length>12;
  const ready=testToken&&code.length>=10&&code.length<=256;
  const offers=new Map(),stays=new Map(),attempts=new Map();let budgetStart=clock(),budget=0;
  function prune(){
    const now=clock();for(const [k,v] of offers)if(v.until<=now)offers.delete(k);
    while(offers.size>500)offers.delete(offers.keys().next().value);
    for(const [k,v] of stays)if(v.until<=now)stays.delete(k);
    while(stays.size>300)stays.delete(stays.keys().next().value);
    for(const [k,v] of attempts)if(now-v.at>60000)attempts.delete(k);
    while(attempts.size>1000)attempts.delete(attempts.keys().next().value);
  }
  function allowRequest(req){
    prune();
    // One-instance pilot guard. Do not trust client-supplied proxy headers.
    const ip=req.socket.remoteAddress||'unknown',now=clock(),old=attempts.get(ip);
    const entry=old&&now-old.at<60000?old:{at:now,n:0};
    entry.n++;attempts.set(ip,entry);if(entry.n>30)throw fail(429,'Too many requests. Try again in one minute.');
    if(!ready)throw fail(503,'Duffel test access is not configured. Ask the account administrator.');
    if(!secureEqual(code,req.headers['x-pilot-code']))throw fail(401,'Enter the private pilot access code.');
    if(now-budgetStart>=3600000){budgetStart=now;budget=0}
    if(budget>=limit)throw fail(429,'Pilot API limit reached. Try again later.');
    budget++;
  }
  async function callDuffel(apiPath,method='GET',payload=undefined){
    const options={method,headers:{Authorization:'Bearer '+token,'Duffel-Version':'v2',Accept:'application/json','Content-Type':'application/json'},signal:AbortSignal.timeout(25000),redirect:'error'};
    if(payload!==undefined)options.body=JSON.stringify({data:payload});
    let r;try{r=await fetcher('https://api.duffel.com'+apiPath,options)}catch{throw fail(502,'The Duffel test service did not respond. Please try later.')}
    let data;try{data=await r.json()}catch{throw fail(502,'Duffel returned an unexpected response.')}
    if(!r.ok){
      const codes=safeArray(data?.errors).map(e=>e.code);
      if(apiPath.startsWith('/stays/')&&(r.status===401||r.status===403))throw fail(502,'Duffel rejected Stays access. Ask the administrator to check the test credential and Stays entitlement.');
      if(r.status===401||r.status===403)throw fail(502,'Duffel rejected the test credential or permission. Ask the administrator to check it.');
      if(r.status===429)throw fail(429,'Duffel has temporarily limited requests. Please try later.');
      if(codes.includes('unsupported_action'))throw fail(422,'This airline or source does not support this feature.');
      if(codes.includes('offer_no_longer_available'))throw fail(410,'This offer has expired or is no longer available. Search again.');
      if(r.status===422||r.status===400)throw fail(422,'Duffel could not complete this request for the selected flight. Try a different offer.');
      throw fail(502,'Duffel test service returned an error. Please try later.');
    }
    if(!data||!('data' in data))throw fail(502,'Duffel returned an unexpected response.');
    return data.data;
  }
  function remember(rawOffers){
    prune();
    return safeArray(rawOffers).slice(0,20).map(o=>{
      const handle=crypto.randomUUID(),result=normalizeOffer(o,handle);if(!result)return null;
      const expiry=Date.parse(o.expires_at);
      if(!Number.isFinite(expiry)||expiry<=clock())return null;
      offers.set(handle,{id:o.id,until:Math.min(expiry,clock()+20*60000)});
      return result;
    }).filter(Boolean);
  }
  function resolve(body){
    if(!body||typeof body.handle!=='string')throw fail(400,'Choose a returned offer.');
    const o=offers.get(body.handle);if(!o||o.until<=clock())throw fail(410,'This offer has expired. Search again.');
    return encodeURIComponent(o.id);
  }
  async function handle(req,res){
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    const json=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj))};
    try{
      const u=new URL(req.url,'http://localhost'),p=u.pathname;
      if(req.method==='GET'&&p==='/healthz')return json(200,{ok:true});
      if(req.method==='GET'&&p==='/api/status')return json(200,{mode:'test_only',configured:ready,connection:'not_verified',message:ready?'Test credentials configured. Submit a search to check the connection.':'Awaiting a Duffel test token and private pilot access code.'});
      if(req.method==='GET'&&STATIC[p]){
        const [file,type]=STATIC[p],content=await fs.promises.readFile(path.join(__dirname,'public',file));res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-cache'});return res.end(content);
      }
      if(req.method!=='POST'||!['/api/search','/api/upsells','/api/seats','/api/stays/search','/api/stays/rates'].includes(p))return json(404,{error:'Not found.'});
      const origin=req.headers.origin;
      if(origin&&new URL(origin).host!==req.headers.host)throw fail(403,'Same-origin requests only.');
      allowRequest(req);
      const body=await bodyJSON(req);
      if(p==='/api/search'){
        const search=validateSearch(body,clock());
        const data=await callDuffel('/air/offer_requests?return_offers=true&supplier_timeout=12000','POST',search);
        return json(200,{source:'duffel_test',offers:remember(data?.offers)});
      }
      if(p==='/api/stays/search'){
        const search=validateStay(body,clock());
        const data=await callDuffel('/stays/search','POST',search);
        if(!data||data.live_mode===true||!Array.isArray(data.results))throw fail(502,'Unexpected Stays test response.');
        const hotels=data.results.slice(0,30).map(r=>{
          const handle=crypto.randomUUID(),hotel=normalizeStay(r,handle,clock());
          if(!hotel)return null;
          stays.set(handle,{id:r.id,until:Math.min(Date.parse(r.expires_at),clock()+20*60000)});
          return hotel;
        }).filter(Boolean);
        return json(200,{source:'duffel_test',hotels});
      }
      if(p==='/api/stays/rates'){
        if(!body||typeof body.handle!=='string')throw fail(400,'Select a hotel from your results.');
        const stay=stays.get(body.handle);
        if(!stay||stay.until<=clock())throw fail(410,'This hotel result has expired. Search again.');
        const data=await callDuffel('/stays/search_results/'+encodeURIComponent(stay.id)+'/actions/fetch_all_rates','POST');
        if(!data||data.live_mode===true||data.id!==stay.id)throw fail(502,'Unexpected Stays rate response.');
        return json(200,{source:'duffel_test',rates:normalizeRates(data,clock())});
      }
      const id=resolve(body);
      if(p==='/api/upsells'){
        const data=await callDuffel('/air/offers/'+id+'/upsell_offers','POST');
        return json(200,{source:'duffel_test',offers:remember(data)});
      }
      const data=await callDuffel('/air/seat_maps?offer_id='+id);
      return json(200,{source:'duffel_test',maps:normalizeSeats(data)});
    }catch(e){
      if(!res.headersSent)return json(e.status||500,{error:e.status?e.message:'Unexpected server error.'});
      res.end();
    }
  }
  return http.createServer(handle);
}
if(require.main===module){
  const port=Number(process.env.PORT||8080);
  const server=createApp();
  server.listen(port,'0.0.0.0',()=>console.log('Lightchase test pilot listening on '+port));
  process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
}
module.exports={createApp,validateSearch,normalizeOffer,normalizeSeats};
