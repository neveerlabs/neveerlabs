import { useEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowUpRight, Check, Copy, Mail } from "lucide-react";
import "./PrivacyPage.css";
import "./HelpCenterPage.css";

type Language = "en" | "zh";
type RelatedPage = "privacy" | "help";

type TermsPageProps = {
  language: Language;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, page: RelatedPage) => void;
};

type TermsSection = {
  id: string;
  title: string;
  paragraphs: string[];
  bullets?: string[];
};

const emailAddress = "neverlabs4@gmail.com";
const sectionNumbers = ["01", "02", "03", "04", "05", "06"];

const termsCopy: Record<
  Language,
  {
    title: string;
    updated: string;
    summaryTitle: string;
    summary: string[];
    contents: string;
    relatedTitle: string;
    privacy: string;
    help: string;
    sections: TermsSection[];
    contactTitle: string;
    contactDescription: string;
    emailAction: string;
    copyAction: string;
    copied: string;
    copyFailed: string;
  }
> = {
  en: {
    title: "Terms of Service",
    updated: "Last updated: December 27, 2026",
    summaryTitle: "Key Terms",
    summary: [
      "Use the site and public releases responsibly and lawfully.",
      "Project software and source code follow the license stated for each project.",
      "Downloads and information are provided as-is; test them before relying on them.",
    ],
    contents: "On this page",
    relatedTitle: "Related pages",
    privacy: "Privacy Policy",
    help: "Help Center",
    sections: [
      {
        id: "acceptance-scope",
        title: "Acceptance & Scope",
        paragraphs: [
          "These Terms apply when you access the Neverlabs website, read its blog, browse project showcases, or download public release assets managed by Neverlabs. Neverlabs is an independent software lab and personal portfolio.",
          "By using these services, you agree to these Terms. If you do not agree, stop using the site and its downloads.",
        ],
      },
      {
        id: "intellectual-property",
        title: "Intellectual Property & Open-Source Releases",
        paragraphs: [
          "Unless a page says otherwise, Neverlabs owns the website's editorial content, interface design, articles, and branding. These Terms do not transfer ownership of that material to you.",
          "Software, release binaries—including ZIP, DEB, and TAR.GZ packages—and project source code are governed by the license stated in the relevant project or repository. Read and follow that license where one is provided.",
        ],
        bullets: [
          "If no specific software license is stated, you may use the release only for personal use, evaluation, or learning. No additional permission, including permission to redistribute or use it commercially, is granted by default.",
          "Third-party names, code, and assets remain subject to their respective owners' rights and license terms.",
        ],
      },
      {
        id: "acceptable-use",
        title: "Acceptable Use",
        paragraphs: [
          "Use the website and its services in a way that does not disrupt access for others, compromise security, or violate applicable law.",
        ],
        bullets: [
          "Do not perform excessive automated scraping or abuse site APIs, request limits, or rate-limit protections.",
          "Do not attempt to access administrative areas or functions without authorization, or interfere with the site's security controls.",
          "Do not attempt to bypass, share, or circumvent access controls that protect private project release downloads.",
          "Do not redistribute Neverlabs releases while falsely claiming ownership, authorship, or endorsement.",
        ],
      },
      {
        id: "disclaimer",
        title: "Disclaimer of Warranties — “As-Is”",
        paragraphs: [
          "The website, projects, scripts, downloadable binaries, and technical notes are provided “as is” and “as available,” to the extent permitted by applicable law. Neverlabs does not promise uninterrupted availability, that every item will be entirely free of defects, or that software will meet your particular requirements.",
          "Do not rely on a release in a production-critical system without independently reviewing, testing, and deciding that it is suitable for your environment. You are responsible for maintaining appropriate backups and safeguards.",
        ],
      },
      {
        id: "liability-external-links",
        title: "Limitation of Liability & External Links",
        paragraphs: [
          "To the extent permitted by applicable law, Neverlabs is not liable for direct or indirect loss arising from your use of a release, reliance on information on this site, or inability to access the site. You are responsible for evaluating software and information before relying on them.",
          "The site may link to third-party websites and repositories. Neverlabs does not control or endorse their content, availability, or privacy practices; use them under their own terms and at your discretion.",
        ],
      },
      {
        id: "changes-law-contact",
        title: "Changes to Terms, Governing Law & Contact",
        paragraphs: [
          "Neverlabs may update these Terms from time to time. When they change, the updated date at the top of this page will be revised. The new version applies once it is published here; please check this page periodically.",
          "These Terms are governed by and interpreted under the laws applicable in Indonesia. Send legal questions or reports of misuse to the email address below.",
        ],
      },
    ],
    contactTitle: "Questions or misuse reports",
    contactDescription:
      "For questions about these Terms or to report suspected misuse of Neverlabs services, contact us by email.",
    emailAction: "Email us",
    copyAction: "Copy email",
    copied: "Copied",
    copyFailed: "Unable to copy. Please copy the address manually.",
  },
  zh: {
    title: "服务条款",
    updated: "最后更新：2026年12月27日",
    summaryTitle: "主要条款",
    summary: [
      "请以负责任且合法的方式使用网站和公开发行文件。",
      "项目软件与源代码遵循各项目声明的许可协议。",
      "下载内容与网站信息按现状提供；依赖前请自行测试。",
    ],
    contents: "本页目录",
    relatedTitle: "相关页面",
    privacy: "隐私政策",
    help: "帮助中心",
    sections: [
      {
        id: "acceptance-scope",
        title: "接受条款与适用范围",
        paragraphs: [
          "当您访问 Neverlabs 网站、阅读博客、浏览项目展示，或下载由 Neverlabs 管理的公开发行文件时，本条款即适用。Neverlabs 是一个独立软件实验室与个人作品集。",
          "使用这些服务即表示您同意本条款。如不同意，请停止使用本网站及其下载内容。",
        ],
      },
      {
        id: "intellectual-property",
        title: "知识产权与开源发布",
        paragraphs: [
          "除页面另有说明外，Neverlabs 拥有网站的编辑内容、界面设计、文章和品牌标识。本条款不会将这些内容的所有权转让给您。",
          "软件、发行二进制文件（包括 ZIP、DEB 和 TAR.GZ 软件包）以及项目源代码，均受相关项目或代码仓库所声明的许可协议约束。如有许可协议，请阅读并遵守其条款。",
        ],
        bullets: [
          "如果没有声明具体的软件许可，您仅可将该发行内容用于个人用途、评估或学习。默认情况下，不授予其他许可，包括重新分发或商业使用的许可。",
          "第三方名称、代码和素材仍受其各自所有者的权利及许可条款约束。",
        ],
      },
      {
        id: "acceptable-use",
        title: "合理使用规范",
        paragraphs: [
          "使用网站及其服务时，不得妨碍他人访问、损害系统安全或违反适用法律。",
        ],
        bullets: [
          "不得进行过度的自动化抓取，也不得滥用网站 API、请求限制或速率限制防护。",
          "未经授权，不得尝试访问管理区域或管理功能，也不得干扰网站安全控制。",
          "不得尝试绕过、分享或规避保护私有项目发行文件下载的访问控制。",
          "不得在重新分发 Neverlabs 发行内容时虚假声称拥有其所有权、作者身份或官方背书。",
        ],
      },
      {
        id: "disclaimer",
        title: "免责声明——按“现状”提供",
        paragraphs: [
          "在适用法律允许的范围内，网站、项目、脚本、可下载二进制文件和技术说明均按“现状”和“可用状态”提供。Neverlabs 不保证服务持续不中断、所有内容完全没有缺陷，也不保证软件符合您的特定需求。",
          "未经独立审查、测试并确认适合您的环境，请勿在关键生产系统中依赖任何发行内容。您应负责维护适当的备份和防护措施。",
        ],
      },
      {
        id: "liability-external-links",
        title: "责任限制与外部链接",
        paragraphs: [
          "在适用法律允许的范围内，对于因使用发行内容、依赖本网站信息或无法访问网站而产生的直接或间接损失，Neverlabs 不承担责任。依赖软件或信息前，您应自行评估其适用性。",
          "本网站可能链接到第三方网站和代码仓库。Neverlabs 无法控制或背书这些网站的内容、可用性或隐私实践；访问时请自行判断，并遵守其各自条款。",
        ],
      },
      {
        id: "changes-law-contact",
        title: "条款变更、适用法律与联系方式",
        paragraphs: [
          "Neverlabs 可能不时更新本条款。条款变更时，我们会更新本页顶部的日期；新版本自发布于本页时起生效。请定期查看本页面。",
          "本条款受印度尼西亚适用法律管辖并依其解释。如有法律相关问题或滥用举报，请发送邮件至下方地址。",
        ],
      },
    ],
    contactTitle: "条款咨询与滥用举报",
    contactDescription: "如对本条款有疑问，或要举报疑似滥用 Neverlabs 服务的行为，请发送邮件联系我们。",
    emailAction: "发送邮件",
    copyAction: "复制邮箱",
    copied: "已复制",
    copyFailed: "无法复制，请手动复制邮箱地址。",
  },
};

function isModifiedClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

export function TermsPage({ language, onNavigate }: TermsPageProps) {
  const copy = termsCopy[language];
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
    <div className="privacy-page terms-page">
      <header className="privacy-document-header">
        <h1>{copy.title}</h1>
        <p className="privacy-updated">{copy.updated}</p>
        <section className="privacy-summary" aria-labelledby="terms-summary-title">
          <div className="privacy-summary-heading">
            <span className="privacy-summary-mark" aria-hidden="true">i</span>
            <h2 id="terms-summary-title">{copy.summaryTitle}</h2>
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
            <a href={`/${language}/privacy`} onClick={(event) => onNavigate(event, "privacy")}>
              {copy.privacy}<ArrowUpRight size={15} aria-hidden="true" />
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
              </div>
            </section>
          ))}

          <section className="help-contact-card" aria-labelledby="terms-contact-title">
            <div className="help-contact-main">
              <h2 id="terms-contact-title">{copy.contactTitle}</h2>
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
                <a href={`/${language}/privacy`} onClick={(event) => onNavigate(event, "privacy")}>
                  {copy.privacy}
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
