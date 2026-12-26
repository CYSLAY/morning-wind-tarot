// Only public Supabase client settings may be written to the Pages artifact.
// A partial or malformed configuration must stop the release, not publish secrets.
'use strict';
const fs=require('node:fs');
const {MW_SUPABASE_URL:url,MW_PUBLISHABLE_KEY:key}=process.env;
if(url||key){
  if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url||'')||
     !/^sb_publishable_[a-zA-Z0-9_-]{20,}$/.test(key||''))throw Error('Expected project URL and publishable key.');
  fs.writeFileSync('web/cloud-config.js','window.MW_CLOUD = '+JSON.stringify({url,key})+';\n');
  console.log('Public sync configuration included.');
}else console.log('No sync configuration. Browser-local mode only.');
