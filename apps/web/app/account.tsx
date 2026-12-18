import { useState, useEffect, useEffectEvent } from "react";
import { WorkspaceSettings } from "./operations";

type Space = { id: string; name: string; personal: boolean; role: string };
type Member = { id: string; email: string; role: string };
type Session = { token: string; createdAt: string };
type Detail = { members: Member[]; invitations: Member[]; role: string };

async function api(path: string, body?: object) {
  const response = await fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "X-Stratovex": "1" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const result = await response.json().catch(() => null);
  if (!response.ok)
    throw Error(
      result?.message ??
        "Account service unavailable. Check API configuration.",
    );
  return result;
}

export function Account({ settings }: { settings: boolean }) {
  const [email, setEmail] = useState("");
  const [mode, setMode] = useState(() =>
    new URL(location.href).searchParams.has("token") ? "Reset password" : "Sign in"
  );
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(true);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [selected, setSelected] = useState<Space>();
  const [detail, setDetail] = useState<Detail>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [current, setCurrent] = useState("");
  const [invite, setInvite] = useState(() =>
    new URLSearchParams(location.hash.split("?")[1]).get("invite") ?? ""
  );
  const [setup, setSetup] = useState<{
    totpURI: string;
    backupCodes: string[];
  }>();
  const [enabled, setEnabled] = useState(false);
  const manager = detail?.role === "owner" || detail?.role === "admin";
  async function refresh(id?: string, request = api("auth/get-session")) {
    const session = await request;
    if (!session) {
      setEmail("");
      setDetail(undefined);
      return;
    }
    setEmail(session.user.email);
    setEnabled(session.user.twoFactorEnabled);
    setCurrent(session.session.token);
    if (settings) {
      setSessions(await api("auth/list-sessions"));
      return;
    }
    const list: Space[] = await api("workspaces", { action: "list" });
    setSpaces(list);
    const active =
      list.find(
        (item) => item.id === (id ?? localStorage.getItem("workspace")),
      ) ?? list[0];
    setSelected(active);
    setDetail(undefined);
    if (active) {
      const data = await api("workspaces", { action: "read", id: active.id });
      localStorage.setItem("workspace", active.id);
      setDetail(data);
    }
  }
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setStatus("");
    try {
      await task();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  const initialize = useEffectEvent((request: ReturnType<typeof api>) =>
    refresh(undefined, request)
  );
  useEffect(() => {
    const request = api("auth/get-session");
    let active = true;
    request.then(
      () => { if (active) void runInitial(); },
      error => { if (active) { setStatus(error.message); setBusy(false); } }
    );
    async function runInitial() {
      try {
        await initialize(request);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Request failed");
      } finally {
        setBusy(false);
      }
    }
    return () => { active = false; };
  }, []);
  const command = (action: string, args: object = {}) =>
    run(async () => {
      const result = await api("workspaces", {
        action,
        id: selected?.id,
        ...args,
      });
      if (action === "accept") {
        setInvite("");
        history.replaceState(null, "", "#Workspace");
      }
      await refresh(result.id);
    });
  const roles = [
    "viewer",
    "researcher",
    ...(detail?.role === "owner" ? ["admin"] : []),
  ];
  const password = (
    <input
      required
      type="password"
      name="password"
      minLength={12}
      placeholder="Password · 12+ characters"
      aria-label="Password"
    />
  );
  const code = (
    <input
      name="code"
      required
      placeholder="Authenticator code"
      aria-label="Authenticator code"
    />
  );
  return (
    <article className="account">
      {status && <p role="alert">{status}</p>}
      {busy && <p role="status">Loading…</p>}
      <fieldset disabled={busy}>
        {!email ? (
          <>
            <h2>{mode}</h2>
            <form
              key={mode}
              onSubmit={(event) => {
                event.preventDefault();
                const fields = Object.fromEntries(
                  new FormData(event.currentTarget),
                );
                void run(async () => {
                  const callbackURL = location.origin + "/#Workspace";
                  if (mode === "Forgot password") {
                    await api("auth/request-password-reset", {
                      ...fields,
                      redirectTo: callbackURL,
                    });
                    setStatus("Check your local mailbox for a reset link.");
                    return;
                  }
                  if (mode === "Reset password") {
                    await api("auth/reset-password", {
                      newPassword: fields.password,
                      token: new URL(location.href).searchParams.get("token"),
                    });
                    history.replaceState(null, "", "/#Workspace");
                    setMode("Sign in");
                    return;
                  }
                  if (mode === "Create account") {
                    await api("auth/sign-up/email", {
                      ...fields,
                      name: String(fields.email).split("@")[0],
                      callbackURL,
                    });
                    setStatus(
                      "Open the verification link in the local mailbox, then sign in.",
                    );
                    setMode("Sign in");
                    return;
                  }
                  const result =
                    mode === "Verify code"
                      ? await api("auth/two-factor/verify-totp", fields)
                      : await api("auth/sign-in/email", fields);
                  if (result.twoFactorRedirect) {
                    setMode("Verify code");
                    return;
                  }
                  await refresh();
                });
              }}
            >
              {mode !== "Reset password" && mode !== "Verify code" && (
                <input
                  name="email"
                  type="email"
                  required
                  placeholder="Email"
                  aria-label="Email"
                />
              )}
              {mode === "Verify code"
                ? code
                : mode !== "Forgot password" && password}
              <button className="primary">{mode}</button>
            </form>
            {["Sign in", "Create account", "Forgot password"]
              .filter((item) => item !== mode)
              .map((item) => (
                <button key={item} onClick={() => setMode(item)}>
                  {item}
                </button>
              ))}
            {process.env.NEXT_PUBLIC_GOOGLE_LOGIN === "true" && (
              <button
                onClick={() =>
                  run(async () => {
                    const result = await api("auth/sign-in/social", {
                      provider: "google",
                      callbackURL: location.href,
                    });
                    location.assign(result.url);
                  })
                }
              >
                Continue with Google
              </button>
            )}
          </>
        ) : (
          <>
            <div className="line">
              <strong>{email}</strong>
              <button
                onClick={() =>
                  run(async () => {
                    await api("auth/sign-out", {});
                    location.reload();
                  })
                }
              >
                Sign out
              </button>
            </div>
            {settings ? (
              <>
                <WorkspaceSettings />
                <h2>Sessions</h2>
                {sessions.map((s) => (
                  <div className="line" key={s.createdAt}>
                    {new Date(s.createdAt).toLocaleString()}{" "}
                    {s.token === current ? (
                      "Current session"
                    ) : (
                      <button
                        onClick={() =>
                          run(async () => {
                            await api("auth/revoke-session", {
                              token: s.token,
                            });
                            await refresh();
                          })
                        }
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
                <h2>Authenticator app</h2>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    const data = Object.fromEntries(
                      new FormData(event.currentTarget),
                    );
                    event.currentTarget.reset();
                    void run(async () => {
                      if (setup) {
                        await api("auth/two-factor/verify-totp", data);
                        setSetup(undefined);
                      } else if (enabled)
                        await api("auth/two-factor/disable", data);
                      else {
                        setSetup(await api("auth/two-factor/enable", data));
                        return;
                      }
                      await refresh();
                    });
                  }}
                >
                  {setup ? (
                    <>
                      <p>
                        Enter this setup key in your authenticator and save your
                        recovery codes.
                      </p>
                      <code>
                        {new URL(setup.totpURI).searchParams.get("secret")}
                      </code>
                      <p>{setup.backupCodes.join(" ")}</p>
                      {code}
                    </>
                  ) : (
                    password
                  )}
                  <button>
                    {setup
                      ? "Verify code"
                      : enabled
                        ? "Disable MFA"
                        : "Enable MFA"}
                  </button>
                </form>
              </>
            ) : (
              <>
                {invite && (
                  <button
                    className="primary"
                    onClick={() => command("accept", { token: invite })}
                  >
                    Accept invitation
                  </button>
                )}
                <select
                  aria-label="Workspace"
                  value={selected?.id ?? ""}
                  onChange={(e) => {
                    const id = e.target.value;
                    void run(() => refresh(id));
                  }}
                >
                  {spaces.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {s.role}
                    </option>
                  ))}
                </select>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    command("create", {
                      name: new FormData(e.currentTarget).get("name"),
                    });
                    e.currentTarget.reset();
                  }}
                >
                  <input
                    name="name"
                    required
                    maxLength={80}
                    placeholder="Team name"
                    aria-label="Team name"
                  />
                  <button>Create workspace</button>
                </form>
                {detail && (
                  <>
                    <a href="#Team%20Research">Open Team Research →</a>
                    <h2>Members</h2>
                    {detail.members.map((m) => (
                      <div className="line" key={m.id}>
                        {m.email}
                        {manager &&
                        m.role !== "owner" &&
                        (detail.role === "owner" || m.role !== "admin") ? (
                          <>
                            <select
                              aria-label={"Role for " + m.email}
                              value={m.role}
                              onChange={(e) =>
                                command("role", {
                                  target: m.id,
                                  role: e.target.value,
                                })
                              }
                            >
                              {roles.map((role) => (
                                <option key={role}>{role}</option>
                              ))}
                            </select>
                            <button
                              onClick={() =>
                                command("remove", { target: m.id })
                              }
                            >
                              Remove
                            </button>
                            {detail.role === "owner" && (
                              <button
                                onClick={() => {
                                  if (
                                    confirm(
                                      "Transfer ownership to " + m.email + "?",
                                    )
                                  )
                                    command("transfer", { target: m.id });
                                }}
                              >
                                Transfer ownership
                              </button>
                            )}
                          </>
                        ) : (
                          m.role
                        )}
                      </div>
                    ))}
                    {manager && !selected?.personal && (
                      <>
                        <h2>Invitations</h2>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            command(
                              "invite",
                              Object.fromEntries(new FormData(e.currentTarget)),
                            );
                            e.currentTarget.reset();
                          }}
                        >
                          <input
                            type="email"
                            required
                            name="target"
                            placeholder="Member email"
                            aria-label="Member email"
                          />
                          <select name="role" aria-label="Invitation role">
                            {roles.map((role) => (
                              <option key={role}>{role}</option>
                            ))}
                          </select>
                          <button className="primary">Invite</button>
                        </form>
                        {detail.invitations.map((i) => (
                          <div className="line" key={i.id}>
                            {i.email} · {i.role}
                            <button
                              onClick={() =>
                                command("cancel", { target: i.id })
                              }
                            >
                              Cancel invitation
                            </button>
                          </div>
                        ))}
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </fieldset>
    </article>
  );
}
