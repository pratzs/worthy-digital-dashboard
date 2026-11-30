"use client";
/* Connect Worthy Reports to your own Claude or ChatGPT (rebuilt 30 Nov 2026 in the dashboard's own look: sidebar,
   cards, pills, company logos and colours). Sign-in is the person's work email and their own password. */
import SiteNav from "@/app/design/SiteNav";
import { useEffect, useState } from "react";
import { Card, CardHead, Icon, ui } from "@/app/design/ui";
import css from "../../rep-usage/rep-usage.module.css";
import st from "../../page.module.css";

const COMPANIES = [
  { id: "north", name: "Worthy Products North", logo: "/logos/worthy-products-mark.png", colour: "var(--co-north)",
    question: "Using Worthy Reports, give me Worthy Products North's trading summary for this financial year: sales, margin and the biggest movers." },
  { id: "south", name: "Worthy Products South (Dutch Rusk)", logo: "/logos/dutch-rusk.png", colour: "var(--co-south)",
    question: "Using Worthy Reports, give me Dutch Rusk's trading summary for this financial year: sales, margin and the best-selling products." },
  { id: "oceania", name: "Worthy Oceania", logo: "/logos/worthy-mark.png", colour: "var(--co-oceania)",
    question: "Using Worthy Reports, give me Worthy Oceania's trading summary for this financial year: sales and margin by month." },
];
const PLATFORM = {
  claude: { name: "Claude", url: "https://claude.ai/settings/connectors", where: "Settings, then Connectors, then Add custom connector",
    use: "In a new chat, press + then Connectors and turn on Worthy Reports" },
  // ChatGPT only uses a custom connector's tools in Developer mode (Plus, Pro, Business or Enterprise), switched on in each chat
  chatgpt: { name: "ChatGPT", url: "https://chatgpt.com/#settings/Connectors", where: "Settings, then Apps and Connectors, then Advanced settings: turn on Developer mode. Back in Apps and Connectors press Create, choose OAuth for authentication and tick I trust this application",
    use: "In a new chat, press + then Developer mode and turn on Worthy Reports (do this in every new chat)" },
};

function CopyButton({ text, label = "Copy" }) {
  const [state, setState] = useState("");
  return (
    <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={async () => {
      try { await navigator.clipboard.writeText(text); setState("Copied"); } catch { setState("Select and copy it instead"); }
      setTimeout(() => setState(""), 1800);
    }}><Icon n={state === "Copied" ? "check" : "link"} size={14} />{state || label}</button>
  );
}

export default function ConnectorPage() {
  const [me, setMe] = useState(null);
  const [platform, setPlatform] = useState("claude");
  const [origin, setOrigin] = useState("");
  useEffect(() => {
    setOrigin(window.location.origin);
    fetch("/api/auth/account", { cache: "no-store" }).then((r) => r.json()).then(setMe).catch(() => setMe({ ok: false }));
  }, []);
  const mcpUrl = `${origin || "https://worthy-digital-dashboard.vercel.app"}/api/mcp`;
  const P = PLATFORM[platform];
  const off = me?.ok && me.connector === false;
  const steps = [
    <>Copy the connector address <span className={ui.usCode}>{mcpUrl}</span> <CopyButton text={mcpUrl} label="Copy address" /></>,
    <>In {P.name} go to <b>{P.where}</b>, name it <b>Worthy Reports</b> and paste the address. <a className={`${ui.btn} ${ui.btnSmall}`} href={P.url} target="_blank" rel="noopener noreferrer"><Icon n="link" size={14} />Open {P.name}</a></>,
    <>Press <b>Connect</b>. A Worthy page opens: sign in with your work email{me?.email ? ` (${me.email})` : ""} and your own password.</>,
    <>{P.use.split("Worthy Reports")[0]}<b>Worthy Reports</b>{P.use.split("Worthy Reports")[1] || ""}, then ask. It only answers from what you are set up to see. After we add new kinds of figures, disconnect and connect it again so it sees them.</>,
  ];

  return (
    <div className={css.page}>
      <SiteNav current="chat" />
      <div className={css.wrap} style={{ marginTop: 14, maxWidth: "none" }}>
        <div id="main" tabIndex={-1}><h1 className={st.title}>Your own Claude or ChatGPT</h1></div>
        {off && <Card><div className={css.warn}><Icon n="alert" size={16} />The connector is not switched on for you. Ask management if you should have it.</div></Card>}
        <div className={ui.usTop2} style={{ gap: 14, marginBottom: 0 }}>
          <Card>
            <CardHead icon="link" title="Connect Worthy Reports">
              <div className={ui.seg} role="group" aria-label="Which app">
                {Object.entries(PLATFORM).map(([id, p]) => <button key={id} type="button" className={platform === id ? ui.segOn : ""} aria-pressed={platform === id} onClick={() => setPlatform(id)}>{p.name}</button>)}
              </div>
            </CardHead>
            <ol className={ui.usSteps}>
              {steps.map((s, i) => <li key={i}><span className={`${ui.usStepNo} ${i === 0 ? ui.usStepFirst : ""}`} aria-hidden="true">{i + 1}</span><div>{s}</div></li>)}
            </ol>
          </Card>
          <Card>
            <CardHead icon="sparkle" title="Questions to start with" />
            <div className={ui.usStack}>
              {COMPANIES.map((c) => (
                <div key={c.id} className={ui.usMenu} style={{ boxShadow: `inset 3px 0 0 ${c.colour}` }}>
                  <div className={ui.usLine}><span className={ui.usLabel}><img src={c.logo} alt="" width="20" height="20" style={{ borderRadius: 999, objectFit: "contain", background: "#fff" }} />{c.name}</span><CopyButton text={c.question} label="Copy" /></div>
                  <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.rowMeta}>{c.question}</span></div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
