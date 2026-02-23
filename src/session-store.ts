import type { Session } from "./types.js";
import { JsonStore } from "./json-store.js";

/**
 * Session store backed by JsonStore. Provides the same API as before
 * while gaining persistence and expiry from the generic store.
 */
export class SessionStore extends JsonStore<Session> {
  constructor(persistDir?: string | null) {
    super(persistDir);
  }
}
