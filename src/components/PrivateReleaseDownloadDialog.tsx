import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Language = "en" | "zh";

type PendingDownload = {
  href: string;
  fileName: string;
};

const dialogText = {
  en: {
    title: "Private release password",
    description: "Enter the password for this private project's release.",
    password: "Password",
    cancel: "Cancel",
    submit: "Download",
    invalid: "Invalid password.",
    unavailable: "Download is temporarily unavailable.",
    unreachable: "The download endpoint could not be reached.",
  },
  zh: {
    title: "私有发行文件密码",
    description: "请输入此私有项目发行文件的密码。",
    password: "密码",
    cancel: "取消",
    submit: "下载",
    invalid: "密码无效。",
    unavailable: "下载暂时不可用。",
    unreachable: "无法访问下载端点。",
  },
} as const;

function triggerDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = fileName;
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

async function downloadResponse(response: Response, fileName: string): Promise<void> {
  if (!response.ok) throw new Error(`Download failed with status ${response.status}.`);
  triggerDownload(await response.blob(), fileName);
}

async function responseErrorMessage(response: Response): Promise<string> {
  try {
    const body = await response.clone().json() as { error?: unknown };
    if (typeof body.error === "string" && body.error.length > 0) {
      return body.error;
    }
  } catch {
    return `Download failed (${response.status}).`;
  }
  return `Download failed (HTTP ${response.status}).`;
}

function sameOriginReleasePath(href: string): string {
  const url = new URL(href, window.location.origin);
  return `${url.pathname}${url.search}`;
}

function normalizedDownloadFileName(href: string, fileName: string): string {
  try {
    const pathname = new URL(sameOriginReleasePath(href), window.location.origin).pathname;
    if (/^\/archive\/projects\/[^/]+\/license(?:\/[^/]+)?\/?$/u.test(pathname)) {
      return "LICENSE";
    }
  } catch {
    // Preserve the caller-provided name if href cannot be parsed.
  }
  return fileName;
}

export function isReleaseDownloadHref(href: string): boolean {
  try {
    const pathname = new URL(sameOriginReleasePath(href), window.location.origin).pathname;
    return (
      /^\/archive\/projects\/[^/]+\/releases\/[^/]+\/download(?:\/[^/]+)?\/?$/u.test(pathname) ||
      /^\/archive\/projects\/[^/]+\/license(?:\/[^/]+)?\/?$/u.test(pathname)
    );
  } catch {
    return false;
  }
}

export function releaseDownloadFileName(href: string): string {
  try {
    const pathname = new URL(sameOriginReleasePath(href), window.location.origin).pathname;
    const segments = pathname.split("/").filter(Boolean);
    if (segments.includes("license")) return "LICENSE";
    if (segments.at(-1) === "download") return "assets.zip";
    return decodeURIComponent(segments.at(-1) ?? "release");
  } catch {
    return "release";
  }
}

export function useReleaseDownload(language: Language) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pending = useRef<PendingDownload | null>(null);

  const closeDialog = () => {
    pending.current = null;
    setOpen(false);
    setError(null);
    setNotice(null);
  };

  const download = async (
    href: string,
    fileName: string,
    isPrivate: boolean,
    signal?: AbortSignal,
  ): Promise<boolean> => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(sameOriginReleasePath(href), { signal });
      if (response.ok) {
        await downloadResponse(
          response,
          normalizedDownloadFileName(href, fileName),
        );
        return true;
      }
      if (isPrivate && response.status === 401) {
        pending.current = {
          href,
          fileName: normalizedDownloadFileName(href, fileName),
        };
        setOpen(true);
        return false;
      }
      throw new Error(await responseErrorMessage(response));
    } catch (caught) {
      const message = caught instanceof TypeError
        ? dialogText[language].unreachable
        : caught instanceof Error
          ? caught.message
          : dialogText[language].unavailable;
      setNotice(message);
      throw new Error(message);
    } finally {
      setLoading(false);
    }
  };

  const submitPassword = async (password: string): Promise<void> => {
    const pendingDownload = pending.current;
    if (!pendingDownload) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(sameOriginReleasePath(pendingDownload.href), {
        headers: { "X-Download-Password": password },
      });
      if (response.ok) {
        await downloadResponse(response, pendingDownload.fileName);
        closeDialog();
        return;
      }
      if (response.status === 401) {
        setError(dialogText[language].invalid);
        return;
      }
      setError(await responseErrorMessage(response));
    } catch (caught) {
      setError(
        caught instanceof TypeError
          ? dialogText[language].unreachable
          : caught instanceof Error
            ? caught.message
            : dialogText[language].unavailable,
      );
    } finally {
      setLoading(false);
    }
  };

  return {
    download,
    notice,
    clearNotice: () => setNotice(null),
    showNotice: (message: string) => setNotice(message),
    dialogProps: {
      open,
      loading,
      error,
      language,
      onCancel: closeDialog,
      onSubmit: submitPassword,
    },
  };
}

export function PrivateReleaseDownloadDialog({
  open,
  loading,
  error,
  language,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  loading: boolean;
  error: string | null;
  language: Language;
  onCancel: () => void;
  onSubmit: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const text = dialogText[language];

  useEffect(() => {
    if (open) setPassword("");
  }, [open]);

  if (!open) return null;
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      aria-modal="true"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
      role="dialog"
    >
      <form
        className="w-full max-w-md rounded-lg border border-[#d8d6d1] bg-white p-5 shadow-xl"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (password.length > 0) void onSubmit(password);
        }}
      >
        <h2 className="text-lg font-semibold text-[#1a1918]">{text.title}</h2>
        <p className="mt-2 text-sm text-[#76777c]">{text.description}</p>
        <label className="mt-4 block text-sm font-medium text-[#454440]">
          {text.password}
          <input
            autoComplete="current-password"
            autoFocus
            className="mt-1 w-full rounded-md border border-[#c9c7c2] px-3 py-2 text-[#1a1918] outline-none focus:border-[#4774ed]"
            disabled={loading}
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            value={password}
          />
        </label>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button
            className="rounded-md border border-[#d8d6d1] px-4 py-2 text-sm"
            disabled={loading}
            onClick={onCancel}
            type="button"
          >
            {text.cancel}
          </button>
          <button
            className="rounded-md bg-[#4774ed] px-4 py-2 text-sm text-white disabled:opacity-60"
            disabled={loading || password.length === 0}
            type="submit"
          >
            {text.submit}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
