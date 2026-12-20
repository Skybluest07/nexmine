import React, { useState } from "react";
import { adminApi, setAdminToken } from "../lib/api.js";

const EMBLEM = `${import.meta.env.BASE_URL}images/nexmine-emblem.jpg`;

export default function AuthGate({ status, onAuthenticated }) {
  const [mode, setMode] = useState(status.initialized ? "login" : "setup");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [bootstrapSecret, setBootstrapSecret] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      let res;
      if (mode === "setup") {
        res = await adminApi.setupOwner({
          email,
          displayName,
          password,
          ...(bootstrapSecret.trim() ? { bootstrapSecret: bootstrapSecret.trim() } : {}),
        });
      } else if (mode === "secret") {
        res = await adminApi.login({ secret });
      } else {
        res = await adminApi.login({ email, password });
      }
      setAdminToken(res.token);
      onAuthenticated(res.admin);
    } catch (err) {
      setError(err.message || "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-auth-shell">
      <div className="adm-auth-card">
        <div className="adm-auth-brand">
          <img src={EMBLEM} alt="NEXMINE" referrerPolicy="no-referrer" />
          <div>
            <div className="adm-auth-title">NEXMINE Admin</div>
            <div className="adm-auth-sub">Private Owner Operations Console</div>
          </div>
        </div>

        {status.usingMockDb && (
          <div className="adm-notice warn" style={{ marginBottom: 16 }}>
            Running with in-memory database storage (Supabase credentials not configured). Changes reset when the server restarts.
          </div>
        )}

        {!status.initialized && mode === "setup" ? (
          status.bootstrapConfigured ? (
            <div className="adm-notice" style={{ marginBottom: 16 }}>
              No owner account exists yet. Enter the server <strong>ADMIN_BOOTSTRAP_SECRET</strong> (or <strong>ADMIN_SECRET</strong>) to create and lock the first owner account.
            </div>
          ) : (
            <div className="adm-notice warn" style={{ marginBottom: 16 }}>
              Bootstrap secret is not set on the API server. In production, owner setup is locked until <strong>ADMIN_BOOTSTRAP_SECRET</strong> (or <strong>ADMIN_SECRET</strong>) is configured on Render.
            </div>
          )
        ) : null}

        <form className="adm-form-stack" onSubmit={handleSubmit}>
          {mode === "setup" && (
            <>
              <div className="adm-field">
                <label className="adm-label" htmlFor="adm-bootstrap">Bootstrap secret</label>
                <input
                  id="adm-bootstrap"
                  type="password"
                  className="adm-input mono"
                  value={bootstrapSecret}
                  onChange={(e) => setBootstrapSecret(e.target.value)}
                  placeholder="Required when ADMIN_BOOTSTRAP_SECRET is set"
                  required={Boolean(status.bootstrapConfigured)}
                />
              </div>
              <div className="adm-field">
                <label className="adm-label" htmlFor="adm-name">Display name</label>
                <input
                  id="adm-name"
                  className="adm-input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Platform Owner"
                  required
                  minLength={2}
                />
              </div>
            </>
          )}

          {mode !== "secret" && (
            <div className="adm-field">
              <label className="adm-label" htmlFor="adm-email">Administrator email</label>
              <input
                id="adm-email"
                type="email"
                className="adm-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@nexmine.com"
                autoComplete="username"
                required
              />
            </div>
          )}

          {mode !== "secret" ? (
            <div className="adm-field">
              <label className="adm-label" htmlFor="adm-pass">Password</label>
              <input
                id="adm-pass"
                type="password"
                className="adm-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "setup" ? "Minimum 8 characters" : "Enter password"}
                autoComplete={mode === "setup" ? "new-password" : "current-password"}
                required
                minLength={mode === "setup" ? 8 : 1}
              />
            </div>
          ) : (
            <div className="adm-field">
              <label className="adm-label" htmlFor="adm-secret">Server ADMIN_SECRET</label>
              <input
                id="adm-secret"
                type="password"
                className="adm-input mono"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder="Paste configured ADMIN_SECRET"
                required
              />
            </div>
          )}

          {error && <div className="adm-notice err">{error}</div>}

          <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>
            {busy
              ? "Authenticating..."
              : mode === "setup"
              ? "Create Owner Account"
              : "Sign In to Console"}
          </button>
        </form>

        {status.initialized && status.envSecretConfigured && (
          <div style={{ marginTop: 14, textAlign: "center" }}>
            <button
              type="button"
              className="adm-btn adm-btn-sm"
              onClick={() => {
                setError("");
                setMode(mode === "secret" ? "login" : "secret");
              }}
            >
              {mode === "secret" ? "Use email and password" : "Sign in with ADMIN_SECRET"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
