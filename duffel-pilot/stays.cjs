'use strict';
// Duffel Stays: read-only, test-mode search and room-rate retrieval.
const cities=Object.freeze({
  london:[51.5072,-0.1276],new_york:[40.758,-73.9855],dubai:[25.1972,55.2744],
  mumbai:[19.076,72.8777],paris:[48.8566,2.3522],singapore:[1.2897,103.8501],
  test_hotels:[-24.38,-128.32]
});
const DAY=86400000;
const bad=(message)=>Object.assign(new Error(message),{status:400});
const text=v=>typeof v==='string'?v.slice(0,400):'';
const array=v=>Array.isArray(v)?v:[];
const amount=v=>typeof v==='string'&&/^\d{1,10}(\.\d{1,4})?$/.test(v)?v:null;
const currency=v=>typeof v==='string'&&/^[A-Z]{3}$/.test(v)?v:null;
const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
function validateStay(body,now=Date.now()){
 if(!body||typeof body!=='object'||Array.isArray(body))throw bad('Enter a valid hotel search.');
 const {city,checkIn,checkOut,adults}=body;
 if(typeof city!=='string'||!Object.hasOwn(cities,city))throw bad('Choose a destination from the list.');
 const today=new Date(now).toISOString().slice(0,10),max=new Date(now+330*DAY).toISOString().slice(0,10);
 if(!validDate(checkIn)||!validDate(checkOut)||checkIn<today||checkIn>max||Date.parse(checkOut)-Date.parse(checkIn)<DAY||Date.parse(checkOut)-Date.parse(checkIn)>30*DAY)throw bad('Choose valid dates for a stay of 1–30 nights, starting within 330 days.');
 if(!Number.isInteger(adults)||adults<1||adults>2)throw bad('Choose one or two adults.');
 const [latitude,longitude]=cities[city];
 return {check_in_date:checkIn,check_out_date:checkOut,guests:Array.from({length:adults},()=>({type:'adult'})),rooms:1,location:{geographic_coordinates:{latitude,longitude},radius:city==='test_hotels'?2:5},accommodation_type_includes:['hotel']};
}
function normalizeStay(result,handle,now){
 const a=result?.accommodation;
 if(!a||result.live_mode===true||a.live_mode===true||typeof result.id!=='string'||!/^srr_[A-Za-z0-9_-]+$/.test(result.id)||!text(a.name))return null;
 const expires=Date.parse(result.expires_at),total=amount(result.cheapest_rate_total_amount),code=currency(result.cheapest_rate_currency);
 if(!Number.isFinite(expires)||expires<=now||!total||!code)return null;
 const rating=Number.isFinite(a.rating)&&a.rating>=1&&a.rating<=5?a.rating:null;
 const review=Number.isFinite(a.review_score)&&a.review_score>=0&&a.review_score<=10?a.review_score:null;
 const reviewCount=Number.isInteger(a.review_count)&&a.review_count>=0?a.review_count:null;
 return {handle,name:text(a.name),city:text(a.location?.address?.city_name),country:text(a.location?.address?.country_code),description:text(a.description),rating,review,reviewCount,total,currency:code,expires_at:text(result.expires_at),amenities:array(a.amenities).map(x=>text(x.description)).filter(Boolean).slice(0,6)};
}
function normalizeRates(result,now){
 if(!result||result.live_mode===true||result.accommodation?.live_mode===true)return [];
 // Only show current rates returned by the provider; never invent a rate or an upgrade.
 const roomRates=[];
 for(const room of array(result.accommodation?.rooms).slice(0,30)){
  for(const rate of array(room.rates).slice(0,15)){
   const total=amount(rate?.total_amount),code=currency(rate?.total_currency),expires=Date.parse(rate?.expires_at);
   if(rate?.live_mode===true||!total||!code||!Number.isFinite(expires)||expires<=now||!text(room.name))continue;
   roomRates.push({room:text(room.name),name:text(rate.name)||'Room rate',total,currency:code,board:text(rate.board_type),payment:text(rate.payment_type),expires_at:text(rate.expires_at),
    due:amount(rate.due_at_accommodation_amount),dueCurrency:currency(rate.due_at_accommodation_currency),
    description:text(rate.description),benefits:array(rate.benefits).map(b=>text(b.title)).filter(Boolean).slice(0,6),
    cancellation:array(rate.cancellation_timeline).slice(0,10).map(c=>({before:text(c.before),refund:amount(c.refund_amount),currency:currency(c.currency)})).filter(c=>Number.isFinite(Date.parse(c.before))&&c.refund!==null&&c.currency),
    conditions:array(rate.conditions).slice(0,8).map(c=>({title:text(c.title),description:text(c.description)}))});
  }
 }
 return roomRates.slice(0,40);
}
module.exports={validateStay,normalizeStay,normalizeRates};
