import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createTraffic} from '../src/traffic.js';

test('HTTP real, subida UTF-8, descarga fragmentada, anónimos y reintento',async t=>{
  let rows, fail=true;
  const meter=createTraffic({async query(sql,[json]){
    if(fail) throw Error('offline');
    rows=JSON.parse(json);
  }});
  const server=createServer((req,res)=>{
    req.path=req.url.split('?')[0];
    meter.measure(req,res,async()=>{
      for await(const chunk of req) void chunk;
      if(req.method==='POST') req.auth={user:{id:'demo'}};
      else res.statusCode=401;
      res.write('ñ');
      res.end(Buffer.from('123'));
    });
  });
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port+'/api/v1/';
  for(const path of ['chat/a','chat/b','admin/dashboard/traffic'])
    assert.equal(await (await fetch(base+path,{method:'POST',body:'€'})).text(),'ñ123');
  await (await fetch(base+'auth/login')).text();
  await assert.rejects(meter.flush());
  fail=false;
  await meter.flush();
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(({day,...row})=>row),[
    {account:'demo',service:'chat',requests:2,received:6,sent:10,errors:0},
    {account:'',service:'auth',requests:1,received:0,sent:5,errors:1}
  ]);
});
