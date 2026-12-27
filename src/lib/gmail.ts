/** A new Gmail message in the browser. */
export const gmailCompose = (to: string) => `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}`;

/** The same message in the Gmail app, or null on a computer. */
export function gmailApp(to: string, agent: string, touchPoints: number): string | null {
  // iPads identify themselves as Macs, but only iPads have a touch screen.
  if (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touchPoints > 1)) {
    return `googlegmail:///co?to=${encodeURIComponent(to)}`;
  }
  if (/Android/.test(agent)) {
    return `intent:${to}#Intent;scheme=mailto;action=android.intent.action.SENDTO;package=com.google.android.gm;S.browser_fallback_url=${encodeURIComponent(gmailCompose(to))};end`;
  }
  return null;
}
