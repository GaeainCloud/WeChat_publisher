import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/app.js';
import { imageBytes, publicRequest } from '../src/network.js';
import { cleanHtml } from '../src/drafts.js';

import { PNG, mockWechat, readTestConfig } from './fixtures.js';
const APP_A='wx1111111111111111', APP_B='wx2222222222222222', SECRET='a'.repeat(32);
const json = value => ({ status:200, headers:{}, body:Buffer.from(JSON.stringify(value)) });

async function freePort() {
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}

async function fixture(t, dependencies = {}) {
  const dataDir=mkdtempSync(join(process.env.TEST_ARTIFACT_DIR || tmpdir(),'wechat-draft-test-'));
  const port=await freePort();
  const config=readTestConfig({PORT:String(port),DATA_DIR:dataDir});
  const upstream=mockWechat();
  const service=createApp(config,{request:upstream.request,egressRequest:async()=>json({ip:'8.8.8.8'}),...dependencies});
  const listener=service.app.listen(port,'127.0.0.1');
  await new Promise(resolve=>listener.once('listening',resolve));
  t.after(async()=>{await new Promise(resolve=>listener.close(resolve));service.close();});
  let cookie='', csrf='';
  async function request(path, {method='GET',body,authenticated=true,headers={}}={}) {
    const res=await fetch(`${config.publicUrl}${path}`,{method,headers:{'Content-Type':'application/json',...(authenticated?{Cookie:cookie,'X-CSRF-Token':csrf}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:res.status,headers:res.headers,data:await res.json()};
  }
  const setupToken=new URLSearchParams(new URL(service.getSetupUrl()).hash.slice(1)).get('setup');
  const setup=await request('/api/setup',{method:'POST',headers:{'X-Setup-Token':setupToken},body:{password:'test-password-123',confirmPassword:'test-password-123'}});
  assert.equal(setup.status,200); cookie=setup.headers.get('set-cookie').split(';')[0]; csrf=setup.data.csrf;
  async function account(appId=APP_A) {
    const added=await request('/api/accounts',{method:'POST',body:{name:appId===APP_A?'测试号 A':'测试号 B',appId,appSecret:SECRET}});
    assert.equal(added.status,201);
    const connection=await request(`/api/accounts/${added.data.account.id}/connection`);
    return {...added.data.account,...connection.data};
  }
  async function client(account) {
    const c=new Client({name:'integration-client',version:'1.0.0'});
    await c.connect(new StreamableHTTPClientTransport(new URL(account.url),{requestInit:{headers:{Authorization:`Bearer ${account.token}`}}}));
    t.after(()=>c.close()); return c;
  }
  return {config,service,upstream,request,account,client,dataDir};
}
function toolValue(response) { return JSON.parse(response.content[0].text); }
const article = request_id => ({request_id,title:'一篇完整的文章',content:'# 第一节\n\n正文内容。\n\n![图注](cover.png)',cover:PNG,image_sources:{'cover.png':PNG}});

test('management auth, CSRF, credentials at rest, configuration and persistence',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('/api/accounts',{authenticated:false})).status,401);
  assert.equal((await f.request('/api/accounts',{method:'POST',body:{},headers:{'X-CSRF-Token':'wrong'}})).status,403);
  assert.equal((await f.request('/api/accounts',{headers:{Origin:'https://evil.example'}})).status,403);
  const a=await f.account();
  assert.equal((await f.request('/api/accounts',{method:'POST',body:{appId:APP_A,appSecret:SECRET}})).status,409);
  const listed=await f.request('/api/accounts');
  assert.equal(JSON.stringify(listed.data).includes(SECRET),false);
  assert.equal(JSON.stringify(listed.data).includes(a.token),false);
  assert.equal(a.config.mcpServers['wechat-1111111111111111'].type,'http');
  assert.ok(a.agentInstruction.includes(a.url));
  assert.ok(a.agentInstruction.includes(`Authorization: Bearer ${a.token}`));
  assert.ok(a.agentInstruction.includes('Streamable HTTP'));
  assert.equal(a.agentInstruction.includes(SECRET),false);
  assert.equal(a.agentInstruction.includes('\n'),false);
  const stored=f.service.store.account(a.id);
  assert.notEqual(stored.secret,SECRET); assert.equal(f.service.store.credentials(stored).appSecret,SECRET);
  assert.equal(f.service.store.token(stored),a.token);
  assert.equal(readFileSync(f.config.databaseFile).includes(Buffer.from(SECRET)),false);
  assert.ok(existsSync(f.config.passwordFile));
  const egress=await f.request('/api/egress/check',{method:'POST',body:{}});
  assert.deepEqual(egress.data.ips,['8.8.8.8']);
  assert.equal((await f.request('/api/setup',{method:'POST',body:{}})).status,403);
});

test('real MCP HTTP client discovers only draft tools, uploads, creates and reads back a draft; repeat is idempotent',async t=>{
  const f=await fixture(t), a=await f.account(), client=await f.client(a);
  const names=(await client.listTools()).tools.map(v=>v.name);
  assert.deepEqual(names.sort(),['create_draft','get_account_status','get_draft','list_drafts','upload_image']);
  const status=toolValue(await client.callTool({name:'get_account_status',arguments:{}}));
  assert.equal(status.ok,true); assert.equal(status.writeVerified,false);
  const call=()=>client.callTool({name:'create_draft',arguments:article('article-1')});
  const results=await Promise.all([call(),call()]);
  for(const response of results) { assert.ok(!response.isError); const value=toolValue(response); assert.equal(value.status,'saved'); assert.equal(value.verified,true); assert.equal(value.image_count,1); }
  const repeat=toolValue(await call()); assert.equal(repeat.reused,true);
  assert.equal(f.upstream.calls.filter(c=>c.path==='/cgi-bin/draft/add').length,1);
  const read=toolValue(await client.callTool({name:'get_draft',arguments:{media_id:repeat.media_id}}));
  assert.match(read.news_item[0].content,/https:\/\/mmbiz.qpic.cn/);
  assert.match(read.news_item[0].content,/font-size/);
  assert.equal(f.service.store.account(a.id).status,'ready');
  const conflict=await client.callTool({name:'create_draft',arguments:{...article('article-1'),title:'改过的标题'}});
  assert.equal(conflict.isError,true); assert.equal(toolValue(conflict).code,'idempotency_conflict');
});

test('MCP account scope, disabled services, key rotation and cross-account drafts',async t=>{
  const f=await fixture(t), a=await f.account(), b=await f.account(APP_B), client=await f.client(a), other=await f.client(b);
  const wrong=await fetch(b.url,{method:'POST',headers:{Authorization:`Bearer ${a.token}`,'Content-Type':'application/json'},body:'{}'});
  assert.equal(wrong.status,401);
  const created=toolValue(await client.callTool({name:'create_draft',arguments:article('private-1')}));
  const foreign=await other.callTool({name:'get_draft',arguments:{media_id:created.media_id}});
  assert.equal(foreign.isError,true);
  const rotated=await f.request(`/api/accounts/${a.id}/rotate`,{method:'POST',body:{}});
  assert.notEqual(rotated.data.token,a.token);
  assert.ok(rotated.data.agentInstruction.includes(rotated.data.token));
  assert.equal(rotated.data.agentInstruction.includes(a.token),false);
  await assert.rejects(()=>client.listTools());
  const replacement=await f.client({...a,...rotated.data});
  assert.equal((await replacement.listTools()).tools.length,5);
  await f.request(`/api/accounts/${a.id}`,{method:'PATCH',body:{enabled:false}});
  await assert.rejects(()=>replacement.listTools());
  assert.equal((await other.listTools()).tools.length,5);
});

test('whitelist failures expose the actual IP without leaking credentials; corrected connection becomes readable',async t=>{
  const f=await fixture(t), a=await f.account(); f.upstream.failCheck=true;
  const failed=await f.request(`/api/accounts/${a.id}/check`,{method:'POST',body:{}});
  assert.equal(failed.data.observedIp,'8.8.4.4'); assert.equal(failed.data.wechatCode,40164);
  assert.equal(JSON.stringify(failed.data).includes(SECRET),false);
  assert.equal(f.service.store.account(a.id).status,'whitelist_required');
  f.upstream.failCheck=false;
  assert.equal((await f.request(`/api/accounts/${a.id}/check`,{method:'POST',body:{}})).status,200);
  assert.equal(f.service.store.account(a.id).status,'checked');
});

test('lost submission response is marked uncertain and never automatically duplicated',async t=>{
  const f=await fixture(t), a=await f.account(), c=await f.client(a); f.upstream.loseSubmit=true;
  const input=article('uncertain-1');
  for(let i=0;i<2;i++) {
    const response=await c.callTool({name:'create_draft',arguments:input});
    assert.equal(response.isError,true); assert.equal(toolValue(response).code,'delivery_uncertain');
  }
  assert.equal(f.upstream.calls.filter(v=>v.path==='/cgi-bin/draft/add').length,1);
  assert.equal(f.service.store.delivery(a.id,'uncertain-1').status,'uncertain');
});

test('draft created with failed readback or stripped images remains unverified, with the media ID preserved',async t=>{
  const f=await fixture(t), a=await f.account(), c=await f.client(a); f.upstream.failRead=true;
  const first=toolValue(await c.callTool({name:'create_draft',arguments:article('unverified-1')}));
  assert.equal(first.status,'created_unverified'); assert.equal(first.verified,false); assert.ok(first.media_id);
  f.upstream.failRead=false; f.upstream.stripImage=true;
  const second=toolValue(await c.callTool({name:'create_draft',arguments:article('unverified-2')}));
  assert.equal(second.status,'created_unverified'); assert.equal(second.verified,false);
  assert.notEqual(f.service.store.account(a.id).status,'ready');
});

test('definite rejection can be retried with the same request ID and succeeds after correction',async t=>{
  const f=await fixture(t), a=await f.account(), c=await f.client(a); f.upstream.rejectSubmit=true;
  assert.equal((await c.callTool({name:'create_draft',arguments:article('retry-1')})).isError,true);
  assert.equal(f.service.store.delivery(a.id,'retry-1').status,'failed');
  f.upstream.rejectSubmit=false;
  assert.equal(toolValue(await c.callTool({name:'create_draft',arguments:article('retry-1')})).verified,true);
});

test('missing covers and unresolved local images never create incomplete drafts',async t=>{
  const f=await fixture(t), a=await f.account(), c=await f.client(a);
  const input=article('bad-1'); delete input.cover;
  assert.equal((await c.callTool({name:'create_draft',arguments:input})).isError,true);
  assert.equal((await c.callTool({name:'create_draft',arguments:{...article('bad-2'),image_sources:{}}})).isError,true);
  assert.equal((await c.callTool({name:'create_draft',arguments:{...article('bad-3'),format:'html',content:'<p>正文</p><video src="https://example.com/video.mp4"></video>'}})).isError,true);
  assert.equal(f.upstream.calls.filter(v=>v.path==='/cgi-bin/draft/add').length,0);
});

test('HTML sanitation and public-image URL restrictions',async()=>{
  const html=cleanHtml('<p style="color:#333;font-size:16px;position:fixed" onclick="alert(1)">正文</p><script>alert(1)</script><img src="javascript:alert(1)">');
  assert.match(html,/color:#333/); assert.doesNotMatch(html,/onclick|script|position/);
  await assert.rejects(()=>publicRequest('https://127.0.0.1/image.png'),/不允许访问/);
  await assert.rejects(()=>publicRequest('http://example.com/image.png'),/HTTPS/);
  await assert.rejects(()=>publicRequest('https://user:password@example.com/image.png'),/HTTPS/);
  await assert.rejects(()=>imageBytes('data:image/svg+xml;base64,PHN2Zz4='),/PNG/);
  assert.equal((await imageBytes(PNG)).mime,'image/png');
});

test('egress discovery falls back when the primary endpoint fails', async t => {
  const calls=[];
  const f=await fixture(t,{egressRequest:async url=>{
    calls.push(url);
    if(url.includes('ipify.org')) throw new Error('simulated unavailable primary');
    return {status:200,headers:{},body:Buffer.from('当前 IP：8.8.4.4 来自于：测试出口')};
  }});
  const result=await f.request('/api/egress/check',{method:'POST',body:{}});
  assert.equal(result.status,200);
  assert.deepEqual(result.data.ips,['8.8.4.4']);
  assert.deepEqual(calls,['https://api.ipify.org?format=json','https://myip.ipip.net']);
});

test('egress discovery reports a failure without advertising an invalid IP', async t => {
  const f=await fixture(t,{egressRequest:async()=>json({ip:'127.0.0.1'})});
  const result=await f.request('/api/egress/check',{method:'POST',body:{}});
  assert.equal(result.status,502);
  const info=await f.request('/api/system');
  assert.deepEqual(info.data.egress.ips,[]);
});
