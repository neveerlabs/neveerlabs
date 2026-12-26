import { useMemo, useRef, useState, type MouseEvent } from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  CircleHelp,
  Copy,
  FolderGit2,
  Mail,
  MessageCircle,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import "./HelpCenterPage.css";

type Language = "en" | "zh";
type HelpCategory = "projects" | "blog" | "privacy" | "contact";
type TopicFilter = HelpCategory | "all";
type RelatedPage = "privacy" | "terms";
type FaqLink = RelatedPage | "email" | "github";

type HelpCenterPageProps = {
  language: Language;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, page: RelatedPage) => void;
};

type FaqItem = {
  id: string;
  category: HelpCategory;
  question: string;
  answer: string;
  link?: FaqLink;
};

const emailAddress = "neverlabs4@gmail.com";
const githubUrl = "https://github.com/neveerlabs/";

const categoryIcons = {
  projects: FolderGit2,
  blog: BookOpen,
  privacy: ShieldCheck,
  contact: MessageCircle,
} as const;

const helpCopy: Record<
  Language,
  {
    title: string;
    description: string;
    searchLabel: string;
    searchPlaceholder: string;
    clearSearch: string;
    allTopics: string;
    categories: Record<HelpCategory, { title: string; description: string }>;
    onThisPage: string;
    questions: string;
    questionCount: (count: number) => string;
    noResultsTitle: string;
    noResultsDescription: string;
    resetFilters: string;
    contactEyebrow: string;
    contactTitle: string;
    contactDescription: string;
    reportGuidance: string;
    emailAction: string;
    copyAction: string;
    copied: string;
    copyFailed: string;
    quickLinks: string;
    privacy: string;
    terms: string;
    github: string;
  }
> = {
  en: {
    title: "How can we help?",
    description:
      "Find answers about Neverlabs projects, releases, blog, and getting in touch.",
    searchLabel: "Search help topics",
    searchPlaceholder: "Search questions, answers, or topics...",
    clearSearch: "Clear search",
    allTopics: "All Topics",
    categories: {
      projects: {
        title: "Projects & Releases",
        description: "Project details, changelogs, and downloads",
      },
      blog: {
        title: "Blog & Navigation",
        description: "Articles, topics, and language settings",
      },
      privacy: {
        title: "Privacy & Licensing",
        description: "Data practices and software permissions",
      },
      contact: {
        title: "Bug Reports & Contact",
        description: "Report an issue or get in touch",
      },
    },
    onThisPage: "On this page",
    questions: "Frequently asked questions",
    questionCount: (count) => `${count} questions`,
    noResultsTitle: "No matching questions",
    noResultsDescription:
      "Try a different search, or reset the topic filter to see all help articles.",
    resetFilters: "Reset search and filters",
    contactEyebrow: "NEED A HAND?",
    contactTitle: "Get in touch",
    contactDescription:
      "Neverlabs does not use a public ticketing system. For the quickest useful report, include the project name, release version, what happened, and the browser and operating system you use.",
    reportGuidance:
      "For bug reports, include the steps to reproduce the issue and any relevant error message. Please do not send passwords, access tokens, or other secrets.",
    emailAction: "Email Neverlabs",
    copyAction: "Copy email",
    copied: "Copied",
    copyFailed: "Unable to copy. Please copy the address manually.",
    quickLinks: "Useful links",
    privacy: "Privacy Policy",
    terms: "Terms of Service",
    github: "GitHub profile",
  },
  zh: {
    title: "需要什么帮助？",
    description: "查找有关 Neverlabs 项目、发行文件、博客和联系方式的解答。",
    searchLabel: "搜索帮助主题",
    searchPlaceholder: "搜索问题、答案或主题...",
    clearSearch: "清除搜索",
    allTopics: "全部主题",
    categories: {
      projects: {
        title: "项目与版本下载",
        description: "项目详情、更新日志与下载",
      },
      blog: {
        title: "博客与语言切换",
        description: "文章、主题标签与语言设置",
      },
      privacy: {
        title: "隐私与使用许可",
        description: "数据处理方式与软件使用权限",
      },
      contact: {
        title: "问题反馈与联系",
        description: "报告问题或联系我们",
      },
    },
    onThisPage: "帮助主题",
    questions: "常见问题",
    questionCount: (count) => `${count} 个问题`,
    noResultsTitle: "没有找到匹配的问题",
    noResultsDescription: "试试其他关键词，或重置主题筛选以查看全部帮助内容。",
    resetFilters: "重置搜索与筛选",
    contactEyebrow: "需要帮助？",
    contactTitle: "联系我们",
    contactDescription:
      "Neverlabs 不提供面向公众的工单系统。为了让我们更快理解问题，请说明项目名称、发行版本、发生了什么，以及您使用的浏览器和操作系统。",
    reportGuidance:
      "反馈问题时，请说明重现步骤和相关错误信息。请勿发送密码、访问令牌或其他机密信息。",
    emailAction: "发送邮件联系",
    copyAction: "复制邮箱",
    copied: "已复制",
    copyFailed: "无法复制，请手动复制邮箱地址。",
    quickLinks: "实用链接",
    privacy: "隐私政策",
    terms: "服务条款",
    github: "GitHub 主页",
  },
};

const faqData: Record<Language, FaqItem[]> = {
  en: [
    {
      id: "project-details",
      category: "projects",
      question: "Where can I see project details, tech stacks, and changelogs?",
      answer:
        "Open Projects and select a project to view its description, available technical details, and media. If release information is available, the project page links to its releases and changelog. The information shown can differ between projects.",
    },
    {
      id: "release-labels",
      category: "projects",
      question: "What do Latest and Pre-release mean, and what download formats are available?",
      answer:
        "Latest marks the release currently presented as the project's latest version. Pre-release identifies a version marked as a pre-release rather than a standard latest release. Download formats depend on each project; where provided, files may include ZIP, DEB, or TAR.GZ packages.",
    },
    {
      id: "open-source",
      category: "projects",
      question: "Are all projects shown on Neverlabs open source?",
      answer:
        "Not necessarily. Whether a project is open source depends on the license stated by that project or its related repository. Check the project's own repository and release notes before using or redistributing its code or files.",
    },
    {
      id: "private-release-downloads",
      category: "projects",
      question: "Why is a password required to download some release assets?",
      answer:
        "Some Neverlabs projects are marked private even though they are shown in the project showcase. For those projects, downloading release assets requires the project's download password. When you choose an asset, a password prompt appears first; after a correct password, a short browser session of about one minute lets you download other assets from the same project without entering it again. Opening a download link directly without a valid password or active session will not start a download. If you need access or believe the password is missing, contact Neverlabs using the details below.",
      link: "email",
    },
    {
      id: "download-all-release-assets",
      category: "projects",
      question: "Can I download all assets of a release at once?",
      answer:
        "Yes. For projects that provide release assets, using the release download path without a file name, such as /archive/projects/{project}/releases/latest/download/, packages all assets of that release into a single ZIP file. Replace latest with a specific version to download another release. For private projects, the same password prompt and short session apply before the ZIP is prepared.",
    },
    {
      id: "language-switch",
      category: "blog",
      question: "How do I switch the site between English and Chinese?",
      answer:
        "Use the language switch in the site header and choose EN or 中文. The site remembers this functional preference in your browser. You can also use the /en/ and /zh/ language routes.",
    },
    {
      id: "find-blog-post",
      category: "blog",
      question: "How can I find a blog article or browse a topic?",
      answer:
        "Open Blog and use its search field to look for words in article titles or summaries. Use the available topic filters and article tags to narrow the list. The posts shown depend on what has been published.",
    },
    {
      id: "privacy-and-cookies",
      category: "privacy",
      question: "Does Neverlabs collect personal data or use advertising-tracking cookies?",
      answer:
        "You can browse public pages and download public releases without creating an account. Neverlabs does not show ads or use third-party analytics trackers. Hosting and network infrastructure may process limited technical information, such as request logs, for delivery and security. See the Privacy Policy for details.",
      link: "privacy",
    },
    {
      id: "using-and-sharing-releases",
      category: "privacy",
      question: "May I use or redistribute a Neverlabs release?",
      answer:
        "Follow the license stated for the specific project or its repository. If no specific license is listed, the Terms of Service allow personal, evaluation, or learning use only; do not assume redistribution or commercial use is permitted.",
      link: "terms",
    },
    {
      id: "report-a-bug",
      category: "contact",
      question: "How do I report a bug or send feedback about a project?",
      answer:
        "Email the project name, release version, what you expected and what happened, reproduction steps, and your browser and operating system to neverlabs4@gmail.com. There is no automated public ticketing system, so include enough detail for a direct reply.",
      link: "email",
    },
    {
      id: "contact-creator",
      category: "contact",
      question: "How can I contact the creator about a general question or technical collaboration?",
      answer:
        "Send a message to neverlabs4@gmail.com, or visit the official Neverlabs GitHub profile linked here. Include a short description of your question or collaboration idea.",
      link: "github",
    },
  ],
  zh: [
    {
      id: "project-details",
      category: "projects",
      question: "在哪里查看项目详情、技术栈和更新日志？",
      answer:
        "打开“项目”页面并选择一个项目，即可查看项目介绍、可用的技术详情和媒体内容。如果项目提供了版本信息，项目页面也会链接到发行版本和更新日志。不同项目展示的信息可能有所不同。",
    },
    {
      id: "release-labels",
      category: "projects",
      question: "Latest 和 Pre-release 分别是什么意思？可以下载哪些格式？",
      answer:
        "Latest 表示当前标记为该项目最新版本的发行内容。Pre-release 表示该版本被标记为预发布版本，而不是常规的最新正式发行。可下载格式因项目而异；项目提供时，文件可能包括 ZIP、DEB 或 TAR.GZ 软件包。",
    },
    {
      id: "open-source",
      category: "projects",
      question: "Neverlabs 展示的所有项目都是开源的吗？",
      answer:
        "不一定。项目是否开源取决于该项目或相关代码仓库声明的许可协议。使用或重新分发代码与文件前，请查看项目自己的仓库和发行说明。",
    },
    {
      id: "private-release-downloads",
      category: "projects",
      question: "为什么下载某些发行文件需要密码？",
      answer:
        "有些 Neverlabs 项目虽然会展示在项目作品集里，但仍被标记为私有。对于这些项目，下载发行文件需要项目的下载密码。选择资源时会先显示密码提示；密码正确后，约一分钟的短期浏览器会话可让您在同一项目中下载其他资源，而无需再次输入密码。若没有有效密码或活动会话，直接打开下载链接不会开始下载。如需访问或认为密码缺失，请通过下方联系方式联系 Neverlabs。",
      link: "email",
    },
    {
      id: "download-all-release-assets",
      category: "projects",
      question: "可以一次下载发行版本的所有资源吗？",
      answer:
        "可以。对于提供发行资源的项目，可使用不带文件名的发行下载路径，例如 /archive/projects/{project}/releases/latest/download/，将该版本的所有资源打包为一个 ZIP 文件。将 latest 替换为具体版本即可下载其他发行版本。对于私有项目，ZIP 准备前同样需要密码提示和短期会话。",
    },
    {
      id: "language-switch",
      category: "blog",
      question: "如何在英文和中文之间切换网站语言？",
      answer:
        "使用网站页眉中的语言切换按钮，选择 EN 或 中文。网站会在浏览器中记住这项功能偏好。您也可以使用 /en/ 和 /zh/ 语言路由。",
    },
    {
      id: "find-blog-post",
      category: "blog",
      question: "如何查找博客文章或浏览某个主题？",
      answer:
        "打开“博客”页面，使用搜索框查找文章标题或摘要中的关键词。您也可以使用页面提供的主题筛选和文章标签缩小范围。页面显示的文章取决于当前已发布的内容。",
    },
    {
      id: "privacy-and-cookies",
      category: "privacy",
      question: "浏览网站或下载发行文件时，Neverlabs 会收集个人数据或使用广告追踪 Cookie 吗？",
      answer:
        "浏览公开页面和下载公开发行文件无需注册账户。Neverlabs 不展示广告，也不使用第三方分析追踪器。托管和网络基础设施可能会为内容传送和安全处理有限的技术信息，例如请求日志。详情请参阅隐私政策。",
      link: "privacy",
    },
    {
      id: "using-and-sharing-releases",
      category: "privacy",
      question: "我可以使用或重新分发 Neverlabs 的发行文件吗？",
      answer:
        "请遵循具体项目或其代码仓库声明的许可协议。如果没有列出具体许可，服务条款仅允许个人使用、评估或学习；请勿假定可以重新分发或用于商业用途。",
      link: "terms",
    },
    {
      id: "report-a-bug",
      category: "contact",
      question: "如何报告 Neverlabs 应用或项目中的错误，或提供反馈？",
      answer:
        "请发送邮件至 neverlabs4@gmail.com，并说明项目名称、发行版本、预期结果与实际情况、重现步骤，以及您使用的浏览器和操作系统。我们没有面向公众的自动工单系统，因此请提供足够信息以便直接回复。",
      link: "email",
    },
    {
      id: "contact-creator",
      category: "contact",
      question: "如何联系 Neverlabs 创作者咨询一般问题或技术合作？",
      answer:
        "您可以发送邮件至 neverlabs4@gmail.com，或访问此处链接的 Neverlabs 官方 GitHub 主页。请简要说明您的问题或合作想法。",
      link: "github",
    },
  ],
};

export function HelpCenterPage({ language, onNavigate }: HelpCenterPageProps) {
  const copy = helpCopy[language];
  const faqItems = faqData[language];
  const categories = Object.keys(copy.categories) as HelpCategory[];
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState<TopicFilter>("all");
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const faqListRef = useRef<HTMLElement>(null);

  const filteredFaqs = useMemo(() => {
    const searchTerm = query.trim().toLocaleLowerCase();
    return faqItems.filter((faq) => {
      if (topic !== "all" && faq.category !== topic) return false;
      if (!searchTerm) return true;
      const searchableContent = [
        faq.question,
        faq.answer,
        copy.categories[faq.category].title,
      ].join(" ").toLocaleLowerCase();
      return searchableContent.includes(searchTerm);
    });
  }, [copy.categories, faqItems, query, topic]);

  const handleTopicSelect = (nextTopic: TopicFilter) => {
    setTopic(nextTopic);
    setOpenFaqId(null);
    faqListRef.current?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
      block: "start",
    });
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

  const getRelatedLink = (link: FaqLink, isOpen: boolean) => {
    const tabIndex = isOpen ? undefined : -1;
    if (link === "privacy" || link === "terms") {
      const label = link === "privacy" ? copy.privacy : copy.terms;
      return (
        <a
          href={`/${language}/${link}`}
          key={link}
          onClick={(event) => onNavigate(event, link)}
          tabIndex={tabIndex}
        >
          {label}
        </a>
      );
    }
    if (link === "email") {
      return (
        <a href={`mailto:${emailAddress}`} key={link} tabIndex={tabIndex}>
          {emailAddress}
        </a>
      );
    }
    return (
      <a href={githubUrl} key={link} rel="noreferrer" tabIndex={tabIndex} target="_blank">
        {copy.github}
      </a>
    );
  };

  return (
    <div className="help-center-page">
      <header className="help-center-hero">
        <h1>{copy.title}</h1>
        <p className="help-center-description">{copy.description}</p>
        <form
          className="help-search"
          onSubmit={(event) => event.preventDefault()}
          role="search"
        >
          <Search size={19} aria-hidden="true" />
          <label className="sr-only" htmlFor="help-search-input">
            {copy.searchLabel}
          </label>
          <input
            autoComplete="off"
            id="help-search-input"
            onChange={(event) => {
              setQuery(event.target.value);
              setOpenFaqId(null);
            }}
            placeholder={copy.searchPlaceholder}
            type="search"
            value={query}
          />
          {query && (
            <button
              aria-label={copy.clearSearch}
              className="help-search-clear"
              onClick={() => {
                setQuery("");
                setOpenFaqId(null);
              }}
              type="button"
            >
              <X size={17} aria-hidden="true" />
            </button>
          )}
        </form>
      </header>

      <section aria-labelledby="help-topics-heading" className="help-topics">
        <div className="help-topics-heading">
          <h2 id="help-topics-heading">{copy.onThisPage}</h2>
          <button
            aria-pressed={topic === "all"}
            className={topic === "all" ? "help-all-topics active" : "help-all-topics"}
            onClick={() => {
              setTopic("all");
              setOpenFaqId(null);
            }}
            type="button"
          >
            {copy.allTopics}
          </button>
        </div>
        <div className="help-topic-grid">
          {categories.map((category) => {
            const Icon = categoryIcons[category];
            const details = copy.categories[category];
            const count = faqItems.filter((item) => item.category === category).length;
            return (
              <button
                aria-pressed={topic === category}
                className={topic === category ? "help-topic-card active" : "help-topic-card"}
                key={category}
                onClick={() => handleTopicSelect(category)}
                type="button"
              >
                <span className="help-topic-icon"><Icon size={18} aria-hidden="true" /></span>
                <span className="help-topic-copy">
                  <strong>{details.title}</strong>
                  <span>{details.description}</span>
                  <small>{copy.questionCount(count)}</small>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section
        aria-labelledby="help-faq-heading"
        className="help-faq-section"
        ref={faqListRef}
      >
        <div className="help-faq-heading">
          <div>
            <p className="help-center-eyebrow">{copy.questions}</p>
            <h2 id="help-faq-heading">
              {topic === "all" ? copy.allTopics : copy.categories[topic].title}
            </h2>
          </div>
          <p aria-live="polite" className="help-result-count">
            {copy.questionCount(filteredFaqs.length)}
          </p>
        </div>

        {filteredFaqs.length ? (
          <div className="help-faq-list">
            {filteredFaqs.map((faq) => {
              const isOpen = openFaqId === faq.id;
              return (
                <article className="help-faq-item" key={faq.id}>
                  <button
                    aria-controls={`help-answer-${faq.id}`}
                    aria-expanded={isOpen}
                    className="help-faq-trigger"
                    onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                    type="button"
                  >
                    <span className="help-faq-question">
                      <small>{copy.categories[faq.category].title}</small>
                      <strong>{faq.question}</strong>
                    </span>
                    <ChevronDown
                      aria-hidden="true"
                      className={isOpen ? "help-faq-chevron open" : "help-faq-chevron"}
                      size={19}
                    />
                  </button>
                  <div
                    aria-hidden={!isOpen}
                    className={isOpen ? "help-faq-answer open" : "help-faq-answer"}
                    id={`help-answer-${faq.id}`}
                  >
                    <div className="help-faq-answer-inner">
                      <p>{faq.answer}</p>
                      {faq.link && (
                        <p className="help-faq-related">
                          {language === "en" ? "Learn more:" : "了解更多："}
                          {getRelatedLink(faq.link, isOpen)}
                        </p>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="help-empty-state">
            <CircleHelp size={25} aria-hidden="true" />
            <h3>{copy.noResultsTitle}</h3>
            <p>{copy.noResultsDescription}</p>
            <button
              onClick={() => {
                setQuery("");
                setTopic("all");
                setOpenFaqId(null);
              }}
              type="button"
            >
              {copy.resetFilters}
            </button>
          </div>
        )}
      </section>

      <section aria-labelledby="help-contact-heading" className="help-contact-card">
        <div className="help-contact-main">
          <p className="help-center-eyebrow">{copy.contactEyebrow}</p>
          <h2 id="help-contact-heading">{copy.contactTitle}</h2>
          <p>{copy.contactDescription}</p>
          <p className="help-report-guidance">{copy.reportGuidance}</p>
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
          <nav aria-label={copy.quickLinks} className="help-quick-links">
            <span>{copy.quickLinks}</span>
            <a href={`/${language}/privacy`} onClick={(event) => onNavigate(event, "privacy")}>
              {copy.privacy}
            </a>
            <a href={`/${language}/terms`} onClick={(event) => onNavigate(event, "terms")}>
              {copy.terms}
            </a>
            <a href={githubUrl} rel="noreferrer" target="_blank">{copy.github}</a>
          </nav>
        </div>
      </section>
    </div>
  );
}
