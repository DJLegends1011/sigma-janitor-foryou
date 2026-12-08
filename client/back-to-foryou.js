// "← For You" in Online > JanitorAI's creator banner after a creator tap from the swipe feed.
// The button, a phone's Back and Escape all return to the feed; the banner's own ✕ still just clears the filter.
//
// STOPGAP until Sigma can send Back to the view that ran online.open (requested). Two internals:
// - the button sits in JanitorAI's banner (#janitoraiCreatorBanner .browse-author-banner-actions), core markup
//   that a Sigma update can move; if it's missing the button isn't shown and Back works as before.
// - an extension overlay (ctx.ui.addOverlay) outranks the app's own popups on a phone's Back, so this one
//   answers "not visible" while any other popup is open: the preview, a sheet, a dropdown or a confirm closes first.
export const BANNER_ID = 'janitoraiCreatorBanner';
export const BANNER_NAME_ID = 'janitoraiCreatorBannerName';
const ACTIONS_SEL = `#${BANNER_ID} .browse-author-banner-actions`;
// open popups that must take a Back or Escape before we do (the app's overlay families, phone sheets, menus)
export const OTHER_POPUPS = [
    '.modal-overlay:not(.hidden)', '.cl-modal.visible', '.confirm-modal:not(.hidden)', '.cl-confirm-overlay:not(.hidden)',
    '.mobile-sheet-overlay:not(.hidden)', '.mobile-online-search-overlay:not(.hidden)', '.mobile-avatar-viewer',
    '#browseAvatarViewer', '#galleryViewerModal.visible', '#clContextMenu.visible', '.custom-select-menu:not(.hidden)',
    'body > .dropdown-menu:not(.hidden)', '#tagFilterPopup:not(.hidden)', '#playlistFilterPopup:not(.hidden)',
    // the topbar's own menus (a phone's Back closes them at a later tier than ours)
    '#searchSettingsMenu:not(.hidden)', '#moreOptionsMenu:not(.hidden)', '#notificationsDropdown:not(.hidden)', '#advFilterPanel:not(.hidden)',
].join(', ');

const shown = el => !!el && el.getClientRects().length > 0;

/**
 * @param {object} ctx the extension's ctx
 * @param {{ goBack: () => void, document?: Document }} opts
 */
export function createBackToForYou(ctx, { goBack, document = globalThis.document }) {
    let armed = null; // { name } of the creator we opened, while the trip can return
    let button = null;
    const elementId = ctx.ui.addOverlay({
        id: 'back',
        close: (how) => {
            const was = armed;
            disarm();
            if (was && !how?.leaving) goBack();
        },
        visible: () => isLive(),
    });

    function bannerName() { return document.getElementById(BANNER_NAME_ID)?.textContent?.trim() || ''; }
    function isLive() {
        if (!armed || !button?.isConnected || !shown(button)) return false;
        // the reader moved on to another creator inside Online: that's their trip now, not ours
        if (armed.name && bannerName() !== armed.name) return false;
        return ![...document.querySelectorAll(OTHER_POPUPS)].some(shown);
    }
    function disarm() {
        armed = null;
        button?.remove();
        button = null;
    }
    /** After online.open landed on a creator: show the button. False when the banner isn't where we expect. */
    function arm() {
        disarm();
        const actions = document.querySelector(ACTIONS_SEL);
        if (!actions) return false;
        button = document.createElement('button');
        button.type = 'button';
        button.id = elementId;
        button.className = 'glass-btn jfy-back-foryou';
        button.title = 'Back to For You';
        button.innerHTML = '<i class="fa-solid fa-arrow-left"></i><span>For You</span>';
        button.addEventListener('click', () => { disarm(); goBack(); });
        actions.prepend(button);
        armed = { name: bannerName() };
        return true;
    }
    return { arm, disarm, isLive, elementId };
}
