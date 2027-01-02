/// <reference lib="webworker" />
// The service worker (see vite.config.ts): caches the built game so it opens fast and can be installed. Not part of the tsc
// program (it needs the worker types, not the DOM ones); Vite builds it.
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<string | { url: string; revision: string | null }> };

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
// any page address opens the cached game, except the server's health check
registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html"), { denylist: [/^\/health/] }));
// a new version waits until the player taps Update in the menu (it never reloads the page mid-match)
self.addEventListener("message", (e) => { if ((e.data as { type?: string } | null)?.type === "SKIP_WAITING") void self.skipWaiting(); });
