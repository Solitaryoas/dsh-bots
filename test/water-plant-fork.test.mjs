import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { catalog, mcpConfigFor } from '../lib/apps.mjs';
import { createMemory } from '../lib/memory.mjs';
import { reasoningOf } from '../lib/prompt.mjs';
import { createStore, normalizeChats, normalizeWorkdir } from '../lib/store.mjs';

const tempDir = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-bots-water-plant-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('water-query template exists and fills {bot} in saved values', () => {
  const entries = catalog('');
  assert.ok(entries.some((entry) => entry.id === 'water-query'));
  const config = mcpConfigFor(
    {
      template: 'water-query',
      serverName: 'water',
      values: {
        script: '/srv/water/backend/scripts/nl2sql_mcp.mjs',
        endpoint: 'http://127.0.0.1:8000/api/workbench/tools/data',
        secretFile: '/srv/water/backend/data/workbench/dsh-tools/token',
        bot: '{bot}',
      },
    },
    entries,
    { bot: 'uabc123-uf' },
  );
  assert.equal(config.command, 'node');
  assert.deepEqual(config.args, ['/srv/water/backend/scripts/nl2sql_mcp.mjs']);
  assert.equal(config.env.WATER_TOOL_BOT, 'uabc123-uf');
  assert.equal(config.env.WATER_TOOL_TOKEN, undefined);
});

test('workdir and chats survive save and normalize bad values', (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const bot = store.save({
    name: 'Water Expert',
    workdir: 'D:/work/plant',
    chats: { 'wb-1': 'session-a', 'bad key': 'session-b', empty: '' },
  });
  assert.equal(bot.workdir, 'D:/work/plant');
  assert.deepEqual(bot.chats, { 'wb-1': 'session-a' });

  const saved = JSON.parse(readFileSync(join(dir, 'bots.json'), 'utf8'));
  assert.equal(saved.bots[0].workdir, 'D:/work/plant');
  assert.deepEqual(saved.bots[0].chats, { 'wb-1': 'session-a' });
});

test('chat and workdir normalizers reject paths and keys outside their contract', () => {
  assert.equal(normalizeWorkdir('  C:\\work\\plant  '), 'C:\\work\\plant');
  assert.equal(normalizeWorkdir('relative/path'), '');
  assert.equal(normalizeWorkdir('/bad\npath'), '');
  assert.deepEqual(normalizeChats({ wb: ' session-a ', 'bad key': 'x', long: 'x'.repeat(129) }), { wb: 'session-a' });
});

test('reasoningOf joins provider reasoning blocks and ignores other content', () => {
  assert.equal(
    reasoningOf([
      { type: 'reasoning', text: 'first ' },
      { type: 'text', text: 'answer' },
      { type: 'reasoning', text: 'second' },
    ]),
    'first second',
  );
  assert.equal(reasoningOf(undefined), '');
});

test('per-user experts can hide shared memory while keeping their own history', (t) => {
  const memory = createMemory(tempDir(t));
  const bot = { id: 'b1', name: 'Water Expert', handle: 'uabc123-uf', team: 'dev' };
  memory.put(bot.id, { text: 'Own private fact.' });
  memory.put('team', { text: 'Shared team fact.' });
  memory.put('squad:dev', { text: 'Shared squad fact.' });
  memory.addDigest({ date: '2026-12-21', text: 'Shared daily digest.' });
  memory.addJournal({ bot: bot.id, task: 't1', title: 'Own journal entry', summary: 'Own journal summary.' });

  const privateText = memory.promptFor(bot, { shared: false });
  assert.match(privateText, /Own private fact/);
  assert.match(privateText, /Own journal summary/);
  assert.doesNotMatch(privateText, /Shared team fact|Shared squad fact|Shared daily digest/);
});
