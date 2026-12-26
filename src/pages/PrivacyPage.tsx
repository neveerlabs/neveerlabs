import { useEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowUpRight, Check, Copy, Mail } from "lucide-react";
import "./PrivacyPage.css";
import "./HelpCenterPage.css";

type Language = "en" | "zh";
type RelatedPage = "terms" | "help";

type PrivacyPageProps = {
  language: Language;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, page: RelatedPage) => void;
};

type PolicySection = {
  id: string;
  title: string;
  paragraphs: string[];
  bullets?: string[];
  highlight?: string;
};

const emailAddress = "neverlabs4@gmail.com";

const privacyCopy: Record<
  Language,
  {
    title: string;
    updated: string;
    summaryTitle: string;
    summary: string[];
    contents: string;
    relatedTitle: string;
    terms: string;
    help: string;
    sections: PolicySection[];
    contactTitle: string;
    contactDescription: string;
    emailAction: string;
    copyAction: string;
    copied: string;
    copyFailed: string;
  }
> = {
  en: {
    title: "Privacy Policy",
    updated: "Last updated: December 27, 2026",
    summaryTitle: "At a Glance",
    summary: [
      "You can browse public Neverlabs content without an account.",
      "We do not sell personal data, show ads, or use third-party analytics trackers.",
      "Our hosting and database providers process limited technical data to operate and protect the site.",
    ],
    contents: "On this page",
    relatedTitle: "Related pages",
    terms: "Terms of Service",
    help: "Help Center",
    sections: [
      {
        id: "overview",
        title: "Overview & Scope",
        paragraphs: [
          "Neverlabs is an independent software lab and personal portfolio. This policy explains how information is handled when you use the Neverlabs website, browse project showcases, read the blog, or access publicly available release assets managed by Neverlabs.",
          "This policy does not cover external websites or services linked from Neverlabs. Their own privacy terms apply when you visit them.",
        ],
      },
      {
        id: "information",
        title: "Information We Collect — and What We Don't",
        paragraphs: [
          "Public visitors can explore projects, read articles, and download public release assets without creating an account or providing personal information.",
          "Neverlabs does not sell personal data, display advertising, or install third-party analytics trackers. The site does not ask public visitors to create an account.",
          "When you email us, we receive the email address and message you choose to send. We use that information to respond to your communication, not for advertising or unrelated profiling.",
        ],
        bullets: [
          "Network and hosting systems may automatically process limited technical information, such as IP address, browser or device details, and request logs. This supports content delivery, system security, and abuse or rate-limit protection.",
          "We do not intentionally request sensitive personal information through public site pages.",
        ],
        highlight:
          "Operational network data may be processed by the services that deliver and protect the website; it is not used by Neverlabs for advertising.",
      },
      {
        id: "cookies-storage",
        title: "Cookies & Local Browser Storage",
        paragraphs: [
          "Neverlabs does not use tracking or marketing cookies. The site uses browser storage only for functional purposes: localStorage remembers your language preference, while sessionStorage may hold temporary interface state and an in-progress draft in that browser tab.",
          "Some functional cookies may be used to maintain authenticated sessions for site staff. A short-lived functional cookie may also be used to remember a successful password verification for downloading private project release assets for about one minute. These cookies are used only for those functions and are not used to track public visitors.",
        ],
        bullets: [
          "You can clear browser storage through your browser settings. Doing so may reset the saved language or remove an unsaved draft.",
        ],
      },
      {
        id: "infrastructure",
        title: "Infrastructure & Third-Party Services",
        paragraphs: [
          "Neverlabs uses third-party infrastructure and service providers to host the website, deliver content, and support its operation.",
          "These providers process network requests and associated technical information as needed to provide, secure, and maintain their services, under their respective terms and privacy practices. Their processing is separate from advertising or analytics tracking by Neverlabs.",
        ],
      },
      {
        id: "external-links",
        title: "External Links & Release Downloads",
        paragraphs: [
          "Project pages and articles may link to external repositories, including GitHub, or to other third-party websites. Public release downloads may be served through Neverlabs storage infrastructure or direct you to an external provider.",
          "Once you follow an external link or download hosted by another provider, that provider's privacy policy and practices apply. Review them before sharing information or using the service.",
        ],
      },
      {
        id: "retention-rights-law",
        title: "Data Retention, Your Rights & Governing Law",
        paragraphs: [
          "Email correspondence is retained only as needed to respond and maintain the communication. You may contact us at any time to ask about or request deletion of your email correspondence. Some operational records may be retained by hosting or infrastructure providers according to their own policies and legal obligations.",
          "This policy is governed by the laws applicable in Indonesia. If you have a privacy question or request, contact us using the details below.",
        ],
      },
    ],
    contactTitle: "Get in touch",
    contactDescription:
      "For privacy questions or requests about your email correspondence, contact Neverlabs directly.",
    emailAction: "Email us",
    copyAction: "Copy email",
    copied: "Copied",
    copyFailed: "Unable to copy. Please copy the address manually.",
  },
  zh: {
    title: "隐私政策",
    updated: "最后更新：2026年12月27日",
    summaryTitle: "摘要",
    summary: [
      "浏览 Neverlabs 的公开内容无需注册账户。",
      "我们不出售个人数据、不展示广告，也不使用第三方分析追踪器。",
      "托管与数据库服务商会处理有限的技术数据，以运行和保护网站。",
    ],
    contents: "本页目录",
    relatedTitle: "相关页面",
    terms: "服务条款",
    help: "帮助中心",
    sections: [
      {
        id: "overview",
        title: "概述与适用范围",
        paragraphs: [
          "Neverlabs 是一个独立软件实验室与个人作品集。本政策说明您使用 Neverlabs 网站、浏览项目展示、阅读博客或访问由 Neverlabs 管理的公开发行文件时，相关信息如何处理。",
          "本政策不适用于 Neverlabs 链接到的外部网站或服务。访问这些网站时，应以其各自的隐私条款为准。",
        ],
      },
      {
        id: "information",
        title: "我们收集的信息与不收集的信息",
        paragraphs: [
          "公众无需创建账户或提供个人信息，即可浏览项目、阅读文章并下载公开发行文件。",
          "Neverlabs 不出售个人数据、不展示广告，也不安装第三方分析追踪器。网站不会要求公众访客注册账户。",
          "当您发送电子邮件时，我们会收到您选择提供的邮箱地址和邮件内容。这些信息仅用于回复您的联系，不用于广告或无关的用户画像。",
        ],
        bullets: [
          "网络与托管系统可能会自动处理有限的技术信息，例如 IP 地址、浏览器或设备详情以及请求日志，用于传送内容、保障系统安全以及防止滥用或实施速率限制。",
          "我们不会通过网站公开页面主动要求您提供敏感个人信息。",
        ],
        highlight:
          "运营网站与提供安全防护的服务可能会处理网络运行数据；Neverlabs 不会将这些数据用于广告。",
      },
      {
        id: "cookies-storage",
        title: "Cookie 与本地存储",
        paragraphs: [
          "Neverlabs 不使用追踪或营销 Cookie。网站仅为功能用途使用浏览器存储：localStorage 会记住您的语言偏好；sessionStorage 可能在当前浏览器标签页中暂存临时界面状态和未完成的草稿。",
          "某些功能性 Cookie 可能用于维持网站工作人员的身份验证会话。网站还可能使用短期功能性 Cookie，在约一分钟内记住私有项目发行文件的密码验证结果。这些 Cookie 仅用于上述功能，不用于追踪公众访客。",
        ],
        bullets: [
          "您可以在浏览器设置中清除浏览器存储。清除后，已保存的语言偏好可能会重置，未保存的草稿也可能丢失。",
        ],
      },
      {
        id: "infrastructure",
        title: "基础设施与第三方服务",
        paragraphs: [
          "Neverlabs 使用第三方基础设施和服务提供商来托管网站、传送内容并支持网站运行。",
          "这些服务商会根据各自的条款与隐私实践，在提供、保护和维护服务所需的范围内处理网络请求及相关技术信息。此类处理不同于 Neverlabs 的广告或分析追踪。",
        ],
      },
      {
        id: "external-links",
        title: "外部链接与发行文件下载",
        paragraphs: [
          "项目页面和文章可能链接到外部代码仓库（包括 GitHub）或其他第三方网站。公开发行文件可能由 Neverlabs 的存储基础设施提供，也可能将您引导至外部服务商。",
          "当您访问外部链接或下载由其他服务商托管的文件时，适用该服务商自己的隐私政策与实践。分享信息或使用服务前，请先阅读相关政策。",
        ],
      },
      {
        id: "retention-rights-law",
        title: "数据保留、您的权利与适用法律",
        paragraphs: [
          "电子邮件往来仅在回复和维护沟通所需的期间内保留。您可以随时联系我们，询问或请求删除您的邮件往来记录。托管或基础设施服务商可能会依据其自身政策和法律义务保留部分运营记录。",
          "本政策受印度尼西亚适用法律管辖。如有隐私问题或请求，请通过下方联系方式联系我们。",
        ],
      },
    ],
    contactTitle: "欢迎联系",
    contactDescription: "如有隐私问题，或希望咨询、删除邮件往来记录，请直接联系 Neverlabs。",
    emailAction: "发送邮件",
    copyAction: "复制邮箱",
    copied: "已复制",
    copyFailed: "无法复制，请手动复制邮箱地址。",
  },
};

const sectionNumbers = ["01", "02", "03", "04", "05", "06"];

function isModifiedClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

export function PrivacyPage({ language, onNavigate }: PrivacyPageProps) {
  const copy = privacyCopy[language];
  const [activeSection, setActiveSection] = useState(copy.sections[0].id);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const tocRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const activeLink = [...(tocRef.current?.querySelectorAll<HTMLAnchorElement>("a") ?? [])]
      .find((link) => link.getAttribute("href") === `#${activeSection}`);
    activeLink?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [activeSection]);

  useEffect(() => {
    setActiveSection(copy.sections[0].id);
    const sections = copy.sections
      .map(({ id }) => document.getElementById(id))
      .filter((section): section is HTMLElement => section !== null);
    if (!("IntersectionObserver" in window)) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        const passedSections = sections.filter(
          (section) => section.getBoundingClientRect().top <= 150,
        );
        const current = passedSections.at(-1) ?? sections[0];
        if (current) setActiveSection(current.id);
      },
      { rootMargin: "-120px 0px -68% 0px", threshold: 0 },
    );

    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [copy.sections]);

  const handleContentsClick = (
    event: MouseEvent<HTMLAnchorElement>,
    sectionId: string,
  ) => {
    if (isModifiedClick(event)) return;
    const section = document.getElementById(sectionId);
    if (!section) return;
    event.preventDefault();
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    section.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "start",
    });
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}#${sectionId}`,
    );
    setActiveSection(sectionId);
  };

  const handleCopyEmail = async () => {
    setCopyStatus("idle");
    try {
      await navigator.clipboard.writeText(emailAddress);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  };

  return (
    <div className="privacy-page">
      <header className="privacy-document-header">
        <h1>{copy.title}</h1>
        <p className="privacy-updated">{copy.updated}</p>
        <section className="privacy-summary" aria-labelledby="privacy-summary-title">
          <div className="privacy-summary-heading">
            <span className="privacy-summary-mark" aria-hidden="true">i</span>
            <h2 id="privacy-summary-title">{copy.summaryTitle}</h2>
          </div>
          <ul>
            {copy.summary.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </section>
      </header>

      <div className="privacy-layout">
        <aside className="privacy-sidebar">
          <nav className="privacy-toc" aria-label={copy.contents}>
            <h2>{copy.contents}</h2>
            <ol ref={tocRef} tabIndex={0}>
              {copy.sections.map((section, index) => (
                <li key={section.id}>
                  <a
                    aria-current={activeSection === section.id ? "location" : undefined}
                    className={activeSection === section.id ? "active" : ""}
                    href={`#${section.id}`}
                    onClick={(event) => handleContentsClick(event, section.id)}
                  >
                    <span>{sectionNumbers[index]}</span>
                    {section.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <nav className="privacy-related" aria-label={copy.relatedTitle}>
            <h2>{copy.relatedTitle}</h2>
            <a href={`/${language}/terms`} onClick={(event) => onNavigate(event, "terms")}>
              {copy.terms}<ArrowUpRight size={15} aria-hidden="true" />
            </a>
            <a href={`/${language}/help`} onClick={(event) => onNavigate(event, "help")}>
              {copy.help}<ArrowUpRight size={15} aria-hidden="true" />
            </a>
          </nav>
        </aside>

        <article className="privacy-policy-content">
          {copy.sections.map((section, index) => (
            <section
              aria-labelledby={`${section.id}-title`}
              className="privacy-policy-section"
              id={section.id}
              key={section.id}
            >
              <div className="privacy-section-heading">
                <span aria-hidden="true">{sectionNumbers[index]}</span>
                <h2 id={`${section.id}-title`}>{section.title}</h2>
              </div>
              <div className="privacy-section-body">
                {section.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
                {section.bullets && (
                  <ul>
                    {section.bullets.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                )}
                {section.highlight && (
                  <p className="privacy-highlight">{section.highlight}</p>
                )}
              </div>
            </section>
          ))}

          <section className="help-contact-card" aria-labelledby="privacy-contact-title">
            <div className="help-contact-main">
              <h2 id="privacy-contact-title">{copy.contactTitle}</h2>
              <p>{copy.contactDescription}</p>
            </div>
            <div className="help-contact-actions">
              <p className="help-contact-email">{emailAddress}</p>
              <div className="help-contact-buttons">
                <a className="help-email-button" href={`mailto:${emailAddress}`}>
                  <Mail size={16} aria-hidden="true" />
                  {copy.emailAction}
                </a>
                <button
                  className="help-copy-button"
                  onClick={handleCopyEmail}
                  type="button"
                >
                  {copyStatus === "copied"
                    ? <Check size={16} aria-hidden="true" />
                    : <Copy size={16} aria-hidden="true" />}
                  {copyStatus === "copied" ? copy.copied : copy.copyAction}
                </button>
              </div>
              <p aria-live="polite" className="help-copy-status" role="status">
                {copyStatus === "copied"
                  ? copy.copied
                  : copyStatus === "failed"
                    ? copy.copyFailed
                    : ""}
              </p>
              <nav aria-label={copy.relatedTitle} className="help-quick-links">
                <span>{copy.relatedTitle}</span>
                <a href={`/${language}/terms`} onClick={(event) => onNavigate(event, "terms")}>
                  {copy.terms}
                </a>
                <a href={`/${language}/help`} onClick={(event) => onNavigate(event, "help")}>
                  {copy.help}
                </a>
              </nav>
            </div>
          </section>
        </article>
      </div>
    </div>
  );
}
