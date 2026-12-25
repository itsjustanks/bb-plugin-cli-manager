/** The page a sign-in ends on. BB serves it outside its own screens, so it brings its own look. */
export function signInPage(content: {
  tone: "good" | "bad";
  title: string;
  text: string;
  /** A first request to try. */
  example?: string;
  /** Where the button goes. */
  link?: { label: string; href: string };
}): string {
  const { tone, title, text, example, link } = content;
  const success = tone === "good";
  const destination = link && /^(?:\/(?![\/\\])|https:\/\/)/i.test(link.href) ? link : undefined;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)} · CLI Manager</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #fff; --ink: #262626; --secondary: #565656; --line: #dedede; --soft: #f6f6f6;
    --good: #18754e; --bad: #b33e2b;
    font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    color: var(--ink); background: var(--bg);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #191919; --ink: #f1f1f1; --secondary: #b5b5b5; --line: #393939; --soft: #242424;
      --good: #6dd8a4; --bad: #ff9985;
    }
  }
  * { box-sizing: border-box }
  body { margin: 0; min-height: 100vh; min-height: 100svh; display: grid; place-items: center; padding: 20px }
  main { width: min(100%, 460px); min-width: 0; overflow-wrap: anywhere; --state: var(--good) }
  main[data-tone="bad"] { --state: var(--bad) }
  header { display: flex; align-items: center; gap: 9px; font-size: 14px; font-weight: 600; margin-bottom: 16px }
  section { padding: clamp(22px, 5vw, 32px); border-radius: 14px; border: 1px solid var(--line) }
  .mark { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%;
    color: var(--state); background: color-mix(in srgb, currentColor 10%, transparent) }
  svg { fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round }
  h1 { font-size: 24px; font-weight: 600; line-height: 1.25; letter-spacing: -.025em; margin: 18px 0 8px }
  p { margin: 0; color: var(--secondary) }
  blockquote { margin: 20px 0 0; padding: 14px 16px; border-radius: 8px; font-size: 14px; background: var(--soft) }
  small { display: block; color: var(--secondary); font-size: 13px; margin-bottom: 4px }
  a { display: inline-flex; align-items: center; justify-content: center; gap: 10px; margin-top: 24px;
    text-decoration: none; color: var(--bg); background: var(--ink); min-height: 42px; padding: 10px 16px;
    border-radius: 7px; font-size: 14px; font-weight: 500 }
  a:hover { opacity: .88 }
  a:focus-visible { outline: 2px solid currentColor; outline-offset: -5px }
</style>
</head>
<body>
<main data-tone="${success ? "good" : "bad"}">
  <header>
    <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24"><path d="m4 5 7 7-7 7m9 0h7"/></svg>
    CLI Manager
  </header>
  <section>
    <div class="mark">
      <svg aria-hidden="true" width="25" height="25" viewBox="0 0 24 24">
        ${success ? '<path d="m5 12 4.5 4.5L19 7"/>' : '<path d="M12 5v9m0 4v.5"/>'}
      </svg>
    </div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(text)}</p>
    ${example ? `<blockquote><small>Try asking your agent</small>“${escapeHtml(example)}”</blockquote>` : ""}
    ${
      destination
        ? `<a href="${escapeHtml(destination.href)}">${escapeHtml(destination.label)}
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
    </a>`
        : ""
    }
  </section>
</main>
</body>
</html>`;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
