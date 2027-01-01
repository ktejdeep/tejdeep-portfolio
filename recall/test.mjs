import test from 'node:test';
import { Readable } from 'node:stream';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createArchive } from './server.mjs';

test('Recall import, search and restart', async t => {
  const dir=mkdtempSync(join(tmpdir(),'recall-test-'));
  let server;
  // Exercise the request handler without requiring a network connection.
  function fetch(address, options={}) {
    if (process.env.RECALL_HTTP_TEST) return globalThis.fetch(address, options);
    const url=new URL(address);
    const req=Readable.from(options.body ? [Buffer.from(options.body)] : []);
    req.method=options.method || 'GET';
    req.url=url.pathname+url.search;
    req.headers=new Headers(options.headers);
    req.headers.set('host',url.host);
    req.headers=Object.fromEntries(req.headers);
    return new Promise(resolve=>{
      const res={
        setHeader(){},
        writeHead(status){ this.status=status },
        end(data){ resolve(new Response(data,{status:this.status})) }
      };
      server.emit('request',req,res);
    });
  }
  async function start(){
    server=createArchive(join(dir,'test.sqlite'));
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    return 'http://127.0.0.1:'+server.address().port;
  }
  const stop=()=>new Promise(resolve=>server.close(resolve));
  t.after(async()=>{ if(server.listening)await stop(); rmSync(dir,{recursive:true,force:true}) });
  let base=await start();
  const search=async q=>(await fetch(base+'/api/clips?q='+encodeURIComponent(q))).json();
  const send=(markdown,headers={})=>fetch(base+'/api/import',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({markdown})});
  const data=[
    '- [Browser [guide]](https://example.org/page(test))',
    '  - **Highlight:** Repaint the canvas',
    '    - *Note:* animation',
    '  - **Highlight:** Render the next frame',
    '- [Index](https://example.net/a)',
    '  - **Highlight:** Repaint the canvas',
  ].join('\r\n');
  assert.equal((await fetch(base)).status,200);
  assert.equal((await send(data,{Origin:'https://example.org'})).status,403);
  assert.equal((await send(data,{'Content-Type':'text/plain'})).status,415);
  assert.equal((await send('a'.repeat(1024*1024))).status,413);
  assert.deepEqual(await (await send(data)).json(),{processed:3,added:3});
  assert.equal((await search('repaint')).clips.length,2);
  assert.equal((await search('anim canv')).clips.length,1);
  assert.equal((await search('guide')).clips.length,2);
  assert.equal((await search('example.net')).clips.length,1);
  assert.equal((await search('  " OR * ')).clips.length,2); // Literal prefix of org
  assert.equal((await send(data.replace('https:', 'javascript:'))).status,400);
  assert.equal((await send(data.replace('frame','changed')+'\nmalformed')).status,400);
  assert.equal((await search('changed')).clips.length,0);
  assert.equal((await (await send(data.replace('animation','motion'))).json()).added,0);
  assert.equal((await search('animation')).clips.length,0);
  await stop();
  base=await start();
  const saved=await search('motion');
  assert.equal(saved.total,3);
  assert.equal(saved.clips[0].quote,'Repaint the canvas');
});
