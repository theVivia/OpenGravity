const assert = require('node:assert/strict');
const { once } = require('node:events');
const path = require('node:path');
const { test } = require('node:test');
const { AcpClient, choices } = require('../acp.cjs');

test('ACP workflow streams chunks, selects a model and passes permission decisions', { timeout: 5000 }, async (t) => {
  const client = new AcpClient(process.execPath, [path.join(__dirname, 'fixture.cjs')], __dirname);
  t.after(() => client.close());
  const init = await client.initialize();
  assert.equal(init.protocolVersion, 1);
  const { sessionId, configOptions } = await client.request('session/new', { cwd: __dirname, mcpServers: [] });
  assert.deepEqual(choices(configOptions[0]).map((choice) => choice.value), ['hydrogen', 'neon']);
  const changed = await client.request('session/set_config_option', { sessionId, configId: 'model', value: 'neon' });
  assert.equal(changed.configOptions[0].currentValue, 'neon');
  const updates = [];
  client.on('update', ({ update }) => updates.push(update));
  const pending = once(client, 'permission');
  const result = client.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'test' }] });
  const [prompt] = await pending;
  assert.equal(updates[0].content.text, '已收到');
  assert.throws(() => client.decide(prompt.id, 'unknown'), /失效/);
  client.decide(prompt.id, 'approve');
  assert.equal((await result).stopReason, 'end_turn');
  assert.equal(updates.find((item) => item.sessionUpdate === 'tool_call_update').status, 'completed');
  assert.equal(updates.at(-1).content.text, '。审批已处理。');
  const second = once(client, 'permission');
  const cancelled = client.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'cancel' }] });
  await second;
  client.cancel(sessionId);
  assert.equal((await cancelled).stopReason, 'cancelled');
  assert.equal(client.permissions.size, 0);
});

test('AcpClient multiplexes concurrent sessions non-blockingly on one connection', { timeout: 5000 }, async (t) => {
  const serverScript = `
    const { createInterface } = require('node:readline');
    const lines = createInterface({ input: process.stdin });
    let seq = 0;
    const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\\n');
    lines.on('line', (line) => {
      const { id, method, params } = JSON.parse(line);
      if (method === 'initialize') return send({ id, result: { protocolVersion: 1, agentInfo: { title: 'Concurrent Mock' } } });
      if (method === 'session/new') {
        seq += 1;
        return send({ id, result: { sessionId: 's' + seq, configOptions: [] } });
      }
      if (method === 'session/prompt') {
        const sid = params.sessionId;
        const delay = sid === 's1' ? 150 : 20;
        setTimeout(() => {
          send({
            method: 'session/update',
            params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'reply:' + sid } } }
          });
          send({ id, result: { stopReason: 'end_turn' } });
        }, delay);
      }
    });
  `;
  const client = new AcpClient(process.execPath, ['-e', serverScript], __dirname);
  t.after(() => client.close());

  const init = await client.initialize();
  assert.equal(init.protocolVersion, 1);

  const { sessionId: s1 } = await client.request('session/new', { cwd: __dirname, mcpServers: [] });
  const { sessionId: s2 } = await client.request('session/new', { cwd: __dirname, mcpServers: [] });
  assert.equal(s1, 's1');
  assert.equal(s2, 's2');

  const updatesBySession = new Map();
  client.on('update', ({ sessionId, update }) => {
    const list = updatesBySession.get(sessionId) || [];
    list.push(update.content?.text);
    updatesBySession.set(sessionId, list);
  });

  const finishedOrder = [];
  const p1 = client.request('session/prompt', { sessionId: s1, prompt: [{ type: 'text', text: 'slow' }] })
    .then((res) => { finishedOrder.push(s1); return res; });
  const p2 = client.request('session/prompt', { sessionId: s2, prompt: [{ type: 'text', text: 'fast' }] })
    .then((res) => { finishedOrder.push(s2); return res; });

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.stopReason, 'end_turn');
  assert.equal(r2.stopReason, 'end_turn');
  assert.deepEqual(finishedOrder, ['s2', 's1']);
  assert.deepEqual(updatesBySession.get('s1'), ['reply:s1']);
  assert.deepEqual(updatesBySession.get('s2'), ['reply:s2']);
});

test('AcpClient captures bounded recent stderr diagnostics without blocking stdout', { timeout: 5000 }, async (t) => {
  const serverScript = `
    const { createInterface } = require('node:readline');
    const lines = createInterface({ input: process.stdin });
    lines.on('line', (line) => {
      const { id, method } = JSON.parse(line);
      if (method === 'initialize') {
        for (let i = 1; i <= 5; i++) console.error('stderr diagnostic line ' + i);
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { protocolVersion: 1, agentInfo: { title: 'Stderr Mock' } } }) + '\\n');
      }
    });
  `;
  const client = new AcpClient(process.execPath, ['-e', serverScript], __dirname);
  t.after(() => client.close());
  const init = await client.initialize();
  assert.equal(init.protocolVersion, 1);
  await new Promise((r) => setTimeout(r, 30));
  const recent = client.getRecentStderr(3);
  assert.deepEqual(recent, ['stderr diagnostic line 3', 'stderr diagnostic line 4', 'stderr diagnostic line 5']);
});
