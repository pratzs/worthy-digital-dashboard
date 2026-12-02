import { legalStyles as s } from "../legalPage";

export const metadata = { title: "Privacy Policy | Worthy Reports" };

export default function Privacy() {
  return (
    <main style={s.page}>
      <article style={s.card}>
        <h1 style={s.h1}>Privacy Policy</h1>
        <p style={s.meta}>Worthy Reports, Worthy&apos;s management dashboard · Last updated 2 December 2026</p>
        <p>Worthy Reports is Worthy&apos;s own internal dashboard (worthy.nz). It is used only by Worthy staff to see how the business is doing. This policy explains what it reads from Worthy&apos;s own social media accounts when they are connected, and how that information is handled. For Worthy&apos;s general privacy policy see <a href="https://worthy.nz/privacy">worthy.nz/privacy</a>.</p>
        <h2 style={s.h2}>What we read</h2>
        <p>Only from accounts Worthy owns, and only after an account owner or page admin signs in and agrees:</p>
        <ul>
          <li><b>TikTok:</b> the account&apos;s name and username, its follower, like and video counts, and for each of its videos the date posted and the counts of views, likes, comments and shares.</li>
          <li><b>LinkedIn:</b> for Worthy&apos;s company pages, the page name, follower count, and the number of posts, impressions, clicks, reactions, comments and reposts.</li>
        </ul>
        <p>We do not read private messages, other people&apos;s accounts, or anything about the people who follow or interact with our accounts. We never post, comment or change anything.</p>
        <h2 style={s.h2}>How we use it</h2>
        <p>Only to show monthly totals (followers, views, engagements and posts) to Worthy management on the dashboard, next to our website and other social figures.</p>
        <h2 style={s.h2}>Where it is kept and for how long</h2>
        <p>The monthly totals and the sign-in that lets the dashboard read them are kept in the dashboard&apos;s private, access-controlled storage. The totals are kept for as long as they are useful for reporting. The sign-in is removed when the account is disconnected on the dashboard, or when it is revoked in TikTok or LinkedIn.</p>
        <h2 style={s.h2}>Sharing</h2>
        <p>We do not sell or share this information with anyone outside Worthy.</p>
        <h2 style={s.h2}>Removing it</h2>
        <p>The account owner can disconnect at any time in their TikTok or LinkedIn settings, or ask us to remove the stored figures by emailing <a href="mailto:info@worthy.nz">info@worthy.nz</a>.</p>
        <h2 style={s.h2}>Contact</h2>
        <p>Worthy, Auckland, New Zealand · <a href="mailto:info@worthy.nz">info@worthy.nz</a></p>
      </article>
    </main>
  );
}
