// Janitor For You: JanitorAI's personalized "For you" feed inside Sigma.
// Two faces of one feed: the swipe feed (the extension's own view) and a For You list in Online > JanitorAI.
import { mountView } from './view.js';
import { createApi } from './api.js';
import { createFeed, createFeedHolder } from './core/feed.js';
import { registerOnlineList } from './online-list.js';
import { createBackToForYou } from './back-to-foryou.js';

const VIEW = 'ext:janitor-foryou/foryou';
let view = null;

export default {
    init(ctx) {
        const api = createApi(ctx);
        const minTokens = () => Number(ctx.settings.get('minTokens') ?? 100) || 0;
        const feeds = createFeedHolder(() => createFeed(api, {
            filters: () => ({ showNsfw: ctx.settings.get('showNsfw') === true, minTokens: minTokens() }),
            sendSignals: () => ctx.settings.get('sendSignals') === true,
        }));
        let pendingFocus = '';
        const back = createBackToForYou(ctx, { goBack: () => ctx.commands.run('view.switch', { view: VIEW }) });

        ctx.ui.contribute('app.action', {
            id: 'foryou',
            label: 'Janitor For You',
            icon: 'fa-wand-magic-sparkles',
            when: ({ view: v } = {}) => v !== VIEW,
            run: () => ctx.commands.run('view.switch', { view: VIEW }),
        });

        ctx.ui.contribute('shell.view', {
            id: 'foryou',
            label: 'For You',
            icon: 'fa-wand-magic-sparkles',
            render(el) {
                view?.dispose();
                view = mountView(el, ctx, { feeds, api, back });
                if (pendingFocus) { view.focus(pendingFocus); pendingFocus = ''; }
            },
            enter: () => view?.enter(),
            leave: () => view?.leave(),
            refresh: () => view?.refresh(),
        });

        registerOnlineList(ctx, {
            feeds,
            openInSwipe(id) {
                if (view) view.focus(id); else pendingFocus = id;
                ctx.commands.run('view.switch', { view: VIEW });
            },
        });

        ctx.ui.addSettingsSection((body) => {
            const root = document.createElement('div');
            body.innerHTML = '';
            body.appendChild(root);
            const on = (k) => ctx.settings.get(k) === true;
            const esc = value => ctx.CoreAPI.escapeHtml(String(value ?? ''));
            root.innerHTML = `
                <label class="jfy-setting"><input type="checkbox" class="cl-switch-input" data-k="sendSignals" ${on('sendSignals') ? 'checked' : ''}><span class="cl-switch"></span>
                    Teach the feed (send views, skips and "not interested" to JanitorAI, as the site does)</label>
                <label class="jfy-setting"><input type="checkbox" class="cl-switch-input" data-k="showNsfw" ${on('showNsfw') ? 'checked' : ''}><span class="cl-switch"></span>
                    Show NSFW characters</label>
                <label class="jfy-setting">Hide characters under <input type="number" min="0" step="50" class="glass-input jfy-num" data-k="minTokens" value="${esc(minTokens())}"> tokens</label>
                <p class="settings-hint">The grid version of the feed is in Online &gt; JanitorAI &gt; Features &gt; For You.</p>`;
            root.addEventListener('change', (ev) => {
                const k = ev.target.dataset.k;
                if (!k) return;
                ctx.settings.set(k, ev.target.type === 'checkbox' ? ev.target.checked : Math.max(0, Number(ev.target.value) || 0));
                // new filters mean a new feed for both faces
                if (view) view.refresh(); else feeds.reset();
            });
        });
    },

    dispose() {
        view?.dispose();
        view = null;
    },
};
