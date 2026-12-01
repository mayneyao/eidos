import logo from "../../../assets/logo.svg?raw"

export function callbackPage(result: "received" | "failed"): string {
  const received = result === "received"
  const title = received ? "Authorization received" : "Sign-in incomplete"
  const instruction = received
    ? "Close this tab and return to Eidos Lite."
    : "Close this tab and try again in Eidos Lite."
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
      --accent: #007284;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --paper: #172321;
        --ink: #eff4f0;
        --muted: #b0c0b9;
        --accent: #7bcad1;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; background: var(--paper); color: var(--ink);
      font-family: system-ui, sans-serif;
      min-height: 100vh; min-height: 100svh;
      padding: clamp(24px, 6vw, 88px); display: grid; place-items: center;
    }
    main { max-width: 100%; text-align: center; }
    header {
      display: grid; justify-items: center; gap: 10px;
      font-size: 18px; font-weight: 650; letter-spacing: -.035em;
    }
    header svg { display: block; width: 72px; height: 72px; }
    header path { fill: var(--accent); }
    h1 {
      margin: 32px 0 10px;
      font: 400 clamp(30px, 4vw, 48px)/1.12 Georgia, serif;
      letter-spacing: -.045em; text-wrap: balance; overflow-wrap: anywhere;
    }
    p { margin: 0; color: var(--muted); font-size: 16px; line-height: 1.5; text-wrap: balance; }
  </style>
</head>
<body>
  <main>
    <header><span aria-hidden="true">${logo}</span>Eidos Lite</header>
    <h1>${title}</h1>
    <p>${instruction}</p>
  </main>
</body>
</html>`
}
