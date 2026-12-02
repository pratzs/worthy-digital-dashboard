import { legalStyles as s } from "../legalPage";

export const metadata = { title: "Terms of Service | Worthy Reports" };

export default function Terms() {
  return (
    <main style={s.page}>
      <article style={s.card}>
        <h1 style={s.h1}>Terms of Service</h1>
        <p style={s.meta}>Worthy Reports, Worthy&apos;s management dashboard · Last updated 2 December 2026</p>
        <h2 style={s.h2}>Who can use it</h2>
        <p>Worthy Reports is Worthy&apos;s internal dashboard. It is for Worthy staff who have been given access, and is not offered to the public.</p>
        <h2 style={s.h2}>Connecting social media accounts</h2>
        <p>An owner or admin of a Worthy social media account (TikTok, LinkedIn) may connect it so the dashboard can read the account&apos;s own statistics. The connection is read only: Worthy Reports never posts, comments, messages or changes anything. It can be disconnected at any time, on the dashboard or in the account&apos;s own settings.</p>
        <h2 style={s.h2}>Use of the information</h2>
        <p>Figures read from connected accounts are used only for Worthy&apos;s internal reporting, as described in the <a href="/privacy">Privacy Policy</a>, and follow TikTok&apos;s and LinkedIn&apos;s own terms for developers.</p>
        <h2 style={s.h2}>No warranty</h2>
        <p>Figures are shown as the platforms provide them and may be delayed or change. They are for internal reporting only.</p>
        <h2 style={s.h2}>Law</h2>
        <p>These terms are governed by the laws of New Zealand.</p>
        <h2 style={s.h2}>Contact</h2>
        <p>Worthy, Auckland, New Zealand · <a href="mailto:info@worthy.nz">info@worthy.nz</a></p>
      </article>
    </main>
  );
}
