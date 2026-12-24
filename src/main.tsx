import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { TimersProvider } from "./timers";
import "./styles.css";

// The app only lives at "/" (plus #routes). If it ever opens at a Cloudflare
// sign-in address, such as /cdn-cgi/access/authorized?token=…, move off it, so
// a reload or reopen doesn't send that one-time token again ("token is expired").
if (location.pathname.startsWith("/cdn-cgi/")) history.replaceState(null, "", `/${location.hash}`);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TimersProvider>
      <App />
    </TimersProvider>
  </StrictMode>
);
