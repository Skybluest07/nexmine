import React, { useState } from "react";
import { adminApi, setAdminToken } from "../lib/api.js";

const EMBLEM = `${import.meta.env.BASE_URL}images/nexmine-emblem.jpg`;
const DEFAULT_OWNER_NAME = "Platform Owner";
const DEFAULT_OWNER_EMAIL = "owner@nexmine.com";

function EyeIcon({ open }) {
  return open ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.77 21.77 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 8 11 8a21.78 21.78 0 0 1-2.16 3.19" />
      <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export default function AuthGate({ status, onAuthenticated }) {
  const [mode, setMode] = useState(status.initialized ? "login" : "setup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [bootstrapSecret, setBootstrapSecret] = useState("");
  const [secret, setSecret] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showBootstrap, setShowBootstrap] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");

    const trimmedBootstrap = bootstrapSecret.trim();
    if (mode === "setup") {
      if (status.bootstrapConfigured && !trimmedBootstrap) {
        setError("Enter your server bootstrap secret to continue.");
        return;
      }
      if (password.length < 8) {
        setError("Password must be at least 8 characters long.");
        return;
      }
    } else if (mode === "secret") {
      if (!secret.trim()) {
        setError("Enter your server ADMIN_SECRET to sign in.");
        return;
      }
    } else if (!email.trim() || !password) {
      setError("Enter both your email and password.");
      return;
    }

    setBusy(true);
    try {
      let res;
      if (mode === "setup") {
        res = await adminApi.setupOwner({
          email: DEFAULT_OWNER_EMAIL,
          displayName: DEFAULT_OWNER_NAME,
          password,
          ...(trimmedBootstrap ? { bootstrapSecret: trimmedBootstrap } : {}),
        });
      } else if (mode === "secret") {
        res = await adminApi.login({ secret: secret.trim() });
      } else {
        res = await adminApi.login({ email: email.trim(), password });
      }

      const token = typeof res?.token === "string" ? res.token.trim() : "";
      if (!token) {
        throw new Error("Authentication succeeded without a valid session token.");
      }
      setAdminToken(token);
      onAuthenticated(res.admin);
    } catch (err) {
      setError(err?.message || "Authentication failed. Please check your credentials and try again.");
    } finally {
      setBusy(false);
    }
  }

  const isSetup = mode === "setup";
  const isSecret = mode === "secret";

  return (
    <div className="adm-auth-shell">
      <div className="adm-auth-card">
        <div className="adm-auth-header">
          <div className="adm-auth-emblem">
            <img src={EMBLEM} alt="NEXMINE" referrerPolicy="no-referrer" />
          </div>
          <div className="adm-auth-eyebrow">NEXMINE · Mine. Earn. Grow.</div>
          <h1 className="adm-auth-title">
            {isSetup ? "Initialize Owner Account" : isSecret ? "Server Key Access" : "Owner Console"}
          </h1>
          <p className="adm-auth-sub">
            {isSetup
              ? "Set up your private admin console in seconds. Default login email will be saved automatically."
              : isSecret
              ? "Authenticate using the configured server key."
              : "Sign in to manage users, economy, payouts, and platform settings."}
          </p>
        </div>

        {status.usingMockDb && (
          <div className="adm-notice warn adm-auth-notice">
            Running with in-memory database storage (Supabase credentials not configured). Changes reset when the server restarts.
          </div>
        )}

        {!status.initialized && isSetup && !status.bootstrapConfigured && (
          <div className="adm-notice warn adm-auth-notice">
            Owner setup is locked in production until <strong>ADMIN_BOOTSTRAP_SECRET</strong> (or <strong>ADMIN_SECRET</strong>) is configured on the API server.
          </div>
        )}

        <form className="adm-form-stack" onSubmit={handleSubmit} noValidate>
          {isSetup && (
            <div className="adm-field">
              <label className="adm-label" htmlFor="adm-bootstrap">
                Bootstrap secret
              </label>
              <div className="adm-input-wrap">
                <input
                  id="adm-bootstrap"
                  type={showBootstrap ? "text" : "password"}
                  className="adm-input mono adm-input-with-btn"
                  value={bootstrapSecret}
                  onChange={(e) => setBootstrapSecret(e.target.value)}
                  placeholder="Enter your server bootstrap secret"
                  autoComplete="off"
                  autoFocus
                  required={Boolean(status.bootstrapConfigured)}
                  disabled={busy}
                />
                <button
                  type="button"
                  className="adm-input-toggle"
                  onClick={() => setShowBootstrap((v) => !v)}
                  aria-label={showBootstrap ? "Hide bootstrap secret" : "Show bootstrap secret"}
                >
                  <EyeIcon open={showBootstrap} />
                </button>
              </div>
            </div>
          )}

          {!isSetup && !isSecret && (
            <div className="adm-field">
              <label className="adm-label" htmlFor="adm-email">
                Email
              </label>
              <input
                id="adm-email"
                type="email"
                className="adm-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={DEFAULT_OWNER_EMAIL}
                autoComplete="username"
                autoFocus
                required
                disabled={busy}
              />
            </div>
          )}

          {!isSecret ? (
            <div className="adm-field">
              <label className="adm-label" htmlFor="adm-pass">
                {isSetup ? "Create password" : "Password"}
              </label>
              <div className="adm-input-wrap">
                <input
                  id="adm-pass"
                  type={showPassword ? "text" : "password"}
                  className="adm-input adm-input-with-btn"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isSetup ? "Minimum 8 characters" : "Enter your password"}
                  autoComplete={isSetup ? "new-password" : "current-password"}
                  required
                  minLength={isSetup ? 8 : 1}
                  disabled={busy}
                />
                <button
                  type="button"
                  className="adm-input-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  <EyeIcon open={showPassword} />
                </button>
              </div>
              {isSetup && (
                <div className="adm-field-hint">
                  At least 8 characters. Used with <span className="mono">{DEFAULT_OWNER_EMAIL}</span> on future sign-ins.
                </div>
              )}
            </div>
          ) : (
            <div className="adm-field">
              <label className="adm-label" htmlFor="adm-secret">
                Server key
              </label>
              <div className="adm-input-wrap">
                <input
                  id="adm-secret"
                  type={showPassword ? "text" : "password"}
                  className="adm-input mono adm-input-with-btn"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder="Enter configured ADMIN_SECRET"
                  autoComplete="off"
                  autoFocus
                  required
                  disabled={busy}
                />
                <button
                  type="button"
                  className="adm-input-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide server key" : "Show server key"}
                >
                  <EyeIcon open={showPassword} />
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="adm-notice err" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="adm-btn adm-btn-primary adm-auth-submit" disabled={busy}>
            {busy && <span className="adm-spinner" aria-hidden="true" />}
            {busy
              ? isSetup
                ? "Initializing Console..."
                : "Signing In..."
              : isSetup
              ? "Initialize & Enter Console"
              : "Sign In"}
          </button>
        </form>

        {isSetup && (
          <div className="adm-auth-meta">
            Owner profile defaults to <span>{DEFAULT_OWNER_NAME}</span> · <span className="mono">{DEFAULT_OWNER_EMAIL}</span>
          </div>
        )}

        {status.initialized && status.envSecretConfigured && (
          <div className="adm-auth-alt">
            <button
              type="button"
              className="adm-auth-link"
              onClick={() => {
                setError("");
                setShowPassword(false);
                setMode(isSecret ? "login" : "secret");
              }}
              disabled={busy}
            >
              {isSecret ? "Sign in with email & password" : "Use server ADMIN_SECRET instead"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
