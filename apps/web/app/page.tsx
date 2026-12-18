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
import { PaperView } from "./paper";
import { StrategyLab } from "./strategy-lab";
import { Backtests } from "./backtests";
import { Solana } from "./solana";
import { Research } from "./research";
import { Exchange } from "./exchange";
import { OperatorPanel } from "./operations";
import { Automations, useInbox } from "./automations";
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
      ["Team Research", BookOpen],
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
import { MarketPage, Watchlist, useMarkets } from "./markets";
export default function Home() {
  const [page, setPage] = useState("Overview");
  const feed = useMarkets();
  const unread = useInbox(page);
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
            {unread > 0 && <span className="up">{unread}</span>}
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
          <p>
            {feed.alerts
              .filter((a) => a.hit)
              .map((a) => a.symbol + " crossed " + a.price + " USD")
              .join(" · ") || "No market alerts yet."}
          </p>
          <a href="#Automations" onClick={() => alerts.current?.close()}>
            Workflow inbox · {unread} unread
          </a>
        </dialog>
        <main id="content" tabIndex={-1}>
          <div className="line heading">
            <h1>{page}</h1>
            <span className="badge">
              <FlaskConical />{" "}
              {page === "Exchange Lab"
                ? "Synthetic SOL/USD"
                : [
                      "Team Research",
                      "Automations",
                      "Settings",
                      "Workspace",
                    ].includes(page)
                  ? "Workspace"
                  : page === "Operations"
                    ? "System health"
                    : page === "Solana Intelligence"
                      ? "Read only"
                      : page === "Trade" || page === "Portfolio"
                        ? "Paper trading"
                        : page === "Markets"
                          ? (feed.frame?.source ?? "Markets")
                          : "Synthetic demo"}
            </span>
          </div>
          {page === "Workspace" || page === "Settings" ? (
            <Account key={page} settings={page === "Settings"} />
          ) : page === "Automations" ? (
            <Automations unread={unread} />
          ) : page === "Exchange Lab" ? (
            <Exchange />
          ) : page === "Team Research" ? (
            <Research />
          ) : page === "Solana Intelligence" ? (
            <Solana />
          ) : page === "Backtests" ? (
            <Backtests />
          ) : page === "Strategy Lab" ? (
            <StrategyLab />
          ) : page === "Trade" || page === "Portfolio" ? (
            <PaperView feed={feed} trade={page === "Trade"} />
          ) : page === "Markets" ? (
            <MarketPage feed={feed} />
          ) : page === "Operations" ? (
            <Operations />
          ) : page === "Overview" ? (
            <>
              <div className="grid">
                <Portfolio />
                <Watchlist feed={feed} compact />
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
                Synthetic portfolio and activity · 17 Dec 2026 UTC · Virtual USD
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
      <OperatorPanel />
    </article>
  );
}
