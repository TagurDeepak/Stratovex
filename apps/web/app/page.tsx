"use client";

import "@fontsource-variable/inter";
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  BookOpen,
  ChartCandlestick,
  ChevronRight,
  CircleHelp,
  FlaskConical,
  History,
  Layers,
  LayoutDashboard,
  Menu,
  Moon,
  Network,
  Search,
  Settings,
  Sun,
  Users,
  Wallet,
  Workflow,
  X,
} from "lucide-react";
import { Portfolio } from "./portfolio";
import { Account } from "./account";

const groups = [
  {
    title: "Trading",
    items: [
      ["Overview", LayoutDashboard],
      ["Markets", ChartCandlestick],
      ["Trade", ArrowUpRight],
      ["Portfolio", Wallet],
    ],
  },
  {
    title: "Research",
    items: [
      ["Strategy Lab", FlaskConical],
      ["Backtests", History],
      ["Exchange Lab", Activity],
      ["Solana Intelligence", Network],
    ],
  },
  {
    title: "Manage",
    items: [
      ["Workspace", Users],
      ["Automations", Workflow],
      ["Settings", Settings],
      ["Operations", Activity],
    ],
  },
] as const;
const pages = groups.flatMap((group) => [...group.items]);
const assets = [
  ["Solana", "SOL", "148.32", "+4.28", "≋", "#a882ff"],
  ["Bitcoin", "BTC", "67,842.50", "+2.14", "₿", "#ff982c"],
  ["Ethereum", "ETH", "3,526.18", "−1.36", "♦", "#758bff"],
  ["Jupiter", "JUP", "0.8421", "+5.62", "♃", "#55cbbb"],
  ["Raydium", "RAY", "1.924", "−2.08", "✳", "#407bdc"],
  ["Chainlink", "LINK", "14.62", "+1.85", "⬡", "#3568ef"],
];
function Spark({ index, down }: { index: number; down: boolean }) {
  const points = Array.from({ length: 32 }, (_, i) => {
    const noise =
      Math.sin(i * 1.7 + index) * 3 +
      Math.cos(i * 0.54 + index) * 4 +
      Math.sin(i * 8.2) * 2;
    return [i * 3, 16 + (down ? 1 : -1) * (i - 16) * 0.49 + noise].join(",");
  });
  return (
    <svg aria-hidden viewBox="0 0 94 34" className="spark">
      <polyline
        points={points.join(" ")}
        stroke="currentColor"
        strokeWidth="2"
        fill="none"
      />
    </svg>
  );
}

export default function Home() {
  const [page, setPage] = useState("Overview");
  const [light, setLight] = useState(false);
  const [query, setQuery] = useState("");
  const drawer = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLDialogElement>(null);
  const alerts = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    function navigate() {
      const slug = location.hash.slice(1).split("?")[0];
      setPage(
        pages.find(([name]) => encodeURIComponent(name) === slug)?.[0] ??
          "Overview",
      );
    }
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (!document.querySelector("dialog[open]"))
          search.current?.showModal();
      }
      if (event.key === "Escape")
        document.querySelector("details[open]")?.removeAttribute("open");
    }
    navigate();
    window.addEventListener("hashchange", navigate);
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("hashchange", navigate);
      window.removeEventListener("keydown", shortcut);
    };
  }, []);
  const nav = (
    <nav aria-label="Main">
      <strong className="brand">
        <Layers size={30} />
        Stratovex
      </strong>
      {groups.map((group) => (
        <section key={group.title}>
          <small>{group.title}</small>
          {group.items.map(([name, Icon]) => (
            <a
              key={name}
              aria-current={page === name ? "page" : undefined}
              href={"#" + encodeURIComponent(name)}
              onClick={() => drawer.current?.close()}
            >
              <Icon />
              {name}
            </a>
          ))}
        </section>
      ))}
      <a className="health" href="/api/health">
        <CircleHelp />
        Check API health
      </a>
    </nav>
  );
  const matches = pages.filter(([name]) =>
    name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className={light ? "shell light" : "shell"}>
      <a
        href="#content"
        className="skip"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("content")?.focus();
        }}
      >
        Skip to content
      </a>
      <aside>{nav}</aside>
      <dialog ref={drawer} aria-label="Navigation" className="drawer">
        <button aria-label="Close menu" onClick={() => drawer.current?.close()}>
          <X />
        </button>
        {nav}
      </dialog>
      <div className="workspace">
        <header>
          <button
            className="mobile"
            aria-label="Open menu"
            onClick={() => drawer.current?.showModal()}
          >
            <Menu />
          </button>
          <span className="crumb">
            Stratovex <ChevronRight />
            {page}
          </span>
          <button
            className="find"
            aria-label="Search pages"
            onClick={() => search.current?.showModal()}
          >
            <Search />
            <span>Search pages</span>
            <kbd>Ctrl K</kbd>
          </button>
          <button
            aria-label={light ? "Use dark theme" : "Use light theme"}
            onClick={() => setLight(!light)}
          >
            {light ? <Moon /> : <Sun />}
          </button>
          <button
            aria-label="Notifications"
            onClick={() => alerts.current?.showModal()}
          >
            <Bell />
          </button>
          <a href="#Workspace" aria-label="Account and workspaces">
            <Users />
          </a>
        </header>
        <dialog
          ref={search}
          aria-label="Search pages"
          onClose={() => setQuery("")}
        >
          <div className="line">
            <input
              aria-label="Page name"
              placeholder="Search pages…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              aria-label="Close search"
              onClick={() => search.current?.close()}
            >
              <X />
            </button>
          </div>
          {matches.map(([name, Icon]) => (
            <a
              key={name}
              href={"#" + encodeURIComponent(name)}
              onClick={() => search.current?.close()}
            >
              <Icon />
              {name}
            </a>
          ))}
          {!matches.length && <p role="status">No matching pages</p>}
        </dialog>
        <dialog ref={alerts} aria-label="Notifications">
          <div className="line">
            <h2>Notifications</h2>
            <button
              aria-label="Close notifications"
              onClick={() => alerts.current?.close()}
            >
              <X />
            </button>
          </div>
          <p>No notifications yet.</p>
        </dialog>
        <main id="content" tabIndex={-1}>
          <div className="line heading">
            <h1>{page}</h1>
            <span className="badge">
              <FlaskConical /> Synthetic demo
            </span>
          </div>
          {page === "Workspace" || page === "Settings" ? (
            <Account key={page} settings={page === "Settings"} />
          ) : page === "Operations" ? (
            <Operations />
          ) : page === "Overview" ? (
            <>
              <div className="grid">
                <Portfolio />
                <article>
                  <h2>Watchlist</h2>
                  <div className="labels">
                    <span>Asset</span>
                    <span>Price (USD)</span>
                    <span>24h</span>
                  </div>
                  {assets.map(
                    ([name, symbol, price, change, mark, color], i) => (
                      <div className="asset" key={symbol}>
                        <span className="coin" style={{ background: color }}>
                          {mark}
                        </span>
                        <div>
                          {symbol}
                          <sub>{name}</sub>
                        </div>
                        <div className={change.startsWith("+") ? "up" : "down"}>
                          <Spark index={i} down={!change.startsWith("+")} />
                        </div>
                        <div className="price">
                          ${price}
                          <sub
                            className={change.startsWith("+") ? "up" : "down"}
                          >
                            {change}%
                          </sub>
                        </div>
                      </div>
                    ),
                  )}
                </article>
              </div>
              <article className="recent">
                <h2>Recent activity</h2>
                {[
                  ["Buy SOL", "12.50 SOL", "$1,854.00", "14:32"],
                  ["Sell ETH", "0.40 ETH", "$1,410.47", "11:06"],
                  ["Buy BTC", "0.02 BTC", "$1,356.85", "09:18"],
                ].map(([action, amount, value, time], i) => (
                  <div className="event" key={action}>
                    <span className={i === 1 ? "down" : "up"}>
                      {i === 1 ? <ArrowUpRight /> : <ArrowDownLeft />}
                    </span>
                    {action}
                    <span>{amount}</span>
                    <span>{value}</span>
                    <sub>{time} UTC</sub>
                  </div>
                ))}
              </article>
              <footer>
                Synthetic demo data · 17 Dec 2026 UTC · Virtual USD
              </footer>
            </>
          ) : (
            <article className="empty">
              <BookOpen />
              <h2>{page} is planned</h2>
              <p>This section is unavailable in the shell preview.</p>
              <a href="#Overview">Return to Overview</a>
            </article>
          )}
        </main>
      </div>
    </div>
  );
}

function Operations() {
  const [status, setStatus] = useState("Checking API…");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      try {
        const response = await fetch("/api/health", {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(5000),
          ]),
        });
        if (response.status === 403 || response.status === 401) {
          setStatus("Access denied");
          return;
        }
        if (!response.ok || (await response.json()).status !== "ok") {
          throw new Error("Health check failed");
        }
        setStatus("API online");
      } catch {
        if (!controller.signal.aborted) setStatus("API unavailable");
      }
    }
    void check();
    return () => controller.abort();
  }, [attempt]);
  return (
    <article>
      <h2>Public API health</h2>
      <p role="status">{status}</p>
      <button
        disabled={status.endsWith("…")}
        onClick={() => {
          setStatus("Reconnecting…");
          setAttempt(attempt + 1);
        }}
      >
        Check again
      </button>
    </article>
  );
}
