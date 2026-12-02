// How the pages choose their data (CR-022). apiBase "mock" reads dashboard/mock/*.json, "" is the same address as the
// page (the API serves the pages), a full address such as "https://example.ngrok.app" is another server.
// A page opened from http(s) (scripts\start_server.bat, then http://127.0.0.1:8000/, or the ngrok address) is live.
// Anything else (a file opened by double-click, the smoke pages' frames) is mock. ?api=mock or ?api=live forces a mode
// for this tab (kept in sessionStorage); ?api=auto forgets it. Live from file:// is not offered: there is no server there.
(function () {
  var STORE = "shelfwatch.api";

  // keep: "mock" or "live" to remember, "" to forget, null to leave what is stored alone.
  function pick(protocol, search, stored) {
    var m = /[?&]api=([^&#]*)/.exec(search || ""), asked = m ? m[1] : "", keep = null, mode = stored;
    if (asked === "mock" || asked === "live") { mode = asked; keep = asked; }
    else if (asked === "auto") { mode = ""; keep = ""; }
    var web = protocol === "http:" || protocol === "https:";
    return { apiBase: web && mode !== "mock" ? "" : "mock", keep: keep };
  }
  window.SHELFWATCH_PICK = pick;

  var stored = null;
  try { stored = window.sessionStorage.getItem(STORE); } catch (e) { /* storage blocked */ }
  var chosen = pick(window.location.protocol, window.location.search, stored);
  try {
    if (chosen.keep) window.sessionStorage.setItem(STORE, chosen.keep);
    else if (chosen.keep === "") window.sessionStorage.removeItem(STORE);
  } catch (e) { /* storage blocked */ }

  window.SHELFWATCH = { apiBase: chosen.apiBase, apiKey: "YOUR_API_KEY" };
})();
