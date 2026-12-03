const test = require('node:test');
const assert = require('node:assert/strict');
const { WorkspaceTerminal } = require('../terminal.cjs');

test('WorkspaceTerminal executes command, captures stdout/exit code, and kills running process cleanly', { timeout: 10000 }, async () => {
  const events = [];
  const term = new WorkspaceTerminal((e) => events.push(e));

  const ok = await term.run('echo HACHIMI_TERM_OK', process.cwd());
  assert.equal(ok.code, 0);
  assert.ok(ok.stdout.includes('HACHIMI_TERM_OK'));
  assert.ok(events.some((e) => e.type === 'exit' && e.code === 0));

  const longCmd = process.platform === 'win32' ? 'Start-Sleep -Seconds 20' : 'sleep 20';
  const pending = term.run(longCmd, process.cwd());
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(term.kill(), true);
  const killed = await pending;
  assert.notEqual(killed.code, 0);
});
