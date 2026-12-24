import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

/**
 * No answer from the network and no saved copy: reply with something the app can
 * read instead of the service worker's "no-response" error. The app works out
 * whether that means no signal or an expired sign-in (checkSession in src/api.ts).
 * This function is copied into the service worker, so it can't use anything outside itself.
 */
const notSaved = {
  handlerDidError: async () =>
    new Response(JSON.stringify({ error: "This isn't saved on this device yet.", unreachable: true }), {
      status: 503,
      headers: { "Content-Type": "application/json" }
    })
};

/**
 * Marks an answer that came from the copy saved on this device rather than from
 * the server (no signal, a slow network, or an expired sign-in), so the app can
 * say so instead of showing an old recipe list as if it were current. The
 * response keeps the server's Date header, which says when the copy was saved.
 * Copied into the service worker like notSaved above.
 */
const markSaved = {
  cachedResponseWillBeUsed: async ({ cachedResponse }: { cachedResponse?: Response }) => {
    if (!cachedResponse) return cachedResponse;
    const headers = new Headers(cachedResponse.headers);
    headers.set("X-Saved-Copy", "1");
    return new Response(cachedResponse.body, { status: cachedResponse.status, statusText: cachedResponse.statusText, headers });
  }
};

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      // The app sits behind Cloudflare Access, so the manifest must be fetched
      // with the sign-in cookie; without it the browser can't install the app.
      useCredentials: true,
      includeAssets: ["icon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "Recipe Box",
        short_name: "Recipes",
        description: "Family recipes, pantry and costs",
        theme_color: "#2f6f4f",
        background_color: "#ffffff",
        display: "standalone",
        start_url: "/",
        scope: "/",
        id: "/",
        icons: [
          { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
        ],
        // Lets an installed app appear in Android's Share menu.
        share_target: {
          action: "/share",
          method: "GET",
          params: { title: "title", text: "text", url: "url" }
        }
      },
      workbox: {
        navigateFallback: "/index.html",
        // /cdn-cgi/ is Cloudflare's own: the Access sign-in hands its token back at
        // /cdn-cgi/access/authorized, and answering that from the saved app would
        // drop the sign-in and leave a used token in the address bar.
        navigateFallbackDenylist: [/^\/api\//, /^\/cdn-cgi\//],
        runtimeCaching: [
          {
            // Recipe data: always fresh when online, cached copy when offline.
            // "Save all for offline" in Settings fills this for every recipe.
            urlPattern: ({ url }) => url.pathname.startsWith("/api/recipes") || url.pathname === "/api/tags",
            handler: "NetworkFirst",
            options: {
              cacheName: "api-recipes",
              networkTimeoutSeconds: 5,
              cacheableResponse: { statuses: [200] },
              matchOptions: { ignoreVary: true },
              plugins: [markSaved, notSaved]
            }
          },
          {
            // The shopping list, pantry and meal plan, readable in the shop with no signal.
            urlPattern: ({ url, request }) =>
              request.method === "GET" && /^\/api\/(shopping|pantry|plan|settings)(\/|$)/.test(url.pathname),
            handler: "NetworkFirst",
            options: {
              cacheName: "api-kitchen",
              networkTimeoutSeconds: 5,
              cacheableResponse: { statuses: [200] },
              matchOptions: { ignoreVary: true },
              plugins: [markSaved, notSaved]
            }
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith("/api/photos/"),
            handler: "CacheFirst",
            options: { cacheName: "photos", expiration: { maxEntries: 3000 }, cacheableResponse: { statuses: [200] } }
          }
        ]
      }
    })
  ],
  server: {
    // `npm run dev` serves the UI; API calls go to `wrangler dev` on 8787.
    proxy: { "/api": "http://localhost:8787" }
  },
  build: { outDir: "dist" }
});
