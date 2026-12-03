import assert from 'node:assert/strict';
import test from 'node:test';

const loadFeed = () => import('../public/evangelho.js');

const live = { id: 'mensagem', createdAt: '2026-12-03T10:00:00Z' };
const clip = { id: 'devocional', createdAt: '2026-12-03T12:00:00Z' };

test('the current invitation takes precedence when an account is ready', async () => {
  const { evangelhoRoute } = await loadFeed();
  assert.deepEqual(evangelhoRoute('?live=convite-123&profile=42', '43'), { view: 'room', id: 'convite-123' });
  assert.deepEqual(evangelhoRoute('?profile=43', '43'), { view: 'profile', id: '43' });
});

test('the feed combines lives and clips by recency and applies its selected filter', async () => {
  const { feedItems } = await loadFeed();
  assert.deepEqual(feedItems([live], [clip], 'all'), [
    { kind: 'clip', entry: clip }, { kind: 'live', entry: live }
  ]);
  assert.deepEqual(feedItems([live], [clip], 'live'), [{ kind: 'live', entry: live }]);
  assert.deepEqual(feedItems([live], [clip], 'clip'), [{ kind: 'clip', entry: clip }]);
});
