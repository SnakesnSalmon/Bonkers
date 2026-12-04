/**
 * Bonkers party server (Colyseus). Serves only the "party" rooms; the game
 * itself is static files hosted anywhere (GitHub Pages, itch.io).
 *
 *   npm run server            (PORT env var, default CONFIG.party.PARTY_SERVER_PORT)
 *
 * See the README ("Party server") for free hosting on Render or Fly.io.
 */
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { CONFIG as C } from '../src/config.js';
import { PartyRoom } from './partyRoom.mjs';

/** Start a party server on `port`; returns the Colyseus Server (tests close it with gracefullyShutdown(false)). */
export async function startPartyServer(port = Number(process.env.PORT) || C.party.PARTY_SERVER_PORT) {
  // maxPayload: the largest message a player may send (a custom level, 10f); bigger ones close the connection.
  const maxPayload = C.party.PARTY_MAX_LEVEL_BYTES + C.party.PARTY_MESSAGE_OVERHEAD_BYTES;
  const server = new Server({ transport: new WebSocketTransport({ pingInterval: 5000, pingMaxRetries: 3, maxPayload }) });
  server.define('party', PartyRoom);
  await server.listen(port);
  return server;
}

// Run directly: start listening.
if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  const server = await startPartyServer();
  console.log(`[bonkers] party server listening on port ${server.transport.server?.address?.()?.port ?? process.env.PORT ?? C.party.PARTY_SERVER_PORT}`);
}
