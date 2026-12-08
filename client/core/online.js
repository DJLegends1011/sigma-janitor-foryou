// Opening Online > JanitorAI on a card's creator through Sigma's online.open command (api 2.13).
// online.open answers false, with nothing moved, when JanitorAI is switched off under Settings > Online
// (or the reader left Online while it loaded), and throws for a site nobody registered.
// A tag has no door yet (requested: online.open with a tag); the caller keeps a toast for it.
export const TAG_NEEDS_DOOR = 'Opening Online on a tag needs a Sigma feature (requested)';
const SITE_OFF = 'Turn on JanitorAI under Settings > Online to see this creator\'s characters.';

/** @returns {Promise<{ ok: true } | { ok: false, reason: string }>} */
export async function openCreatorInOnline(commands, card) {
    const id = String(card?.creatorId || '');
    if (!id) return { ok: false, reason: 'This card does not say who made it.' };
    const name = String(card?.creatorName || '') || id;
    try {
        const opened = await commands.run('online.open', { provider: 'janitorai', creator: { id, name } });
        return opened === true ? { ok: true } : { ok: false, reason: SITE_OFF };
    } catch (e) {
        return { ok: false, reason: `Could not open Online: ${e?.message || e}` };
    }
}
