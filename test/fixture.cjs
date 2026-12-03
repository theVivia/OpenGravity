const { createInterface } = require('node:readline');
const lines = createInterface({ input: process.stdin });
const sessionId = 'fixture';
let promptId;
let model = 'hydrogen';

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
}
function reply(id, result) {
  send({ id, result });
}
function update(sessionUpdate, fields) {
  send({ method: 'session/update', params: { sessionId, update: { sessionUpdate, ...fields } } });
}
function chunk(text) {
  update('agent_message_chunk', { content: { type: 'text', text } });
}
function configs() {
  return [{
    id: 'model', name: '模型', category: 'model', type: 'select', currentValue: model,
    options: [{ value: 'hydrogen', name: 'Gemini 4 Hydrogen' }, { value: 'neon', name: 'Gemini 4 Neon' }]
  }];
}

lines.on('line', (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (id === 'allow-file' && result && promptId) {
    const approved = result.outcome.outcome === 'selected' && result.outcome.optionId === 'approve';
    update('tool_call_update', { toolCallId: 'read', status: approved ? 'completed' : 'failed' });
    chunk(approved ? '。审批已处理。' : '。未批准。');
    reply(promptId, { stopReason: 'end_turn' });
    promptId = null;
  }
  if (method === 'initialize') reply(id, { protocolVersion: 1, agentInfo: { title: 'ACP 测试代理' } });
  if (method === 'session/new') reply(id, { sessionId, configOptions: configs() });
  if (method === 'session/resume') reply(id, { configOptions: configs() });
  if (method === 'session/set_config_option') {
    model = params.value;
    reply(id, { configOptions: configs() });
  }
  if (method === 'session/prompt') {
    promptId = id;
    chunk('已收到');
    update('tool_call', { toolCallId: 'read', title: '读取项目说明', kind: 'read', status: 'pending' });
    send({
      id: 'allow-file', method: 'session/request_permission',
      params: {
        sessionId, toolCall: { toolCallId: 'read', title: '读取项目说明' },
        options: [{ optionId: 'approve', name: '允许一次', kind: 'allow_once' }, { optionId: 'deny', name: '拒绝', kind: 'reject_once' }]
      }
    });
  }
  if (method === 'session/cancel' && promptId) {
    reply(promptId, { stopReason: 'cancelled' });
    promptId = null;
  }
});
