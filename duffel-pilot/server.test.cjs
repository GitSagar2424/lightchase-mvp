'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createApp,validateSearch}=require('./server.cjs');
const now=Date.parse('2026-12-17T12:00:00Z'), code='mock-private-pilot-code';
const fakeOffer=(id,cabin,price)=>({id,live_mode:false,total_amount:price,total_currency:'GBP',expires_at:'2026-12-17T12:25:00Z',owner:{name:'Duffel Airways'},slices:[{segments:[{origin:{iata_code:'LHR'},destination:{iata_code:'JFK'},departing_at:'2026-12-30T09:00:00',arriving_at:'2026-12-30T17:30:00',operating_carrier:{name:'Duffel Airways'},passengers:[{cabin_class:cabin}]}]}]});
async function withApp(config,fn){
 const app=createApp(config);await new Promise((res,rej)=>{app.once('error',rej);app.listen(0,'127.0.0.1',res)});const url='http://127.0.0.1:'+app.address().port;
 const get=async p=>fetch(url+p);
 const post=async(p,data,access=code,headers={})=>fetch(url+p,{method:'POST',headers:{'Content-Type':'application/json','X-Pilot-Code':access,...headers},body:JSON.stringify(data)});
 try{await fn({get,post,url});}finally{await new Promise(r=>app.close(r))}
}
const query={origin:'lhr',destination:'JFK',date:'2026-12-30',cabin:'economy',direct:true};
test('Search validation: date, cabin, direct and route',()=>{
 const v=validateSearch(query,now);assert.equal(v.slices[0].origin,'LHR');assert.equal(v.max_connections,0);assert.equal(v.passengers[0].type,'adult');
 for(const invalid of [{...query,destination:'LHR'},{...query,date:'2026-02-30'},{...query,cabin:'private'},{...query,date:'2027-02-30'}])assert.throws(()=>validateSearch(invalid,now));
});
test('Unconfigured service is publicly viewable; provider calls, writes and secret files are blocked',async()=>{
 let calls=0;await withApp({token:'',code,clock:()=>now,fetcher:async()=>{calls++;throw new Error('should not call')}},async({get,post})=>{
 assert.equal((await get('/healthz')).status,200);assert.equal((await get('/')).status,200);
 assert.equal((await (await get('/api/status')).json()).configured,false);
 assert.equal((await post('/api/search',query)).status,503);
 assert.equal((await post('/air/orders',{})).status,404);
 assert.equal((await get('/server.cjs')).status,404);assert.equal((await get('/.env')).status,404);
 assert.equal(calls,0);
 });
});
test('Live token is rejected; never reaches provider',async()=>{
 await withApp({token:'duffel_live_fake',code,clock:()=>now,fetcher:async()=>assert.fail('Live token used')},async({get,post})=>{
 assert.equal((await (await get('/api/status')).json()).configured,false);
 assert.equal((await post('/api/search',query)).status,503);
 });
});
test('Sandbox search -> upsells -> seat maps; opaque handles, credentials server side, request validation',async()=>{
 const calls=[];const fetcher=async(url,opts)=>{
  calls.push({url,method:opts.method,body:opts.body});assert.equal(opts.headers['Duffel-Version'],'v2');assert.equal(opts.headers.Authorization,'Bearer duffel_test_mock_credential');
  let data;
  if(url.includes('/air/offer_requests')){assert.equal(opts.method,'POST');assert.equal(JSON.parse(opts.body).data.cabin_class,'economy');data={offers:[fakeOffer('off_mock_base','economy','465.00')]}}
  else if(url.endsWith('/air/offers/off_mock_base/upsell_offers')){assert.equal(opts.method,'POST');data=[fakeOffer('off_mock_business','business','1105.00')]}
  else if(url.endsWith('/air/seat_maps?offer_id=off_mock_business')){data=[{cabins:[{cabin_class:'business',rows:[{sections:[{elements:[{type:'seat',designator:'5D',available_services:[{id:'ase_test',total_amount:'0.00',total_currency:'GBP'}]},{type:'seat',designator:'5A',available_services:[]}]}]}]}]}]}
  else assert.fail('Unknown upstream URL');
  return new Response(JSON.stringify({data}),{status:200});
 };
 await withApp({token:'duffel_test_mock_credential',code,clock:()=>now,fetcher},async({get,post})=>{
  assert.equal((await (await get('/api/status')).json()).configured,true);
  assert.equal((await post('/api/search',query,'wrong')).status,401);
  assert.equal((await post('/api/search',query,code,{Origin:'https://evil.example'})).status,403);
  assert.equal((await post('/api/search',{...query,destination:'../../'})).status,400);
  const r=await post('/api/search',query);assert.equal(r.status,200);const d=await r.json();assert.equal(d.source,'duffel_test');assert.equal(d.offers[0].total_amount,'465.00');assert.equal(d.offers[0].slices[0].segments[0].operating_carrier,'Duffel Airways');assert.ok(!JSON.stringify(d).includes('off_mock_base'));assert.ok(!JSON.stringify(d).includes('duffel_test_mock_credential'));
  assert.equal((await post('/api/upsells',{handle:'off_mock_base'})).status,410);
  const up=await (await post('/api/upsells',{handle:d.offers[0].handle})).json();assert.equal(up.offers[0].total_amount,'1105.00');
  const seats=await (await post('/api/seats',{handle:up.offers[0].handle})).json();assert.equal(seats.maps[0].cabins[0].rows[0].sections[0][0].designator,'5D');assert.equal(seats.maps[0].cabins[0].rows[0].sections[0][1].available,false);
  assert.equal(calls.length,3);assert.ok(!JSON.stringify(seats).includes('ase_test'));
 });
});
test('Provider errors sanitized and request quota respected',async()=>{
 let count=0;
 await withApp({token:'duffel_test_mock_credential',code,clock:()=>now,limit:1,fetcher:async()=>{count++;return new Response(JSON.stringify({errors:[{code:'unsupported_action',message:'secret provider message'}]}),{status:422})}},async({post})=>{
  const result=await post('/api/search',query);assert.equal(result.status,422);assert.ok(!(await result.text()).includes('secret provider message'));assert.equal((await post('/api/search',query)).status,429);assert.equal(count,1);
 });
});
