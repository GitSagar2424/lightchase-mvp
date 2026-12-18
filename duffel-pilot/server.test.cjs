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

const {validateStay,normalizeRates}=require('./stays.cjs');
const stayQuery={city:'test_hotels',checkIn:'2026-12-31',checkOut:'2027-01-03',adults:2};
const mockStay={id:'srr_mock_hotel',expires_at:'2026-12-17T12:25:00Z',cheapest_rate_total_amount:'345.00',cheapest_rate_currency:'GBP',accommodation:{name:'Mock Hotel',rating:4,review_score:8.8,review_count:123,location:{address:{city_name:'Test City',country_code:'GB'}}}};
const mockRates={...mockStay,accommodation:{...mockStay.accommodation,rooms:[{name:'Classic king',rates:[{id:'rat_mock_classic',name:'Room only',total_amount:'345.00',total_currency:'GBP',expires_at:mockStay.expires_at,board_type:'room_only'}]},{name:'Suite',rates:[{id:'rat_mock_suite',name:'Breakfast',total_amount:'500.00',total_currency:'GBP',expires_at:mockStay.expires_at,board_type:'breakfast_included',cancellation_timeline:[{before:'2026-12-30T00:00:00Z',refund_amount:'500.00',currency:'GBP'}]}]}]}};
test('Hotel search validation restricts city, guest count and dates',()=>{
 const v=validateStay(stayQuery,now);assert.deepEqual(v.location.geographic_coordinates,{latitude:-24.38,longitude:-128.32});assert.equal(v.rooms,1);assert.equal(v.guests.length,2);
 for(const patch of [{city:'__proto__'},{city:'unknown'},{adults:3},{adults:'2'},{checkIn:'2026-02-30'},{checkOut:'2026-12-30'},{checkOut:'2027-03-01'}])assert.throws(()=>validateStay({...stayQuery,...patch},now));
});
test('Stays search and rate selection use server-held test credentials and opaque result handles',async()=>{
 let calls=0;
 const fake=async(url,opts)=>{calls++;assert.equal(opts.headers.Authorization,'Bearer duffel_test_mock_credential');assert.equal(opts.headers['Duffel-Version'],'v2');assert.equal(opts.method,'POST');
 if(url.endsWith('/stays/search')){assert.deepEqual(JSON.parse(opts.body).data,validateStay(stayQuery,now));return Response.json({data:{results:[mockStay,{...mockStay,id:'srr_expired',expires_at:'2026-11-01T00:00:00Z'},{...mockStay,id:'srr_live',live_mode:true}]}})}
 assert.ok(url.endsWith('/stays/search_results/srr_mock_hotel/actions/fetch_all_rates'));return Response.json({data:mockRates})};
 await withApp({token:'duffel_test_mock_credential',code,clock:()=>now,fetcher:fake},async({get,post})=>{
   assert.equal((await get('/stays')).status,200);
   for(const p of ['/stays.js','/stays.css','/stay.webp'])assert.equal((await get(p)).status,200);
   assert.equal((await get('/stays.cjs')).status,404);
   assert.equal((await post('/api/stays/search',stayQuery,'wrong')).status,401);
   assert.equal((await post('/api/stays/search',stayQuery,code,{Origin:'https://evil.example'})).status,403);
   assert.equal((await post('/api/stays/rates',{handle:'srr_mock_hotel'})).status,410);
   const result=await post('/api/stays/search',stayQuery);assert.equal(result.status,200);const d=await result.json();
   assert.equal(d.source,'duffel_test');assert.equal(d.hotels.length,1);assert.equal(d.hotels[0].total,'345.00');assert.equal(d.hotels[0].review,8.8);assert.ok(!JSON.stringify(d).includes('srr_mock_hotel'));
   assert.equal((await post('/api/seats',{handle:d.hotels[0].handle})).status,410);
   const rates=await (await post('/api/stays/rates',{handle:d.hotels[0].handle})).json();
   assert.equal(rates.rates.length,2);assert.equal(rates.rates[1].total,'500.00');assert.equal(rates.rates[1].cancellation[0].refund,'500.00');assert.ok(!JSON.stringify(rates).includes('rat_mock_suite'));
   for(const path of ['/api/stays/bookings','/stays/bookings','/api/stays/quotes','/stays/quotes'])assert.equal((await post(path,{})).status,404);
   assert.equal(calls,2);
 });
});
test('Stays entitlement errors are honest; live tokens never reach Stays',async()=>{
 let calls=0;
 await withApp({token:'duffel_test_mock_credential',code,clock:()=>now,fetcher:async()=>{calls++;return Response.json({errors:[{message:'secret provider detail'}]},{status:403})}},async({post})=>{
  const r=await post('/api/stays/search',stayQuery);assert.equal(r.status,502);const d=await r.json();assert.match(d.error,/Stays entitlement/);assert.doesNotMatch(d.error,/secret provider detail/);
 });
 await withApp({token:'duffel_live_mock',code,clock:()=>now,fetcher:async()=>assert.fail('Live token used')},async({post})=>assert.equal((await post('/api/stays/search',stayQuery)).status,503));
 assert.equal(calls,1);assert.deepEqual(normalizeRates({...mockRates,live_mode:true},now),[]);
 assert.deepEqual(normalizeRates(mockRates,Date.parse('2026-12-17T13:00:00Z')),[]);
});
