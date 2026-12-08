// node --test test/*.test.mjs   (from the extension folder)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fillNameMacros, CARD_BATCH, homePath, cardsPath, parseSlate, normalizeCard, passesFilters, makeEvent, cardEventPayloads, avatarUrl, characterUrl } from '../client/core/recsys.js';
import { stopgapJanitorToken, decodeExpiry } from '../client/core/session.js';
import { createFeed, createFeedHolder } from '../client/core/feed.js';
import { toJanitorRow, ROW_MARK, decodeEntities } from '../client/core/recsys.js';
import { isFeedRow, LIST_BATCH } from '../client/online-list.js';
import * as swipe from '../client/core/recsys.js';
import * as preview from '../client/core/preview.js';
import { openCreatorInOnline } from '../client/core/online.js';
import { createBackToForYou, BANNER_NAME_ID } from '../client/back-to-foryou.js';
import { register } from '../server/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'recsys.json'), 'utf8'));
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---------- paths ----------
test('paths stay under the consumer prefix and validate ids', () => {
    assert.equal(homePath(), '/hampter/recsys/home?limit=20&shape=ids');
    assert.match(homePath({ cursor: 'v3.a.b' }), /&cursor=v3\.a\.b$/);
    assert.equal(cardsPath([id(1), 'nope', id(2)]), `/hampter/recsys/home/cards?ids=${encodeURIComponent(`${id(1)},${id(2)}`)}`);
    assert.throws(() => cardsPath(['../x']));
    assert.equal(CARD_BATCH, 3);
    assert.throws(() => cardsPath([id(1), id(2), id(3), id(4)]), /at most 3/, 'the API answers 400 past three');
});

test('macros: {{user}} and {{char}} filled, case-insensitive; a missing name leaves the macro', () => {
    assert.equal(fillNameMacros('Hi {{user}}, I am {{Char}}. {{ USER }}!', { user: 'DJ', char: 'Maki' }), 'Hi DJ, I am Maki. DJ!');
    assert.equal(fillNameMacros('Hi {{user}}', {}), 'Hi {{user}}');
    assert.equal(normalizeCard(fx.cards.items[0]).chatName, 'Maki Zenin', 'no chat_name: the name before the first |');
});

// ---------- parsing ----------
test('slate: parses the live shape and de-dupes against seen ids', () => {
    const seen = new Set();
    const s = parseSlate(fx.home, seen);
    assert.equal(s.items.length, 3);
    assert.equal(s.items[0].recSource, 'vespa_ann');
    assert.ok(s.cursor.startsWith('v3.'));
    assert.equal(s.personalization, 'ready');
    assert.equal(parseSlate(fx.home, seen).items.length, 0, 'a second identical slate adds nothing');
});

test('card: normalizes the live cards shape', () => {
    const c = normalizeCard(fx.cards.items[0]);
    assert.equal(c.name, 'Maki Zenin | Succubus Series | JJK part');
    assert.equal(c.tokens, 2380);
    assert.equal(c.nsfw, true);
    assert.equal(c.chats, 1343);
    assert.equal(c.favorites, 390);
    assert.equal(c.followers, 4104);
    assert.ok(c.avatar.startsWith('https://ella.janitorai.com/bot-avatars/'));
    assert.ok(c.tags.includes('📺 Anime'));
    assert.equal(normalizeCard({ character: { ...fx.cards.items[0].character, is_deleted: true } }), null);
    assert.equal(normalizeCard(null), null);
});

test('creator avatar uses the profile avatar path, preserves HTTPS, and is absent when missing', () => {
    const item = fx.cards.items[0];
    assert.equal(normalizeCard(item).creatorAvatar, `https://ella.janitorai.com/avatars/${encodeURIComponent(item.creator_profile.avatar)}?width=100`);
    assert.equal(normalizeCard({ ...item, creator_profile: { avatar: 'https://example.com/avatar.webp?width=200' } }).creatorAvatar, 'https://example.com/avatar.webp?width=200');
    assert.equal(normalizeCard({ ...item, creator_profile: { avatar: 'a b.webp' } }).creatorAvatar, 'https://ella.janitorai.com/avatars/a%20b.webp?width=100');
    assert.equal(normalizeCard({ ...item, creator_profile: {} }).creatorAvatar, '');
    assert.equal(normalizeCard({ ...item, creator_profile: undefined }).creatorAvatar, '');
});

test('filters: NSFW off unless explicitly true; token floor', () => {
    const c = normalizeCard(fx.cards.items[0]);
    assert.equal(passesFilters(c, {}), false);
    assert.equal(passesFilters(c, { showNsfw: 'true' }), false, 'only boolean true opts in');
    assert.equal(passesFilters(c, { showNsfw: true }), true);
    assert.equal(passesFilters(c, { showNsfw: true, minTokens: 5000 }), false);
});

test('creator avatar: an http:// or other-scheme value is dropped, not mangled', () => {
    const base = fx.cards.items[0];
    const withAvatar = (a) => normalizeCard({ ...base, creator_profile: { ...base.creator_profile, avatar: a } }).creatorAvatar;
    assert.equal(withAvatar('http://evil.example/x.png'), '');
    assert.equal(withAvatar('javascript:alert(1)'), '');
    assert.equal(withAvatar('https://ella.janitorai.com/avatars/a.webp'), 'https://ella.janitorai.com/avatars/a.webp');
    assert.match(withAvatar('a b.webp'), /^https:\/\/ella\.janitorai\.com\/avatars\/a%20b\.webp\?width=100$/);
});

test('urls', () => {
    assert.equal(avatarUrl('a b.webp', 400), 'https://ella.janitorai.com/bot-avatars/a%20b.webp?width=400');
    assert.equal(avatarUrl('javascript:alert(1)'), 'https://ella.janitorai.com/bot-avatars/javascript%3Aalert(1)');
    assert.equal(characterUrl(id(1), 'Maki Zenin'), `https://janitorai.com/characters/${id(1)}_character-maki-zenin`);
});

// ---------- events ----------
test('event envelope matches the site (schema_version 1) and refuses big payloads', () => {
    const e = makeEvent('feed.character.shown', { a: 1 }, 'sess', 123);
    assert.deepEqual(Object.keys(e).sort(), ['client_ts', 'event_id', 'name', 'payload', 'platform', 'schema_version', 'session_id']);
    assert.equal(e.platform, 'web');
    assert.throws(() => makeEvent('x', { s: 'x'.repeat(5000) }, 's'));
    const p = cardEventPayloads({ id: id(1), impressionId: 'imp', position: 2, recSource: 'vespa_ann' }, { requestId: 'req', modelVersion: 'mv' }, 'cr', 1500.4);
    assert.equal(p.shown.surface_id, 'home_feed');
    assert.equal(p.dwell.dwell_ms, 1500);
    assert.equal(p.skipped.rec_source, 'vespa_ann');
});

// ---------- session stopgap ----------
const jwt = (exp) => `x.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.y`;
test('session: signed out, expired, ok, and no CoreAPI', () => {
    const ctx = (v) => ({ CoreAPI: { getSetting: () => v } });
    assert.deepEqual(stopgapJanitorToken({}), { ok: false, reason: 'no-api' });
    assert.deepEqual(stopgapJanitorToken(ctx(null)), { ok: false, reason: 'signed-out' });
    assert.deepEqual(stopgapJanitorToken(ctx(jwt(100)), 100_000), { ok: false, reason: 'expired' });
    const good = jwt(Math.floor(Date.now() / 1000) + 3600);
    assert.deepEqual(stopgapJanitorToken(ctx(good)), { ok: true, token: good });
    assert.equal(decodeExpiry('garbage'), 0);
    assert.deepEqual(stopgapJanitorToken({ CoreAPI: { getSetting: () => { throw new Error('x'); } } }), { ok: false, reason: 'no-api' });
});

// ---------- feed ----------
function fakeApi({ pages = 2, perPage = 5, nsfwEvery = 0, pending = 0 } = {}) {
    const calls = { home: 0, cards: 0, events: [], feedback: [], personalization: 0 };
    let n = 0;
    return {
        calls,
        async home({ cursor } = {}) {
            calls.home++;
            const page = cursor ? Number(cursor.split('.')[1]) : 0;
            if (pending > 0 && !cursor) { pending--; return { personalization: 'pending', items: [], next_cursor: '' }; }
            if (page >= pages) return { items: [], next_cursor: '' };
            const items = Array.from({ length: perPage }, () => ({ character_id: id(++n), impression_id: `imp${n}`, position: n, rec_source: 'vespa_ann' }));
            return { items, next_cursor: `v3.${page + 1}`, model_version: 'mv', request_id: `req${page}`, personalization: 'ready' };
        },
        async personalization() { calls.personalization++; return { status: 'ready' }; },
        async cards(ids) {
            calls.cards++;
            if (ids.length > 3) throw new Error('400 ids must contain no more than 3 elements');
            return { items: ids.map((cid, i) => ({ character_id: cid, favorite_count: 1, character: { id: cid, name: `C${cid.slice(-3)}`, creator_id: 'cr', total_tokens: 500, is_nsfw: nsfwEvery ? (Number(cid.slice(-3)) % nsfwEvery === 0) : false, is_public: true } })) };
        },
        async events(batch) { calls.events.push(...batch); },
        async notInterested(c, i) { calls.feedback.push([c, i]); },
    };
}

test('feed: walks forward across slates, back, and stops at the end', async () => {
    const api = fakeApi({ pages: 2, perPage: 3 });
    const feed = createFeed(api, { sleep: async () => {} });
    const first = await feed.start();
    assert.equal(first.id, id(1));
    const seenIds = [first.id];
    for (let c = await feed.next(); c; c = await feed.next()) seenIds.push(c.id);
    assert.equal(seenIds.length, 6, 'both slates, no duplicates');
    assert.equal(new Set(seenIds).size, 6);
    assert.equal((await feed.prev()).id, id(5));
    assert.equal(api.calls.events.length, 0, 'signals are off by default');
});

test('feed: NSFW cards are skipped client-side', async () => {
    const api = fakeApi({ pages: 1, perPage: 6, nsfwEvery: 2 });
    const feed = createFeed(api, { sleep: async () => {} });
    const out = [await feed.start()];
    for (let c = await feed.next(); c; c = await feed.next()) out.push(c);
    assert.deepEqual(out.map(c => c.id), [id(1), id(3), id(5)]);
});

test('feed: an all-NSFW feed with NSFW off reports what it hid (not "nothing left") and stops after 3 slates', async () => {
    const api = fakeApi({ pages: 10, perPage: 20, nsfwEvery: 1 });
    const feed = createFeed(api, { sleep: async () => {} });
    assert.equal(await feed.start(), null);
    const p = feed.position();
    assert.equal(p.hidden.nsfw, 60, 'three slates of 20, all hidden for NSFW');
    assert.equal(p.scanned, 60);
    assert.equal(api.calls.home, 3, 'gives up after 3 slates instead of paging forever');
    const shown = createFeed(fakeApi({ pages: 1, perPage: 3, nsfwEvery: 1 }), { filters: () => ({ showNsfw: true }), sleep: async () => {} });
    assert.ok(await shown.start(), 'with NSFW on the same feed shows cards');
});

test('feed: waits for personalization on a brand-new account', async () => {
    const api = fakeApi({ pending: 1 });
    const feed = createFeed(api, { sleep: async () => {} });
    assert.ok(await feed.start());
    assert.equal(api.calls.personalization, 1);
});

test('feed: with signals on it sends the site\'s events and feedback', async () => {
    let t = 0;
    const api = fakeApi({ pages: 1, perPage: 4 });
    const feed = createFeed(api, { sendSignals: () => true, now: () => (t += 1000), sleep: async () => {} });
    await feed.start();
    await feed.next();               // card 1: dwell + skipped
    await feed.notInterested();      // card 2: not_interested + feedback
    await feed.end();
    const names = api.calls.events.map(e => e.name);
    assert.equal(names[0], 'feed.session.started');
    for (const n of ['feed.character.shown', 'feed.character.dwell.ended', 'feed.character.skipped', 'feed.character.not_interested', 'feed.session.ended']) assert.ok(names.includes(n), n);
    assert.deepEqual(api.calls.feedback, [[id(2), 'imp2']]);
    assert.equal(new Set(api.calls.events.map(e => e.session_id)).size, 1);
});

test('backdrop plan ping-pongs even and odd images and clamps the end', () => {
    assert.deepEqual(swipe.backdropPlan(150, 100, 5), { a: 1, frac: .5, front: 0, slides: [2, 1] });
    assert.deepEqual(swipe.backdropPlan(200, 100, 5), { a: 2, frac: 0, front: 1, slides: [2, 3] });
    assert.deepEqual(swipe.backdropPlan(-10, 100, 5), { a: 0, frac: 0, front: 1, slides: [0, 1] });
    assert.deepEqual(swipe.backdropPlan(900, 100, 5), { a: 4, frac: 1, front: 1, slides: [4, null] });
    assert.deepEqual(swipe.backdropPlan(0, 0, 0), { a: 0, frac: 0, front: 1, slides: [null, null] });
});

for (const signals of [false, true]) test(`swipe goTo bookkeeping, signals=${signals}`, async () => {
    let t = 0;
    const api = fakeApi({ pages: 1, perPage: 9, nsfwEvery: 2 });
    const requests = [];
    const cards = api.cards;
    api.cards = ids => { requests.push(ids); return cards(ids); };
    const feed = createFeed(api, { sendSignals: () => signals, now: () => t, filters: () => ({ minTokens: 100 }) });
    await feed.start();
    await feed.loadMore(6);
    assert.deepEqual(feed.cards().map(c => c.id), [id(1), id(3), id(5), id(7), id(9)]);
    assert.ok(requests.length >= 3);
    assert.ok(requests.every(ids => ids.length <= 3));
    t = 1200;
    await feed.goTo(3);
    assert.equal(feed.current().id, id(7));
    await feed.goTo(3); // observer reporting the same slide is not another impression
    feed.markEngaged();
    t = 3500;
    await feed.goTo(1);
    await feed.end();
    const events = api.calls.events;
    if (!signals) assert.deepEqual(events, []);
    else {
        assert.deepEqual(events.filter(e => e.name === 'feed.character.shown').map(e => e.payload.character_id), [id(1), id(7), id(3)]);
        assert.deepEqual(events.filter(e => e.name === 'feed.character.skipped').map(e => e.payload.character_id), [id(1), id(3)]);
        assert.equal(events.find(e => e.name === 'feed.character.dwell.ended').payload.dwell_ms, 1200);
        assert.equal(events.find(e => e.name === 'feed.session.ended').payload.cards_shown, 3);
    }
});

test('preview readiness fails safely for absent, throwing and stalled registry internals', async () => {
    const p = { id: 'janitorai', browseView: { _initialized: false } };
    const document = { getElementById: () => ({ classList: { contains: () => true } }) };
    for (const activateProvider of [undefined, () => { throw Error('cold'); }, () => new Promise(() => {})]) {
        const window = { ProviderRegistry: { activateProvider, deactivateCurrentProvider() {}, getActiveProviderId: () => 'janitorai' } };
        const result = await preview.stopgapReadyProviderPreview(p, { window, document, timeoutMs: 5 });
        assert.equal(result.ok, false);
        assert.match(result.reason, /Online/);
    }
    let parked = 0;
    const window = { ProviderRegistry: {
        activateProvider: async () => { p.browseView._initialized = true; },
        getActiveProviderId: () => p.id,
        deactivateCurrentProvider: () => { parked++; },
    } };
    assert.deepEqual(await preview.stopgapReadyProviderPreview(p, { window, document }), { ok: true });
    assert.equal(parked, 1);
});

test('turning Teach off discards queued signals before leave flushes', async () => {
    let enabled = true;
    const api = fakeApi();
    const feed = createFeed(api, { sendSignals: () => enabled });
    await feed.start();
    enabled = false;
    await feed.end();
    assert.deepEqual(api.calls.events, []);
});

// ---------- server ----------
test('server: registers a recsys-only consumer and reports it', async () => {
    let spec = null;
    const routes = {};
    register({ get: (p, fn) => { routes[p] = fn; } }, { browser: { consumer: (s) => { spec = s; return `janitor-foryou:${s.name}`; } } });
    assert.equal(spec.origin, 'https://janitorai.com');
    assert.equal(spec.fetchPrefix, '/hampter/recsys/');
    let body;
    routes['/status']({}, { json: (b) => { body = b; } });
    assert.deepEqual(body, { available: true, reason: '', consumer: 'janitor-foryou:janitor' });
});

test('server: a missing browser door degrades to unavailable', () => {
    const routes = {};
    const warn = console.warn; console.warn = () => {};
    try { register({ get: (p, fn) => { routes[p] = fn; } }, { browser: { consumer: () => { throw new Error('no browser'); } } }); }
    finally { console.warn = warn; }
    let body;
    routes['/status']({}, { json: (b) => { body = b; } });
    assert.equal(body.available, false);
    assert.match(body.reason, /no browser/);
});

// ---------- boundary lint (Sigma's extension-kit), when a checkout is beside us ----------
// ---------- Online list (browse.list, api 2.12) ----------
// The fields the JanitorAI site's own card and preview read from a listing row (janitorai-browse.js createCard,
// janitorai-api.js normalizeHampterHit in Sigma 1.5.0): a row of ours must carry every one.
const SITE_ROW_KEYS = ['character_id', 'name', 'avatar', 'raw_avatar', 'description', 'tags', 'creator_name', 'creator_id',
    'created_at', 'is_nsfw', 'chat_count', 'message_count', 'total_tokens', 'is_proxy_enabled'];

test('row: a live cards item becomes a JanitorAI listing row with our marker', () => {
    const item = fx.cards.items[0];
    const row = toJanitorRow(item, 'imp-1');
    for (const k of SITE_ROW_KEYS) assert.ok(k in row, k);
    assert.equal(row.character_id, item.character.id);
    assert.equal(row.avatar, item.character.avatar, 'the raw avatar name: the site builds its own sized URL');
    assert.equal(row.chat_count, item.character.stats?.chat || 0);
    assert.deepEqual(row.tags.slice(-item.character.custom_tags.length).map(t => t.name), item.character.custom_tags, 'custom tags after site tags');
    assert.equal(row[ROW_MARK], 'imp-1');
    assert.ok(isFeedRow(row) && isFeedRow({ ...row }), 'a frozen copy keeps the marker');
    assert.equal(isFeedRow({ character_id: row.character_id }), false, "the site's own rows have none");
    assert.equal(toJanitorRow({ character: { ...item.character, is_public: false } }), null);
    assert.equal(toJanitorRow({ character: { ...item.character, name: 'A &amp; B', chat_name: '' } }).name, 'A & B');
});

test('list: each ask is the next batch, never a card already listed, filters applied', async () => {
    const api = fakeApi({ pages: 4, perPage: 10, nsfwEvery: 4 });
    const feed = createFeed(api, { sleep: async () => {} });
    const a = await feed.nextRows(12);
    const b = await feed.nextRows(12);
    assert.equal(a.length, 12);
    assert.equal(b.length, 12);
    const ids = [...a, ...b].map(r => r.character_id);
    assert.equal(new Set(ids).size, 24, 'no repeats across asks');
    assert.ok(ids.every(cid => Number(cid.slice(-3)) % 4 !== 0), 'NSFW stays hidden with Show NSFW off');
    const rest = await feed.nextRows(50);
    assert.equal(a.length + b.length + rest.length, 30, 'the feed runs dry: 40 recommendations, 10 NSFW');
    assert.deepEqual(await feed.nextRows(5), []);
    assert.equal(LIST_BATCH, 24);
});

test('list: Pass from the grid hides the card in both faces and tells the site only with Teach on', async () => {
    for (const teach of [false, true]) {
        const api = fakeApi({ pages: 1, perPage: 6 });
        const feed = createFeed(api, { sendSignals: () => teach, sleep: async () => {} });
        const rows = await feed.nextRows(6);
        const target = rows[2].character_id;
        assert.equal(await feed.dismiss(target), true);
        assert.equal(feed.isDismissed(target), true);
        assert.equal(feed.cards().some(c => c.id === target), false, 'gone from the swipe feed too');
        assert.equal(feed.indexOf(target), -1);
        assert.deepEqual(api.calls.feedback, teach ? [[target, rows[2][ROW_MARK]]] : []);
        await feed.end();
        assert.equal(api.calls.events.some(e => e.name === 'feed.character.not_interested'), teach);
        assert.equal(await feed.dismiss(id(999)), false, 'an unknown id is refused');
    }
});

test('feed: the swipe view and the Online list asking at once never fetch one cursor twice or end the feed early', async () => {
    const api = fakeApi({ pages: 4, perPage: 10 });
    const seen = [];
    const home = api.home;
    api.home = async (o) => { seen.push(o?.cursor || ''); await new Promise(r => setTimeout(r, 5)); return home(o); };
    const feed = createFeed(api, { sleep: async () => {} });
    const [a, b, c] = await Promise.all([feed.nextRows(12), feed.loadMore(5), feed.nextRows(12)]);
    assert.equal(new Set(seen).size, seen.length, `each cursor fetched once: ${seen}`);
    assert.equal(a.length + c.length, 24);
    assert.equal(new Set([...a, ...c].map(r => r.character_id)).size, 24);
    assert.equal(feed.position().hasMore, true, 'the feed is not ended early');
    assert.equal((await feed.nextRows(50)).length, 16, 'the rest of the 40 still comes');
    void b;
});

test('row: numeric and named entities decode like the site listing; unknown ones stay', () => {
    assert.equal(decodeEntities('It&#39;s &#x27;Maki&#x27; &hellip; &amp; &mdash; &bogus; &#0;'), "It's 'Maki' \u2026 & \u2014 &bogus; &#0;");
});

test('shared feed: current() is one feed, reset() ends the old one and hands a new one', async () => {
    let made = 0, ended = 0;
    const holder = createFeedHolder(() => ({ n: ++made, end: async () => { ended++; } }));
    assert.equal(holder.peek(), null);
    const a = holder.current();
    assert.equal(holder.current(), a);
    const b = holder.reset();
    assert.notEqual(a, b);
    assert.equal(holder.current(), b);
    await new Promise(r => setImmediate(r));
    assert.equal(ended, 1);
});

test('creator: opens Online > JanitorAI on the card\'s creator id; a switched-off site, a throw and no id answer a reason', async () => {
    const calls = [];
    const commands = (answer) => ({ run: async (name, args) => { calls.push([name, args]); if (answer instanceof Error) throw answer; return answer; } });
    const card = normalizeCard(fx.cards.items[0]);
    assert.ok(card.creatorId, 'fixture card carries a creator id');
    assert.deepEqual(await openCreatorInOnline(commands(true), card), { ok: true });
    assert.deepEqual(calls[0], ['online.open', { provider: 'janitorai', creator: { id: card.creatorId, name: card.creatorName } }]);
    assert.match((await openCreatorInOnline(commands(false), card)).reason, /Settings > Online/);
    assert.match((await openCreatorInOnline(commands(undefined), card)).reason, /Settings > Online/, 'undefined (no such command) is a refusal, not success');
    assert.match((await openCreatorInOnline(commands(new Error('online.open: unknown site')), card)).reason, /unknown site/);
    calls.length = 0;
    assert.equal((await openCreatorInOnline(commands(true), { ...card, creatorId: '' })).ok, false);
    assert.equal(calls.length, 0, 'no id: nothing is asked');
    await openCreatorInOnline(commands(true), { ...card, creatorName: '' });
    assert.equal(calls[0][1].creator.name, card.creatorId, 'a missing name falls back to the id');
});

// a page just big enough for the back button: the banner's actions row, its name, and popups by selector
function fakePage() {
    const page = { onlineShown: true, popups: [], name: 'Moonlit', clicks: [] };
    const el = (tag) => {
        const node = { tag, id: '', className: '', title: '', innerHTML: '', parent: null, listeners: {},
            get isConnected() { return !!this.parent; },
            getClientRects() { return this.parent && page.onlineShown ? [{}] : []; },
            remove() { if (this.parent) this.parent.kids = this.parent.kids.filter(k => k !== this); this.parent = null; },
            addEventListener(type, fn) { this.listeners[type] = fn; },
            click() { this.listeners.click?.(); } };
        return node;
    };
    const actions = { kids: [], prepend(n) { n.parent = this; this.kids.unshift(n); } };
    page.actions = actions;
    page.document = {
        createElement: el,
        getElementById: (id) => id === BANNER_NAME_ID ? { textContent: page.name } : actions.kids.find(k => k.id === id) || null,
        querySelector: () => page.bannerGone ? null : actions,
        querySelectorAll: () => page.popups.map(() => ({ getClientRects: () => [{}] })),
    };
    return page;
}
function fakeCtx() {
    const overlays = [];
    return { overlays, ui: { addOverlay(spec) { overlays.push(spec); return `ext-janitor-foryou-${spec.id}`; } } };
}

test('back to For You: the banner button, Back and Escape return to the feed; popups, another creator and the ✕ come first', () => {
    const page = fakePage(), ctx = fakeCtx();
    let backs = 0;
    const back = createBackToForYou(ctx, { goBack: () => { backs++; }, document: page.document });
    const overlay = ctx.overlays[0];
    assert.equal(overlay.id, 'back');
    assert.equal(overlay.visible(), false, 'nothing armed: Back is the app\'s');
    assert.equal(back.arm(), true);
    const btn = page.actions.kids[0];
    assert.equal(btn.id, 'ext-janitor-foryou-back', 'the button is the overlay element');
    assert.equal(overlay.visible(), true);
    page.popups.push('preview');
    assert.equal(overlay.visible(), false, 'an open preview takes Back first');
    page.popups.length = 0;
    page.name = 'SomeoneElse';
    assert.equal(overlay.visible(), false, 'another creator opened inside Online is not our trip');
    page.name = 'Moonlit';
    page.onlineShown = false;
    assert.equal(overlay.visible(), false, 'Online not on screen');
    page.onlineShown = true;
    overlay.close();
    assert.equal(backs, 1, 'Back / Escape returns to the feed');
    assert.equal(page.actions.kids.length, 0, 'and the button goes');
    assert.equal(overlay.visible(), false);
    back.arm(); page.actions.kids[0].click();
    assert.equal(backs, 2, 'the button returns too');
    back.arm(); overlay.close({ leaving: true });
    assert.equal(backs, 2, 'switching the extension off never navigates');
    page.bannerGone = true;
    assert.equal(back.arm(), false, 'no banner where expected: no button, Back works as before');
    assert.equal(overlay.visible(), false);
});

// ---------- in Σ: the list and the result buttons are registered as the site expects ----------
const kitPath = [process.env.SIGMA_DIR && path.join(process.env.SIGMA_DIR, 'tools/extension-kit/index.mjs'),
    'D:/ProjectSigma-main/tools/extension-kit/index.mjs'].filter(Boolean).find(p => fs.existsSync(p));

test('in Σ: For You is a JanitorAI list; Pass / Open in swipe feed show only on its rows', { skip: !kitPath && 'no Σ checkout' }, async () => {
    const { startSigma } = await import(pathToFileURL(kitPath).href);
    const sigma = await startSigma({ extensions: [path.resolve(here, '..')] });
    let page;
    try {
        await sigma.session.enable('janitor-foryou', true);
        page = await sigma.session.page();
        const toasts = [];
        page.CoreAPI.showToast = (text, kind) => { toasts.push([text, kind]); };
        await page.boot();
        const H = page.host;
        const lists = H.listsFor('janitorai');
        assert.deepEqual(lists.map(l => [l.key, l.label]), [['janitor-foryou/foryou', 'For You']]);
        assert.equal(H.listsFor('chub').length, 0, 'JanitorAI only');
        const actions = H.getActions('browseResult');
        assert.deepEqual(actions.map(a => a.key).sort(), ['browseResult:janitor-foryou/open-swipe', 'browseResult:janitor-foryou/pass']);
        const ours = toJanitorRow(fx.cards.items[0], 'imp');
        const ctxFor = (providerId, hit) => Object.freeze({ providerId, key: hit.character_id, hit: Object.freeze({ ...hit }), surface: 'card', anchor: null });
        const open = actions.find(a => a.key.endsWith('/open-swipe'));
        assert.equal(H.actionShows(open, { ...ctxFor('janitorai', ours), surface: 'preview' }), false, 'Open in swipe feed is not offered in the preview (it would stay open over the feed)');
        const pass = actions.find(a => a.key.endsWith('/pass'));
        assert.equal(H.actionPressed(pass, ctxFor('janitorai', ours)), false, 'not pressed before any pass');
        for (const a of actions) {
            assert.equal(H.actionShows(a, ctxFor('janitorai', ours)), true, `${a.key} on a For You row`);
            const { [ROW_MARK]: _, ...siteRow } = ours;
            assert.equal(H.actionShows(a, ctxFor('janitorai', siteRow)), false, `${a.key} not on the site's own rows`);
            assert.equal(H.actionShows(a, ctxFor('chub', ours)), false, `${a.key} not on another site`);
        }
        // signed out in this throwaway Σ: the list answers no rows and says why in its own toast
        const rows = await H.runList('janitor-foryou/foryou', { providerId: 'janitorai' });
        assert.deepEqual(rows, []);
        assert.ok(toasts.some(([t, k]) => /^Janitor For You: /.test(t) && k === 'error'), JSON.stringify(toasts));
        // the back button's overlay joined the app's stack at init, below the app's dialogs' tiers
        const ovl = page.log.overlays.find(([verb, cfg]) => verb === 'register' && cfg.id === 'ext-janitor-foryou-back');
        assert.ok(ovl, JSON.stringify(page.log.overlays.map(([v, c]) => [v, c?.id ?? c])));
        assert.equal(typeof ovl[1].visible, 'function');
        // the creator button's door: this Σ's contract has online.open, and the button's call reaches it with JanitorAI's creator id
        assert.equal(page.registry.hasCommand('online.open'), true);
        const card = normalizeCard(fx.cards.items[0]);
        await openCreatorInOnline({ run: (name, args) => page.registry.runCommand(name, args) }, card);
        assert.deepEqual(page.log.commands.filter(([name]) => name === 'online.open'), [['online.open', { provider: 'janitorai', creator: { id: card.creatorId, name: card.creatorName } }]]);
    } finally {
        page?.close();
        await sigma.close();
    }
});

test('lintExtension passes', async (t) => {
    const sigma = process.env.SIGMA_DIR || 'D:/ProjectSigma-main';
    const lint = path.join(sigma, 'tools', 'extension-kit', 'lint.mjs');
    if (!fs.existsSync(lint)) return t.skip('no Sigma checkout');
    const { lintExtension } = await import(pathToFileURL(lint).href);
    const res = await lintExtension(path.resolve(here, '..'));
    const problems = Array.isArray(res) ? res : (res?.problems || res?.failures || []);
    assert.deepEqual(problems, []);
});
