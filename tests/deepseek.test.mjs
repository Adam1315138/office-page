import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  deepSeekSearch,
  fetchDeepSeekPage,
  searchWeb,
  listProviders
} from '../search.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

test('deepSeekSearch 调用官方 Search API，复用传入的 Key 并请求正文', async () => {
  let captured = null;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return jsonResponse({
      results: [{
        title: '示例结果',
        url: 'https://example.com/a',
        snippet: '短摘要',
        summary: '详细摘要',
        content: '正文内容',
        site_name: '示例站',
        date: '2026-12-01T00:00:00+00:00'
      }]
    });
  };

  const results = await deepSeekSearch('测试问题', 'sk-test', 3);

  assert.equal(captured.url, 'https://api.deepseek.com/v1/tools/search');
  assert.equal(captured.options.method, 'POST');
  assert.equal(captured.options.headers.Authorization, 'Bearer sk-test');
  const body = JSON.parse(captured.options.body);
  assert.equal(body.query, '测试问题');
  assert.equal(body.count, 3);
  assert.equal(body.need_content, true);

  assert.equal(results.length, 1);
  assert.equal(results[0].title, '示例结果');
  assert.equal(results[0].snippet, '详细摘要');
  assert.equal(results[0].content, '正文内容');
  assert.equal(results[0].siteName, '示例站');
});

test('deepSeekSearch 会把超长 query 截到 128 个字符', async () => {
  let body = null;
  globalThis.fetch = async (url, options) => {
    body = JSON.parse(options.body);
    return jsonResponse({ results: [] });
  };
  await deepSeekSearch('甲'.repeat(200), 'sk-test', 2);
  assert.equal(Array.from(body.query).length, 128);
});

test('deepSeekSearch 把上游错误信息带出来', async () => {
  globalThis.fetch = async () => jsonResponse({ error: { message: 'invalid key' } }, 401);
  await assert.rejects(
    () => deepSeekSearch('测试', 'sk-bad', 2),
    /DeepSeek 搜索 HTTP 401 invalid key/
  );
});

test('searchWeb 指定 deepseek 时直接调用官方搜索，不降级到免费源', async () => {
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls += 1;
    assert.match(String(url), /\/v1\/tools\/search$/);
    assert.equal(options.headers.Authorization, 'Bearer sk-test');
    return jsonResponse({
      results: [{ title: 'R', url: 'https://r.example', summary: 'S', content: 'C' }]
    });
  };

  const out = await searchWeb('测试问题', { provider: 'deepseek', key: 'sk-test', limit: 2 });
  assert.equal(out.provider, 'deepseek');
  assert.equal(out.results.length, 1);
  assert.equal(calls, 1);
});

test('fetchDeepSeekPage 校验链接并调用官方 Fetch API', async () => {
  let captured = null;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return jsonResponse({ title: '示例页', content: '# 标题\n\n正文' });
  };

  const page = await fetchDeepSeekPage('https://example.com/a', 'sk-test');
  assert.equal(captured.url, 'https://api.deepseek.com/v1/tools/fetch');
  assert.equal(JSON.parse(captured.options.body).url, 'https://example.com/a');
  assert.equal(page.title, '示例页');
  assert.equal(page.content, '# 标题\n\n正文');

  await assert.rejects(
    () => fetchDeepSeekPage('ftp://example.com/a', 'sk-test'),
    /只支持不含账号密码的 HTTP\/HTTPS 链接/
  );
  await assert.rejects(
    () => fetchDeepSeekPage('https://u:p@example.com/a', 'sk-test'),
    /只支持不含账号密码的 HTTP\/HTTPS 链接/
  );
});

test('搜索源列表里 DeepSeek 标记为复用模型 Key', () => {
  const provider = listProviders().find((p) => p.id === 'deepseek');
  assert.ok(provider);
  assert.equal(provider.needsKey, false);
  assert.equal(provider.usesModelKey, true);
});

test('浏览器端 AI.search / AI.fetchUrl 在本地服务不可用时直连 DeepSeek', async () => {
  const code = fs.readFileSync(path.join(PROJECT_ROOT, 'public', 'lib', 'ai.js'), 'utf8');
  const calls = [];
  const fakeFetch = async (url, options) => {
    calls.push({ url: String(url), options });
    const target = String(url);
    if (target.startsWith('http://localhost:1/')) {
      return jsonResponse({ error: 'offline' }, 502);
    }
    if (target === 'https://api.deepseek.com/v1/tools/search') {
      return jsonResponse({
        results: [{ title: '直连结果', url: 'https://example.com/r', summary: '摘要', content: '正文' }]
      });
    }
    if (target === 'https://api.deepseek.com/v1/tools/fetch') {
      return jsonResponse({ title: '直连抓取', content: '页面正文' });
    }
    throw new Error('unexpected ' + target);
  };

  const fakeWindow = {};
  const factory = new Function(
    'window',
    'location',
    'fetch',
    'AbortSignal',
    code + '\nreturn window.AI;'
  );
  const AI = factory(fakeWindow, { protocol: 'http:' }, fakeFetch, AbortSignal);

  const out = await AI.search('测试', 'http://localhost:1', { provider: 'deepseek', key: 'sk-test' });
  assert.equal(out.provider, 'deepseek（直连）');
  assert.equal(out.results.length, 1);
  assert.equal(out.results[0].content, '正文');
  assert.match(AI.formatSearchResults(out.results), /正文: 正文/);

  const page = await AI.fetchUrl('https://example.com/page', 'http://localhost:1', { key: 'sk-test' });
  assert.equal(page.title, '直连抓取');
  assert.equal(page.content, '页面正文');

  const searchCall = calls.find((c) => c.url === 'https://api.deepseek.com/v1/tools/search');
  assert.equal(searchCall.options.headers.Authorization, 'Bearer sk-test');
  const fetchCall = calls.find((c) => c.url === 'https://api.deepseek.com/v1/tools/fetch');
  assert.equal(JSON.parse(fetchCall.options.body).url, 'https://example.com/page');
});

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

async function getFreePort() {
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

test('server.mjs 的 /api/search 与 /api/fetch 可走 DeepSeek 官方接口', async (t) => {
  const authHeaders = [];
  const upstream = http.createServer(async (req, res) => {
    for await (const _ of req) { /* 读完请求体 */ }
    authHeaders.push(req.headers.authorization || '');
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/tools/search') {
      res.end(JSON.stringify({
        results: [{ title: '服务端结果', url: 'https://s.example', summary: '摘要', content: '服务端正文' }]
      }));
    } else if (req.url === '/v1/tools/fetch') {
      res.end(JSON.stringify({ title: '服务端抓取', content: '# 抓取正文' }));
    } else {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { message: 'not found' } }));
    }
  });

  const upstreamPort = await listen(upstream);
  const port = await getFreePort();
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      DEEPSEEK_API_BASE: 'http://127.0.0.1:' + upstreamPort,
      DEEPSEEK_API_KEY: 'sk-server-test'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let childLog = '';
  child.stdout.on('data', (chunk) => { childLog += chunk; });
  child.stderr.on('data', (chunk) => { childLog += chunk; });

  t.after(async () => {
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', resolve);
      child.kill();
    });
    await new Promise((resolve) => upstream.close(resolve));
  });

  let ready = false;
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch('http://127.0.0.1:' + port + '/api/health');
      if (res.ok) {
        ready = true;
        break;
      }
    } catch (e) { /* 还没起来 */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(ready, true, 'office-page server 没有启动：' + childLog);

  const searchRes = await fetch(
    'http://127.0.0.1:' + port + '/api/search?q=' + encodeURIComponent('测试') + '&provider=deepseek'
  );
  assert.equal(searchRes.status, 200);
  const searchOut = await searchRes.json();
  assert.equal(searchOut.provider, 'deepseek');
  assert.equal(searchOut.results[0].content, '服务端正文');

  const fetchRes = await fetch(
    'http://127.0.0.1:' + port + '/api/fetch?url=' + encodeURIComponent('https://example.com/a')
  );
  assert.equal(fetchRes.status, 200);
  const fetchOut = await fetchRes.json();
  assert.equal(fetchOut.content, '# 抓取正文');

  assert.ok(authHeaders.length >= 2);
  assert.ok(authHeaders.every((h) => h === 'Bearer sk-server-test'));
});
