// The For You feed inside Online > JanitorAI: a row in the site's Features menu (browse.list, api 2.12) whose rows
// the site's own grid, preview and import draw, plus two buttons on those rows (browse.result.action):
// Pass ("Not interested") and Open in swipe feed. The swipe feed itself stays the extension's own view, because a
// list can't carry a custom layout; a For You mode beside Characters/Lorebooks waits on Sigma's content modes.
import { ROW_MARK } from './core/recsys.js';

export const LIST_BATCH = 24;
const PROVIDER = 'janitorai';

/** Whether a result button's row is one of ours (the grid draws frozen copies, which keep the marker). */
export const isFeedRow = (hit) => !!hit && Object.prototype.hasOwnProperty.call(hit, ROW_MARK);

/**
 * @param {object} ctx  the client ctx
 * @param {{ feeds: { current(): object }, openInSwipe(id: string): void }} deps
 */
export function registerOnlineList(ctx, { feeds, openInSwipe }) {
    const toast = (text, kind = 'info') => ctx.CoreAPI.showToast?.(text, kind);
    const passed = new Set(); // ids passed from the grid this session: their button stays pressed

    ctx.ui.contribute('browse.list', {
        id: 'foryou',
        label: 'For You',
        icon: 'fa-wand-magic-sparkles',
        providerId: PROVIDER,
        // Each check of the row is the next batch: a list is one page, and only a fresh ask can bring more.
        async list() {
            try {
                const rows = await feeds.current().nextRows(LIST_BATCH);
                if (!rows.length) toast('Janitor For You: nothing new in your feed right now (or your filters hid it all).');
                return rows;
            } catch (e) {
                // say why in our words; an empty list then shows Sigma's empty state instead of a generic error
                toast(`Janitor For You: ${e?.message || e}`, 'error');
                return [];
            }
        },
    });

    ctx.ui.addAction('browseResult', {
        id: 'pass',
        label: 'Not interested',
        icon: 'fa-ban',
        when: ({ providerId, hit }) => providerId === PROVIDER && isFeedRow(hit),
        // passed here, or in the swipe feed (the same feed): never a second "not interested" for one card
        pressed: ({ key, hit }) => passed.has(key) || !!feeds.peek()?.isDismissed(String(hit?.character_id || key)),
        async run({ key, hit }) {
            const feed = feeds.current();
            if (passed.has(key) || feed.isDismissed(String(hit.character_id || key))) return toast('Already passed: it will not come back in your feed.');
            const ok = await feed.dismiss(String(hit.character_id || key));
            passed.add(key); // the button repaints pressed once this run settles
            const taught = ctx.settings.get('sendSignals') === true;
            toast(ok && taught ? 'Passed: JanitorAI was told you are not interested'
                : 'Passed: hidden from your feed here (turn on Teach the feed to tell JanitorAI too)');
        },
    });

    ctx.ui.addAction('browseResult', {
        id: 'open-swipe',
        label: 'Open in swipe feed',
        icon: 'fa-mobile-screen',
        // cards only: a view switch leaves the site's preview open over the swipe feed, and no door closes it
        when: ({ providerId, hit, surface }) => providerId === PROVIDER && surface === 'card' && isFeedRow(hit),
        run({ key, hit }) {
            openInSwipe(String(hit.character_id || key));
        },
    });
}
