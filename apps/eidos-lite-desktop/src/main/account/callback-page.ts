import logo from "../../../assets/logo.svg?raw"

export function callbackPage(result: "received" | "failed"): string {
  const received = result === "received"
  const title = received ? "认证成功" : "认证失败"
  const instruction = received
    ? "可关闭此页，返回应用。"
    : "可关闭此页，返回应用重试。"
  const icon =
    "data:image/svg+xml;base64," + Buffer.from(logo).toString("base64")

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <link rel="icon" href="${icon}">
  <title>${title}</title>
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
    .logo svg { display: block; width: 72px; height: 72px; margin: auto; }
    .logo path { fill: var(--accent); }
    h1 {
      margin: 32px 0 10px;
      font-size: clamp(30px, 4vw, 42px); font-weight: 600; line-height: 1.25;
    }
    p { margin: 0; color: var(--muted); font-size: 16px; line-height: 1.5; text-wrap: balance; }
  </style>
</head>
<body>
  <main>
    <div class="logo" aria-hidden="true">${logo}</div>
    <h1>${title}</h1>
    <p>${instruction}</p>
  </main>
</body>
</html>`
}
