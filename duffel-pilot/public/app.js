'use strict';
const $=id=>document.getElementById(id), esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=(amount,currency)=>{try{return new Intl.NumberFormat('en-GB',{style:'currency',currency}).format(Number(amount))}catch{return String(currency)+' '+String(amount)}};
const airportDate=s=>String(s||'').replace('T',' ').slice(0,16);
const labelCabin=s=>String(s||'').replaceAll('_',' ').replace(/\b\w/g,x=>x.toUpperCase());
let configured=false,mode='example',selected=null,base=null,items=[],detailItems=[],busy=false;
const dateAfter=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
$('date').min=dateAfter(0);$('date').max=dateAfter(330);$('date').value=dateAfter(14);
function message(msg){$('message').hidden=!msg;$('message').textContent=msg||''}
function busyState(on){busy=on;$('searchButton').disabled=on||!configured;$('previewButton').disabled=on;$('upsellButton').disabled=on;$('seatButton').disabled=on}
function connection(title,desc,ready){$('connectionTitle').textContent=title;$('connectionDetail').textContent=desc;document.querySelector('.connection').classList.toggle('ready',ready)}
async function check(){
 try{const r=await fetch('/api/status',{cache:'no-store'});if(!r.ok)throw Error();const s=await r.json();configured=s.configured===true;connection(configured?'Duffel test credentials configured':'Awaiting Duffel credentials',configured?'Enter your private pilot code and search to verify the test connection.':'You can explore the clearly-labelled fictional example while your test token is being configured.',false)}catch{connection('Service status unavailable','Try refreshing in a moment or explore the offline example.',false)}finally{busyState(false)}
}
async function api(url,payload){
 const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Pilot-Code':$('accessCode').value},body:JSON.stringify(payload)});
 const data=await r.json().catch(()=>({error:'Unexpected response. Try again.'}));
 if(!r.ok)throw Error(data.error||'Request failed.');
 if(data.source!=='duffel_test')throw Error('Unexpected source. No data was displayed.');
 connection('Duffel sandbox connected','Test API returned a response successfully. Prices and inventory remain test data.',true);
 return data;
}
function exampleOffers(){
 const date=$('date').value||dateAfter(14),origin=$('origin').value.toUpperCase(),destination=$('destination').value.toUpperCase();
 const seg=(cab)=>({origin,destination,departing_at:date+'T09:30:00',arriving_at:date+'T17:15:00',operating_carrier:'Fictional example airline',flight_number:'DEMO',cabin:cab});
 return [{handle:'example-base',owner:'Fictional example airline',total_amount:'465.00',total_currency:'GBP',fare_brand:'Example fare',expires_at:'',slices:[{segments:[seg('economy')]}]},{handle:'example-business',owner:'Fictional example airline',total_amount:'1105.00',total_currency:'GBP',fare_brand:'Example Business',expires_at:'',slices:[{segments:[seg('business')]}]}];
}
function offerHTML(o,index,action,compare){
 const segs=o.slices.flatMap(s=>s.segments),first=segs[0],last=segs.at(-1);
 const diff=compare&&compare.total_currency===o.total_currency?Number(o.total_amount)-Number(compare.total_amount):null;
 const validDiff=diff!==null&&Number.isFinite(diff)&&diff>=0;
 const expiry=o.expires_at&&Number.isFinite(Date.parse(o.expires_at))?'Offer expires '+new Date(o.expires_at).toLocaleString():'Illustrative example · no real offer expiry';
 return '<article class="offer"><div class="offer-head"><strong>'+esc(o.owner||'Offer provider')+'</strong><span>'+esc(o.fare_brand||labelCabin(first.cabin))+'</span></div><div class="route"><div class="airport">'+esc(first.origin)+'<small>'+esc(airportDate(first.departing_at))+'</small></div><div class="path"></div><div class="airport">'+esc(last.destination)+'<small>'+esc(airportDate(last.arriving_at))+'</small></div></div><div class="offer-meta">'+segs.map(s=>'<span>Operated by '+esc(s.operating_carrier)+' · '+esc(s.origin)+'–'+esc(s.destination)+' · '+esc(labelCabin(s.cabin))+'</span>').join('')+'</div><div class="offer-price"><div><strong>'+esc(money(o.total_amount,o.total_currency))+'</strong><small>'+(validDiff?'+'+esc(money(diff,o.total_currency))+' compared with selected fare':'Total fare · 1 adult')+'</small></div>'+(action?'<button type="button" data-action="'+action+'" data-index="'+index+'">'+(action==='upgrade'?'Select premium':'Select fare')+'</button>':'')+'</div><small class="micro">'+esc(expiry)+'</small></article>';
}
function showResults(offers,source){
 items=offers;detailItems=[];selected=null;base=null;$('detailPanel').hidden=true;$('resultsPanel').hidden=false;$('sourceLabel').textContent=source==='duffel'?'DUFFEL TEST API':'FICTIONAL EXAMPLE';
 $('results').innerHTML=offers.length?offers.map((o,i)=>offerHTML(o,i,'select',null)).join(''):'<div class="message">No offers returned. Try another date or route.</div>';
 $('resultsPanel').scrollIntoView({block:'start'});
}
function selectOffer(o,fromUpgrade=false){
 selected=o;if(!fromUpgrade)base=o;
 $('detailPanel').hidden=false;$('selected').innerHTML=offerHTML(o,0,null,fromUpgrade?base:null);$('details').innerHTML='';message('');
 $('detailPanel').scrollIntoView({block:'start'});
}
$('searchForm').addEventListener('submit',async e=>{
 e.preventDefault();if(busy||!configured)return;
 if($('accessCode').value.length<10){message('Enter your private pilot access code.');return}
 busyState(true);message('Searching the Duffel test environment…');$('resultsPanel').hidden=true;$('detailPanel').hidden=true;
 try{const d=await api('/api/search',{origin:$('origin').value,destination:$('destination').value,date:$('date').value,cabin:$('cabin').value,direct:$('direct').checked});mode='duffel';showResults(d.offers,mode);message('')}catch(e){message(e.message)}finally{busyState(false)}
});
$('previewButton').onclick=()=>{if(busy)return;mode='example';message('');showResults([exampleOffers()[0]],mode)};
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-action]');if(b){const i=Number(b.dataset.index),o=b.dataset.action==='upgrade'?detailItems[i]:items[i];if(o)selectOffer(o,b.dataset.action==='upgrade')}
 const seat=e.target.closest('.seat:not(:disabled)');if(seat){const grid=seat.closest('.seat-grid');grid.querySelectorAll('.seat').forEach(x=>{x.classList.toggle('active',x===seat);x.setAttribute('aria-pressed',x===seat?'true':'false')});grid.nextElementSibling.textContent='Preview seat '+seat.dataset.designator+'. No seat has been reserved.'}
});
$('upsellButton').onclick=async()=>{
 if(busy||!selected)return;busyState(true);message('Checking premium offers…');
 try{let list=mode==='example'?[exampleOffers()[1]]:(await api('/api/upsells',{handle:selected.handle})).offers;detailItems=list;
 $('details').innerHTML='<div class="card"><h3>Premium cabin offers</h3><p class="micro">'+(mode==='example'?'Fictional example prices only.':'Offers returned by Duffel for the selected itinerary; availability depends on the carrier.')+'</p>'+(list.length?list.map((o,i)=>offerHTML(o,i,'upgrade',selected)).join(''):'<p>No eligible upsell offers returned for this fare.</p>')+'</div>';message('');$('details').scrollIntoView({block:'start'});
 }catch(e){message(e.message)}finally{busyState(false)}
};
function exampleSeats(){return [{segment:1,cabins:[{cabin:selected?.handle==='example-business'?'business':'economy',rows:[5,6,7].map((n,i)=>({sections:[['A','D'],['G','K']].map((letters)=>letters.map((l,j)=>({designator:n+l,available:i===0||j===0,price:'0.00',currency:'GBP'})))}))}]}]}
$('seatButton').onclick=async()=>{
 if(busy||!selected)return;busyState(true);message('Loading available seats…');
 try{let maps=mode==='example'?exampleSeats():(await api('/api/seats',{handle:selected.handle})).maps;
 $('details').innerHTML='<div class="card"><h3>Seat map preview</h3><p class="micro">'+(mode==='example'?'Fictional illustration, not an aircraft seat map.':'Duffel test seat data; selection is a preview only. No seat is held or booked.')+'</p>'+(maps.length?maps.map(m=>'<h4>Flight segment '+esc(m.segment)+'</h4>'+m.cabins.map(c=>'<h4>'+esc(labelCabin(c.cabin))+'</h4><div class="seat-grid">'+c.rows.map(row=>'<div class="seat-row">'+row.sections.map(section=>'<div class="seat-section">'+section.map(s=>'<button type="button" class="seat" data-designator="'+esc(s.designator)+'" aria-pressed="false" aria-label="'+esc('Seat '+s.designator+(s.available?(s.price&&s.currency?' · '+money(s.price,s.currency):' available'):' unavailable'))+'" '+(s.available?'':'disabled')+'>'+esc(s.designator)+'</button>').join('')+'</div>').join('')+'</div>').join('')+'</div><p class="select-note">Tap an available seat to preview your choice.</p>').join('')).join(''):'<p>No seat maps returned for this offer. Try a different flight.</p>')+'</div>';message('');$('details').scrollIntoView({block:'start'});
 }catch(e){message(e.message)}finally{busyState(false)}
};
check();
