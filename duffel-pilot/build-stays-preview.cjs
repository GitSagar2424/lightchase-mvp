'use strict';
// A static, credential-free preview of the hotel UI; not an API-connected service.
const fs=require('node:fs'),path=require('node:path');
const source=path.join(__dirname,'public'),dest=path.join(__dirname,'stays-preview');
fs.mkdirSync(dest,{recursive:true});
for(const f of ['style.css','stays.css','stays.js','stay.webp','icon.png'])fs.copyFileSync(path.join(source,f),path.join(dest,f));
let html=fs.readFileSync(path.join(source,'stays.html'),'utf8');
html=html.replace('<body>','<body data-preview="true">')
  .replace('<a class="brand" href="/">','<a class="brand" href="https://lightchase-mobile-demo.onrender.com/">')
  .replace('<a href="/">Flights</a><a aria-current="page" href="/stays">','<a href="https://lightchase-duffel-pilot.onrender.com/">Flights</a><a aria-current="page" href="/">')
  .replace('TEST PILOT','HOTEL DEMO')
  .replace('<option value="test_hotels">Duffel test hotels (sandbox only)</option>','')
  .replace(/<label class="stay-fields">Private pilot access code[\s\S]*?<\/label>/,'<input id="stayCode" type="hidden" value="">')
  .replace('<p class="micro">Only enter the pilot access code. Never enter your Duffel API token.</p>','')
  .replace('<button class="primary" id="staySearch"','<button hidden class="primary" id="staySearch"')
  .replace('class="secondary" id="stayExample"','class="primary" id="stayExample"')
  .replace('Explore fictional hotels','Find example hotels')
  .replace('Checking test configuration…','Fictional hotel demonstration')
  .replace('Hotel access must be enabled by Duffel; no live booking is possible.','Illustrative properties and prices. Duffel Stays access is not yet verified.');
fs.writeFileSync(path.join(dest,'index.html'),html);
