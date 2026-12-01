/**
 * Party networking (client side): loads the Colyseus browser SDK on demand
 * (vendor/colyseus.js, a UMD bundle that defines globalThis.Colyseus), and
 * creates / joins / rejoins a party room.
 *
 * Rejoin: the room's reconnection token is kept in sessionStorage per party
 * code, so reloading the page (e.g. back to the lobby after a race) takes the
 * same seat again within PARTY_RECONNECT_GRACE seconds. Network blips are
 * handled by the SDK's own automatic reconnection.
 */
import { CONFIG as C } from '../config.js';

let sdkPromise = null;

/** The Colyseus SDK (loaded once). */
export function loadSdk() {
  if (globalThis.Colyseus) return Promise.resolve(globalThis.Colyseus);
  sdkPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('../../vendor/colyseus.js', import.meta.url).href;
    s.onload = () => (globalThis.Colyseus ? resolve(globalThis.Colyseus) : reject(new Error('Colyseus SDK did not load')));
    s.onerror = () => reject(new Error('could not load vendor/colyseus.js'));
    document.head.appendChild(s);
  });
  return sdkPromise;
}

/** The party server's address: PARTY_SERVER_URL, or this page's host on PARTY_SERVER_PORT. */
export function serverUrl() {
  if (C.party.PARTY_SERVER_URL) return C.party.PARTY_SERVER_URL;
  const secure = location.protocol === 'https:';
  return `${secure ? 'wss' : 'ws'}://${location.hostname || 'localhost'}:${C.party.PARTY_SERVER_PORT}`;
}

const tokenKey = (code) => `bonkers.party.${code}`;

function saveToken(room) {
  try {
    sessionStorage.setItem(tokenKey(room.roomId), room.reconnectionToken);
  } catch {
    // No storage: rejoining after a reload won't work, everything else does.
  }
}

/** Forget this party (left on purpose). */
export function forgetParty(code) {
  try {
    sessionStorage.removeItem(tokenKey(code));
  } catch {
    // ignore
  }
}

/**
 * Create a party ('new') or join one by code; rejoin our old seat if this tab
 * was in it. Resolves to the Colyseus room.
 * @param {string} code  party code, or 'new'
 * @param {{name:string, color:string}} profile
 */
export async function connectParty(code, profile) {
  const Colyseus = await loadSdk();
  const client = new Colyseus.Client(serverUrl());
  let room = null;
  if (code === 'new') {
    room = await client.create('party', profile);
  } else {
    const upper = code.toUpperCase();
    let token = null;
    try {
      token = sessionStorage.getItem(tokenKey(upper));
    } catch {
      token = null;
    }
    if (token) {
      try {
        room = await client.reconnect(token);
      } catch {
        room = null; // seat expired: join as new
      }
    }
    room ??= await client.joinById(upper, profile);
  }
  saveToken(room);
  room.onReconnect(() => saveToken(room));
  room.onMessage('*', () => {}); // types a screen doesn't listen for are fine
  return room;
}
