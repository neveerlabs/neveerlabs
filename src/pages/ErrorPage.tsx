import type { Language } from "../types/projects";

type ErrorKind = "not-found" | "load-failed";

type ErrorPageProps = {
  kind: ErrorKind;
  language: Language;
};

const errorCopy = {
  en: {
    "not-found": "404 — Page not found",
    "load-failed": "Something went wrong",
  },
  zh: {
    "not-found": "404 — 页面未找到",
    "load-failed": "页面暂时无法访问",
  },
} as const;

export function ErrorPage({ kind, language }: ErrorPageProps) {
  return (
    <section
      aria-live="polite"
      className="mx-auto flex min-h-[calc(100vh-190px)] w-full max-w-3xl items-center justify-center px-5 py-16 text-center md:min-h-[calc(100vh-200px)]"
    >
      <h1
        className="text-xl font-medium text-[#76777c] md:text-2xl"
      >
        {errorCopy[language][kind]}
      </h1>
    </section>
  );
}
