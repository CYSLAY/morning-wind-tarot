// Ship the UI in one response. A missing JS/CSS fetch must not strand the
// loading screen, and a service worker update must not mix two UI versions.
'use strict';
const fs=require('node:fs'),path=require('node:path');

function buildPage(web){
  const read=file=>fs.readFileSync(path.join(web,file),'utf8');
  const inline=(tag,file)=>{
    const source=read(file);
    if(!source.trim()||source.toLowerCase().includes('</'+tag))throw Error('Cannot inline '+file);
    return '<'+tag+'>\n'+source+'\n</'+tag+'>';
  };
  const scripts=[];
  const html=read('index.html')
    .replace(/<link rel="stylesheet" href="([\w.-]+\.css)(?:\?v=[\w.-]+)?">/g,
      (_,file)=>inline('style',file))
    .replace(/<script defer src="([\w.-]+\.js)(?:\?v=[\w.-]+)?"><\/script>/g,(_,file)=>{
      scripts.push(inline('script',file));
      return '';
    });
  if(!scripts.length||!html.includes('</body>')||/<script [^>]*src=|<link rel="stylesheet"/.test(html))
    throw Error('Incomplete journal page');
  // Keep the separate classic script scopes and their original execution order.
  return html.replace('</body>',()=>scripts.join('\n')+'\n</body>');
}
module.exports=buildPage;
if(require.main===module)process.stdout.write(buildPage(path.resolve(__dirname,'../web')));
