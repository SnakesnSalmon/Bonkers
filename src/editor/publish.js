/**
 * The editor's Publish dialog (Milestone 10d): sign in, check the publishing
 * rules, and upload the level (or update the one already published from it).
 *
 * Publishing needs: online levels set up (config.js online), a signed-in
 * account (email link, or Google), a clear of the level in test play from the
 * start with its current rules (kept in localStorage "editorClear" as
 * {hash, time, run}), and names that pass the word filter. The database
 * checks all of it again (supabase/schema.sql).
 */
import { CONFIG as C } from '../config.js';
import { load, loadProfile, save } from '../core/storage.js';
import { formatTime } from '../ui/hud.js';
import { currentUser, getClient, onAuthChange, onlineConfigured, returningFromSignIn, sendSignInLink, signInError, signInWithGoogle, signOut, verifySignInCode } from '../online/supabase.js';
import { onlineErrorMessage, onlineLevelLink, publishLevel, publishProblems, uploadsLeft } from '../online/levels.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Test play reported a clear (main.js customLevelCleared). */
export function rememberClear(ed, { hash, time, run }) {
  if (typeof hash !== 'string' || typeof time !== 'number' || typeof run !== 'string') return;
  save('editorClear', { hash, time, run });
  ed.toast(`Cleared in ${formatTime(time)}: you can publish this level now`);
}

/** Opening the editor from a sign-in link: say how it went, and continue publishing. */
export async function afterSignInLink(ed) {
  if (!onlineConfigured() || !returningFromSignIn()) return;
  const err = signInError();
  if (err) {
    ed.toast(`Sign-in didn't work: ${err}`);
    return;
  }
  try {
    await getClient(); // reads the session from the address
    const user = await currentUser();
    if (user) openPublish(ed);
  } catch (e) {
    ed.toast(`Sign-in didn't work: ${e.message}`);
  }
}

let sentTo = null; // the email a sign-in link/code was last sent to (kept while the page is open)

export async function openPublish(ed) {
  const body = ed.modal('Publish online', '<p class="ed-dim">Connecting…</p>');
  if (!onlineConfigured()) {
    body.innerHTML = `<p>Online levels aren't set up in this copy of the game yet.</p>
      <p class="ed-dim">To set them up, follow the README section <b>Online levels</b> (a free Supabase project), then put its URL and publishable key in <code>src/config.js</code> → <code>online</code>.</p>
      <p class="ed-dim">You can still share levels with <b>Share</b> (link, code or .json file).</p>`;
    return;
  }
  let client;
  try {
    client = await getClient();
  } catch (err) {
    body.innerHTML = '<p class="ed-share-msg bad"></p>';
    body.firstChild.textContent = err.message;
    return;
  }
  let note = null; // [text, bad] shown under the buttons across re-renders
  let done = null; // the last publish in this dialog: {updated, version}, shown as a banner on top

  const render = async () => {
    if (!body.isConnected) return;
    const user = await currentUser();
    const profile = loadProfile();
    const clear = load('editorClear', null);
    const { problems, cleared } = publishProblems(ed.level, clear, profile.name);
    const onlineId = ed.onlineId();
    const left = user ? await uploadsLeft(client) : null;
    if (!body.isConnected) return;
    const max = C.online.LEVEL_UPLOADS_PER_DAY;
    const check = (ok, text, extra = '') => `<li class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${text}${extra}</li>`;
    const others = problems.filter((p) => !p.startsWith('Finish the level'));
    const canNew = !!user && !problems.length && left !== 0;
    const canUpdate = !!user && !problems.length && !!onlineId;
    body.innerHTML = `
      ${
        done
          ? `<div class="ed-published" role="status"><b>${done.updated ? 'Updated!' : 'Published!'}</b><span>${done.updated ? `"${esc(ed.level.name)}" is now version ${done.version}.` : `"${esc(ed.level.name)}" is online. Anyone with the link can play it.`}</span></div>`
          : ''
      }
      <h3>Account</h3>
      ${
        user
          ? `<p>Signed in as <b>${esc(user.email ?? 'you')}</b> <button type="button" data-pub="signout">Sign out</button></p>`
          : `<p class="ed-dim">Playing and sharing levels need no account; publishing does. Signing in means you agree to the <a href="terms.html" target="_blank" rel="noopener">terms</a> and <a href="privacy.html" target="_blank" rel="noopener">privacy policy</a>.</p>
             <div class="ed-row"><input type="email" data-pub="email" placeholder="you@example.com" autocomplete="email" value="${esc(sentTo ?? '')}" /><button type="button" data-pub="link">${sentTo ? 'Send again' : 'Email me a sign-in link'}</button></div>
             ${sentTo ? `<p class="ed-dim">Opened the email on another device (like your phone)? Type the code from it here instead:</p>
             <div class="ed-row"><input type="text" data-pub="code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="code from the email" /><button type="button" data-pub="verify">Sign in with the code</button></div>` : ''}
             ${C.online.ONLINE_GOOGLE_SIGN_IN ? '<div class="ed-row"><button type="button" data-pub="google">Sign in with Google</button></div>' : ''}`
      }
      <p class="ed-dim">Your name on levels: <b>${esc(profile.name)}</b> (change it in the main menu)</p>
      <h3>Before publishing "${esc(ed.level.name)}"</h3>
      <ul class="ed-checks">
        ${check(cleared, cleared ? `Finished in test play: ${formatTime(clear.time)}` : 'Finish it in test play, from the start, with its current rules', cleared ? '' : ' <button type="button" data-pub="play">▶ Play</button>')}
        ${others.map((p) => check(false, esc(p))).join('')}
        ${check(!!user, user ? 'Signed in' : 'Sign in (above)')}
        ${user && left !== null ? check(left > 0 || !!onlineId, `${left} of ${max} new uploads left today`) : ''}
      </ul>
      <div class="ed-row">
        ${onlineId ? `<button type="button" data-pub="update" class="ed-play" ${canUpdate ? '' : 'disabled'}>Update your published level</button>` : ''}
        <button type="button" data-pub="new" ${onlineId ? '' : 'class="ed-play"'} ${canNew ? '' : 'disabled'}>${onlineId ? 'Publish as a new level' : 'Publish'}</button>
      </div>
      <p class="ed-share-msg"></p>
      ${
        onlineId
          ? `<label class="ed-block">Published at<input readonly value="${esc(onlineLevelLink(onlineId))}" data-pub="url" /></label>
             <div class="ed-row"><button type="button" data-pub="copy">Copy link</button></div>`
          : ''
      }
      <p class="ed-dim">Your clear time and its recording are uploaded with the level (they show it can be beaten). Editing a published level makes a new version with a fresh leaderboard.</p>`;
    if (note) msg(...note);
  };

  const msg = (text, bad = false) => {
    note = [text, bad];
    const el = body.querySelector('.ed-share-msg');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('bad', bad);
  };

  const publish = async (asNew) => {
    const profile = loadProfile();
    const clear = load('editorClear', null);
    const { problems, level } = publishProblems(ed.level, clear, profile.name);
    if (problems.length) return msg(problems[0], true);
    for (const b of body.querySelectorAll('[data-pub=new], [data-pub=update]')) b.disabled = true;
    msg('Publishing…');
    try {
      ed.saveToMyLevels(true); // the published level is kept in My levels too
      const res = await publishLevel(client, level, clear, profile.name, asNew ? null : ed.onlineId());
      ed.setOnlineId(res.id);
      done = { updated: res.updated, version: res.version };
      note = null; // the banner on top says it
    } catch (err) {
      done = null;
      note = [onlineErrorMessage(err), true];
    }
    await render();
    for (const el of [body, body.closest('.ed-modal-card')]) if (el) el.scrollTop = 0; // show the banner
  };

  body.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-pub]')?.dataset.pub;
    if (!act) return;
    try {
      if (act === 'play') {
        ed.closeModal();
        ed.startTest(false);
      } else if (act === 'link') {
        const email = body.querySelector('[data-pub=email]').value.trim();
        if (!/^\S+@\S+\.\S+$/.test(email)) return msg('Type your email address first.', true);
        ed.saveDraft();
        msg('Sending…');
        await sendSignInLink(email);
        sentTo = email;
        note = [`Sign-in email sent to ${email}. Open its link in this browser, or type its code above.`, false];
        render();
      } else if (act === 'verify') {
        const code = body.querySelector('[data-pub=code]').value.replace(/s/g, '');
        if (!/^d{6,10}$/.test(code)) return msg('Type the code from the email (just the digits).', true);
        msg('Checking the code…');
        await verifySignInCode(sentTo, code);
        note = ['Signed in.', false];
        render();
      } else if (act === 'google') {
        ed.saveDraft();
        await signInWithGoogle();
      } else if (act === 'signout') {
        await signOut();
        note = null;
        render();
      } else if (act === 'new' || act === 'update') {
        await publish(act === 'new');
      } else if (act === 'copy') {
        const url = body.querySelector('[data-pub=url]').value;
        try {
          await navigator.clipboard.writeText(url);
          msg('Link copied');
        } catch {
          window.prompt('Copy the link:', url);
        }
      }
    } catch (err) {
      msg(onlineErrorMessage(err), true);
    }
  });
  onAuthChange(() => render());
  render();
}
