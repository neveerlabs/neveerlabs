import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { ShareDraft, ShareFile, ShareRow } from "../types/share";
import "./SharesPage.css";

interface PresignResult {
  uploadUrl: string;
  objectKey: string;
  headers: Record<string, string>;
}

interface VerifyResult {
  url: string;
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    credentials: "same-origin",
  });
  const text = await response.text();
  let body: ({ error?: string } & T) | null = null;
  try {
    body = text ? JSON.parse(text) as ({ error?: string } & T) : null;
  } catch {
    throw new Error(`Unexpected API response (${response.status}).`);
  }
  if (!response.ok) throw new Error(body?.error ?? `Request failed (${response.status}).`);
  if (!body) throw new Error("Empty API response.");
  return body;
}

function expiryDate(preset: string, customMinutes: string): string {
  const minutes = preset === "custom"
    ? Number(customMinutes)
    : ({ "5m": 5, "10m": 10, "15m": 15, "1h": 60 }[preset] ?? 15);
  if (!Number.isFinite(minutes) || minutes <= 0) throw new Error("Invalid expiry.");
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

export function SharesPage({ language }: { language: "en" | "zh" }) {
  const [authenticated, setAuthenticated] = useState(false);
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [preset, setPreset] = useState("15m");
  const [customMinutes, setCustomMinutes] = useState("30");
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [createdUrl, setCreatedUrl] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const loadShares = useCallback(async () => {
    const rows = await apiRequest<ShareRow[]>("/api/shares");
    setShares(rows);
  }, []);

  useEffect(() => {
    void loadShares()
      .then(() => setAuthenticated(true))
      .catch(() => setAuthenticated(false));
  }, [loadShares]);

  const login = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setLoginError("");
    try {
      await apiRequest("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      setPassword("");
      setAuthenticated(true);
      await loadShares();
    } catch (caught) {
      setLoginError(caught instanceof Error ? caught.message : "Login failed.");
    } finally {
      setBusy(false);
    }
  };

  const upload = async (shareId: string, file: File): Promise<ShareFile> => {
    const presign = await apiRequest<PresignResult>("/api/release/presign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: file.name,
        contentType: file.type || "application/octet-stream",
        sizeBytes: file.size,
        scope: "share",
        shareId,
      }),
    });
    const uploadResponse = await fetch(presign.uploadUrl, {
      method: "PUT",
      headers: presign.headers,
      body: file,
    });
    if (!uploadResponse.ok) throw new Error(`Upload failed: ${file.name}`);
    const verified = await apiRequest<VerifyResult>("/api/release/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        objectKey: presign.objectKey,
        name: file.name,
        contentType: file.type || "application/octet-stream",
        size: file.size,
        scope: "share",
      }),
    });
    return {
      name: file.name,
      url: verified.url,
      size: file.size,
      contentType: file.type || "application/octet-stream",
      path: presign.objectKey,
    };
  };

  const createShare = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setCreatedUrl("");
    const shareId = crypto.randomUUID();
    const uploaded: ShareFile[] = [];
    try {
      if (!title.trim()) throw new Error("Title is required.");
      if (files.length === 0) throw new Error("Select at least one file.");
      if (files.some((file) => file.size > 50 * 1024 * 1024)) {
        throw new Error("Each file must be 50MB or smaller.");
      }
      const expiresAt = expiryDate(preset, customMinutes);
      for (const file of files) uploaded.push(await upload(shareId, file));
      const draft: ShareDraft = { id: shareId, title: title.trim(), files: uploaded, expiresAt };
      await apiRequest<ShareRow>("/api/shares", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      setCreatedUrl(`${window.location.origin}/share/${shareId}`);
      setTitle("");
      setFiles([]);
      await loadShares();
    } catch (caught) {
      if (uploaded.length > 0) {
        await fetch("/api/release/cleanup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ objectKeys: uploaded.map((file) => file.path) }),
        }).catch(() => undefined);
      }
      setError(caught instanceof Error ? caught.message : "Unable to create share.");
    } finally {
      setBusy(false);
    }
  };

  const deleteShare = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/shares?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      await loadShares();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to delete share.");
    } finally {
      setBusy(false);
    }
  };

  if (!authenticated) {
    return (
      <main className="shares-page">
        <div className="shares-card shares-auth">
          <h1>{language === "zh" ? "分享管理" : "Share Admin"}</h1>
          <form className="shares-form" onSubmit={(event) => void login(event)}>
            <label>
              {language === "zh" ? "管理员密码" : "Admin password"}
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required />
            </label>
            {loginError && <p className="shares-error">{loginError}</p>}
            <button className="shares-button" disabled={busy}>{busy ? "..." : "Login"}</button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main className="shares-page">
      <div className="shares-shell">
        <h1>Ephemeral File Share</h1>
        <section className="shares-card">
          <form className="shares-form" onSubmit={(event) => void createShare(event)}>
            <label>Title<input value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} required /></label>
            <label>Files<input type="file" multiple onChange={(event) => setFiles([...event.target.files ?? []])} /></label>
            <div className="shares-grid">
              <label>Expiry
                <select value={preset} onChange={(event) => setPreset(event.target.value)}>
                  <option value="5m">5 minutes</option><option value="10m">10 minutes</option>
                  <option value="15m">15 minutes</option><option value="1h">1 hour</option>
                  <option value="custom">Custom</option>
                </select>
              </label>
              {preset === "custom" && <label>Minutes<input type="number" min="1" value={customMinutes} onChange={(event) => setCustomMinutes(event.target.value)} /></label>}
            </div>
            {error && <p className="shares-error">{error}</p>}
            {createdUrl && <p>Public URL: <a href={createdUrl}>{createdUrl}</a></p>}
            <div className="shares-actions"><button className="shares-button" disabled={busy}>{busy ? "Uploading…" : "Start Share"}</button></div>
          </form>
        </section>
        <section className="shares-card">
          <h2>Active shares</h2>
          <div className="shares-list">
            {shares.map((share) => (
              <article className="shares-item" key={share.id}>
                <div>
                  <strong>{share.title}</strong> · {share.files.length} file(s)
                  {" "}· {Math.max(0, Math.ceil((Date.parse(share.expires_at) - now) / 1000))}s left
                  <div className="shares-url">{window.location.origin}/share/{share.id}</div>
                  <ul className="shares-files">{share.files.map((file) => <li key={file.path}>{file.name}</li>)}</ul>
                </div>
                <button className="shares-button secondary" disabled={busy} onClick={() => void deleteShare(share.id)}>Delete</button>
              </article>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
