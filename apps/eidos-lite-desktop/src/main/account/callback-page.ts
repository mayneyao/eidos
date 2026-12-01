import logo from "../../../assets/logo.svg?raw"

export function callbackPage(result: "received" | "failed"): string {
  const received = result === "received"
  const title = received ? "Authorization received" : "Sign-in incomplete"
  const instruction = received
    ? "Return to Eidos Lite to finish signing in."
    : "Return to Eidos Lite to try signing in again."
  const icon =
    "data:image/svg+xml;base64," + Buffer.from(logo).toString("base64")

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <link rel="icon" href="${icon}">
  <title>${title} · Eidos Lite</title>
  <style>
    :root {
      --paper: #f8f9f6;
      --ink: #192a29;
      --muted: #526360;
      --rule: #bdcbc6;
      --accent: #007284;
      --status: ${received ? "var(--accent)" : "#945227"};
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --paper: #172321;
        --ink: #eff4f0;
        --muted: #b0c0b9;
        --rule: #485b56;
        --accent: #7bcad1;
        --status: ${received ? "var(--accent)" : "#efb88a"};
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; background: var(--paper); color: var(--ink);
      font-family: system-ui, sans-serif;
      min-height: 100vh; min-height: 100svh;
      padding: clamp(24px, 6vw, 88px); display: grid; place-items: center;
    }
    main { width: min(100%, 760px); }
    header {
      display: flex; align-items: center; gap: 12px;
      border-bottom: 1px solid var(--rule); padding-bottom: 20px;
      font-size: 20px; font-weight: 650; letter-spacing: -.035em;
    }
    header svg { width: 34px; height: 34px; }
    header path { fill: var(--accent); }
    h1 {
      margin: clamp(36px, 6vw, 76px) 0 22px;
      font: 400 clamp(38px, 6.6vw, 78px)/1.04 Georgia, serif;
      letter-spacing: -.045em; text-wrap: balance; overflow-wrap: anywhere;
    }
    p { margin: 0; font-size: clamp(16px, 2vw, 20px); line-height: 1.5; }
    footer {
      display: flex; align-items: center; gap: 10px;
      margin-top: clamp(44px, 7vw, 84px); padding-top: 16px;
      border-top: 1px solid var(--rule); color: var(--muted); font-size: 14px;
    }
    footer svg { color: var(--status); flex: none; }
  </style>
</head>
<body>
  <main>
    <header><span aria-hidden="true">${logo}</span>Eidos Lite</header>
    <h1>${title}</h1>
    <p>${instruction}</p>
    <footer>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9"/><path d="${received ? "m8 12 3 3 5-6" : "M12 7v6m0 3h.01"}"/>
      </svg>
      You can close this tab.
    </footer>
  </main>
</body>
</html>`
}
