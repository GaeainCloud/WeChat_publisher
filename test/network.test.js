import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { serviceRequest } from '../src/network.js';

test('WeChat JSON and upload requests send the exact byte length, including non-ASCII content', async t => {
  const sent = [];
  t.mock.method(dns, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }]);
  t.mock.method(https, 'request', (_url, options, onResponse) => {
    const request = new EventEmitter();
    const chunks = [];
    request.setTimeout = () => request;
    request.write = chunk => chunks.push(Buffer.from(chunk));
    request.destroy = error => { request.emit('error', error); request.emit('close'); };
    request.end = () => {
      sent.push({ headers: options.headers, body: Buffer.concat(chunks) });
      queueMicrotask(() => {
        const response = new EventEmitter();
        response.statusCode = 200; response.headers = {};
        onResponse(response);
        response.emit('data', Buffer.from('{"ok":true}'));
        response.emit('end'); request.emit('close');
      });
    };
    return request;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });

  const bodies = [JSON.stringify({ title: '微信公众号草稿' }), Buffer.from([0, 1, 255, 128]), ''];
  for (const body of bodies) {
    const result = await serviceRequest('https://api.weixin.qq.com/cgi-bin/draft/add', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body
    });
    assert.equal(result.status, 200);
  }
  for (const request of sent) {
    assert.equal(Number(request.headers['content-length']), request.body.length);
  }
  assert.equal(sent.length, 3);
});
