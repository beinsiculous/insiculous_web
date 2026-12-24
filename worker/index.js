// Cloudflare Workers entrypoint for beinsiculous.com static assets and ephemeral party rooms.
//
// Only /api/room/* hits this Worker first (via wrangler.toml `run_worker_first`);
// every other route is served directly from Cloudflare's static asset layer.
// PartyRoom keeps all state in RAM via WebSocket attachments and never touches ctx.storage.

import { DurableObject } from 'cloudflare:workers';
import { PartyRoomCore, handleWorkerFetch } from './party-room-core.js';
import { createTurnPasses } from './turn-passes.js';

export class PartyRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = new PartyRoomCore(ctx, { turnPasses: createTurnPasses(env) });
  }

  fetch(request) {
    return this.core.handleFetch(request);
  }

  webSocketMessage(socket, message) {
    this.core.handleMessage(socket, message);
  }

  webSocketClose(socket) {
    this.core.handleClose(socket);
  }

  webSocketError(socket) {
    this.core.handleError(socket);
  }
}

export default {
  fetch(request, env) {
    return handleWorkerFetch(request, env);
  },
};
