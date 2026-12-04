/**
 * The sign-in block (Milestone 10d/10e), shared by the editor's Publish dialog
 * and the level browser: an email link (with its code, for when the email is
 * opened on another device), Google (when enabled), and sign out.
 *
 *   html = accountHtml(user)                      markup with data-acct buttons
 *   await accountAction(act, root, {msg, rerender, beforeLeave})   on a data-acct click
 */
import { CONFIG as C } from '../config.js';
import { sendSignInLink, signInWithGoogle, signOut, verifySignInCode } from './supabase.js';
import { onlineErrorMessage } from './levels.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let sentTo = null; // the email a sign-in link/code was last sent to (kept while the page is open)

/** Signed in: who, and Sign out. Signed out: email + code, and Google. */
export function accountHtml(user, { intro = 'Playing levels needs no account; publishing, likes, reports and posting times do.' } = {}) {
  if (user) return `<p class="acct-who">Signed in as <b>${esc(user.email ?? 'you')}</b> <button type="button" data-acct="signout">Sign out</button></p>`;
  return `<p class="acct-dim">${intro} Signing in means you agree to the <a href="terms.html" target="_blank" rel="noopener">terms</a> and <a href="privacy.html" target="_blank" rel="noopener">privacy policy</a>.</p>
    ${C.online.ONLINE_GOOGLE_SIGN_IN ? '<div class="acct-row"><button type="button" data-acct="google">Sign in with Google</button></div>' : ''}
    <div class="acct-row"><input type="email" data-acct-input="email" placeholder="you@example.com" autocomplete="email" value="${esc(sentTo ?? '')}" /><button type="button" data-acct="link">${sentTo ? 'Send again' : 'Email me a sign-in link'}</button></div>
    ${
      sentTo
        ? `<p class="acct-dim">Opened the email on another device (like your phone)? Type the code from it here instead:</p>
    <div class="acct-row"><input type="text" data-acct-input="code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="code from the email" /><button type="button" data-acct="verify">Sign in with the code</button></div>`
        : ''
    }`;
}

/**
 * Handle a click on a data-acct button.
 * @param {string} act
 * @param {Element} root  where the inputs are
 * @param {{msg: (text: string, bad?: boolean) => void, rerender: () => void, beforeLeave?: () => void}} ui
 */
export async function accountAction(act, root, { msg, rerender, beforeLeave }) {
  try {
    if (act === 'link') {
      const email = root.querySelector('[data-acct-input=email]')?.value.trim() ?? '';
      if (!/^\S+@\S+\.\S+$/.test(email)) return msg('Type your email address first.', true);
      beforeLeave?.();
      msg('Sending…');
      await sendSignInLink(email);
      sentTo = email;
      rerender();
      msg(`Sign-in email sent to ${email}. Open its link in this browser, or type its code above.`);
    } else if (act === 'verify') {
      const code = (root.querySelector('[data-acct-input=code]')?.value ?? '').replace(/\s/g, '');
      if (!/^\d{6,10}$/.test(code)) return msg('Type the code from the email (just the digits).', true);
      msg('Checking the code…');
      await verifySignInCode(sentTo, code);
      msg('Signed in.');
      rerender();
    } else if (act === 'google') {
      beforeLeave?.();
      await signInWithGoogle();
    } else if (act === 'signout') {
      await signOut();
      msg('');
      rerender();
    }
  } catch (err) {
    msg(onlineErrorMessage(err), true);
  }
}
