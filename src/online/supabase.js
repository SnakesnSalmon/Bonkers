/**
 * The Supabase connection (Milestone 10d): online levels and accounts.
 *
 * The Supabase browser SDK (vendor/supabase.js, a UMD bundle that defines
 * globalThis.supabase) loads only when an online feature is used, so the game
 * runs the same without it. Only the project URL and its public
 * (publishable / anon) key are in the game (config.js online); everything is
 * protected by the database's row level security (supabase/schema.sql).
 *
 * Accounts: an email sign-in link (magic link), and optionally Google. After
 * the link is clicked, the game opens again on the same page with the session
 * in the address (#access_token=...), which the SDK reads and stores under
 * localStorage "bonkers.auth".
 */
import { CONFIG as C } from '../config.js';

/** Are online levels set up in config.js? */
export function onlineConfigured() {
  return !!(C.online.SUPABASE_URL && C.online.SUPABASE_ANON_KEY);
}

let sdkPromise = null;
let clientPromise = null;

function loadSdk() {
  if (globalThis.supabase?.createClient) return Promise.resolve(globalThis.supabase);
  sdkPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('../../vendor/supabase.js', import.meta.url).href;
    s.onload = () => (globalThis.supabase?.createClient ? resolve(globalThis.supabase) : reject(new Error('Supabase SDK did not load')));
    s.onerror = () => {
      sdkPromise = null;
      reject(new Error("Couldn't load the online features (vendor/supabase.js)"));
    };
    document.head.appendChild(s);
  });
  return sdkPromise;
}

/** The Supabase client (created once), or null when online levels aren't set up. */
export function getClient() {
  if (!onlineConfigured()) return Promise.resolve(null);
  clientPromise ??= loadSdk()
    .then((sdk) =>
      sdk.createClient(C.online.SUPABASE_URL, C.online.SUPABASE_ANON_KEY, {
        auth: { storageKey: 'bonkers.auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
      }),
    )
    .catch((err) => {
      clientPromise = null;
      throw err;
    });
  return clientPromise;
}

/** Coming back from a sign-in link (the session, or its error, is in the address). */
export function returningFromSignIn() {
  return /[#&](access_token|error_description)=/.test(location.hash);
}

/** A sign-in link that failed (expired, already used): its message, once. */
export function signInError() {
  const m = /error_description=([^&]+)/.exec(location.hash);
  if (!m) return null;
  history.replaceState(null, '', location.pathname + location.search);
  return decodeURIComponent(m[1].replace(/\+/g, ' '));
}

/** The signed-in user ({id, email}), or null. */
export async function currentUser() {
  const client = await getClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session?.user ?? null;
}

/** Call fn(user|null) whenever someone signs in or out. */
export async function onAuthChange(fn) {
  const client = await getClient();
  client?.auth.onAuthStateChange((_event, session) => fn(session?.user ?? null));
}

/** Where a sign-in link returns to: this same page (e.g. the editor). */
const returnUrl = () => `${location.origin}${location.pathname}${location.search}`;

/** Email a sign-in link (makes the account on first use). */
export async function sendSignInLink(email) {
  const client = await getClient();
  const { error } = await client.auth.signInWithOtp({ email, options: { emailRedirectTo: returnUrl(), shouldCreateUser: true } });
  if (error) throw error;
}

/**
 * Sign in with the code from the same email (for when the link opens on
 * another device, e.g. a phone). The email shows the code only if its
 * template has {{ .Token }} (README, Online levels).
 */
export async function verifySignInCode(email, code) {
  const client = await getClient();
  const { error } = await client.auth.verifyOtp({ email, token: code, type: 'email' });
  if (error) throw error;
}

/** Sign in with Google (leaves the page and comes back signed in). */
export async function signInWithGoogle() {
  const client = await getClient();
  const { error } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: returnUrl() } });
  if (error) throw error;
}

export async function signOut() {
  const client = await getClient();
  await client?.auth.signOut();
}
