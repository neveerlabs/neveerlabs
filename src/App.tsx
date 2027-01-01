import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type SVGProps,
} from "react";
import { flushSync } from "react-dom";
import {
  ArrowUpRight,
  Github,
  Instagram,
  Linkedin,
  Mail,
  Send,
} from "lucide-react";
import type { Project } from "./types/projects";
import { projectSlug, releaseVersionPath } from "./utils/projectSlug";
import { plainMarkdownText } from "./utils/markdownText";
import { AdminPage } from "./pages/AdminPage";
import { SharesPage } from "./pages/SharesPage";
import { ErrorPage } from "./pages/ErrorPage";
import { BlogPage } from "./pages/BlogPage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { TermsPage } from "./pages/TermsPage";
import { HelpCenterPage } from "./pages/HelpCenterPage";
import {
  ProjectDetailPage,
  ProjectReleaseDetailPage,
  ProjectReleasesPage,
} from "./pages/ProjectDetailPage";

type Language = "en" | "zh";
type FooterProject = Pick<Project, "id" | "name" | "footer_pin_order">;
type Page =
  | "home"
  | "about"
  | "projects"
  | "project-detail"
  | "project-releases"
  | "blog"
  | "privacy"
  | "terms"
  | "help"
  | "shares"
  | "not-found";
type PageNavigationHandler = (
  event: MouseEvent<HTMLAnchorElement>,
  page: Page,
  projectName?: string,
  releaseVersion?: string,
) => void;

const languageStorageKey = "language";

const slideDirections = [
  {
    x: "102%",
    y: "0%",
    rotateX: "0deg",
    rotateY: "-8deg",
    origin: "100% 50%",
    shadow: "-32px 0 48px rgba(34, 36, 43, 0.24)",
  },
  {
    x: "-102%",
    y: "0%",
    rotateX: "0deg",
    rotateY: "8deg",
    origin: "0% 50%",
    shadow: "32px 0 48px rgba(34, 36, 43, 0.24)",
  },
  {
    x: "0%",
    y: "-102%",
    rotateX: "-8deg",
    rotateY: "0deg",
    origin: "50% 0%",
    shadow: "0 32px 48px rgba(34, 36, 43, 0.24)",
  },
  {
    x: "0%",
    y: "102%",
    rotateX: "8deg",
    rotateY: "0deg",
    origin: "50% 100%",
    shadow: "0 -32px 48px rgba(34, 36, 43, 0.24)",
  },
] as const;

function getLanguageFromPathname(pathname: string): Language | null {
  const firstPathSegment = pathname.split("/").filter(Boolean)[0];
  return firstPathSegment === "en" || firstPathSegment === "zh"
    ? firstPathSegment
    : null;
}

function getStoredLanguagePreference(): Language | null {
  try {
    const storedLanguage = window.localStorage.getItem(languageStorageKey);
    if (storedLanguage === "EN") return "en";
    if (storedLanguage === "ZH") return "zh";
  } catch (error) {
    console.error("Unable to read saved language preference:", error);
  }
  return null;
}

function saveLanguagePreference(language: Language): void {
  try {
    window.localStorage.setItem(
      languageStorageKey,
      language === "en" ? "EN" : "ZH",
    );
  } catch (error) {
    console.error("Unable to save language preference:", error);
  }
}

function getPageFromPathname(pathname: string): Page {
  const segments = pathname.split("/").filter(Boolean);
  const projectOffset = getLanguageFromPathname(pathname) ? 1 : 0;
  const pageSegment = segments[projectOffset];
  if (!pageSegment) return "home";
  if (pageSegment === "projects") {
    if (segments.length === projectOffset + 1) return "projects";
    if (segments.length === projectOffset + 2) return "project-detail";
    if (
      segments[projectOffset + 2] === "release" &&
      (segments.length === projectOffset + 3 ||
        segments.length === projectOffset + 4)
    ) {
      return "project-releases";
    }
    return "not-found";
  }
  if (pageSegment === "blog") {
    if (segments.length === projectOffset + 1 ||
      segments.length === projectOffset + 2) {
      return "blog";
    }
    return "not-found";
  }
  if (pageSegment === "shares") {
    return segments.length === projectOffset + 1 ? "shares" : "not-found";
  }
  if (segments.length !== projectOffset + 1) return "not-found";
  if (pageSegment === "404") return "not-found";
  return pageSegment === "about" ||
    pageSegment === "privacy" ||
    pageSegment === "terms" ||
    pageSegment === "help"
    ? pageSegment
    : "not-found";
}

function getBlogSlugFromPathname(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  const projectOffset = getLanguageFromPathname(pathname) ? 1 : 0;
  if (
    segments[projectOffset] !== "blog" ||
    segments.length !== projectOffset + 2
  ) return null;
  try {
    return decodeURIComponent(segments[projectOffset + 1]);
  } catch {
    return segments[projectOffset + 1];
  }
}

function getProjectNameFromPathname(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  const projectOffset = getLanguageFromPathname(pathname) ? 1 : 0;
  if (segments[projectOffset] !== "projects") return null;
  const slug = segments[projectOffset + 1];
  if (!slug) return null;
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
}

function getProjectReleaseVersionFromPathname(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  const hasLanguage = getLanguageFromPathname(pathname) !== null;
  const projectOffset = hasLanguage ? 1 : 0;
  if (
    segments[projectOffset] !== "projects" ||
    segments[projectOffset + 2] !== "release"
  ) return null;
  const version = segments[projectOffset + 3];
  if (!version) return hasLanguage ? null : "latest";
  try {
    return decodeURIComponent(version);
  } catch {
    return version;
  }
}

function getLocalizedPath(
  language: Language,
  page: Page,
  projectName?: string | null,
  releaseVersion?: string | null,
  blogSlug?: string | null,
): string {
  if (page === "home") return `/${language}/`;
  if (page === "not-found") return `/${language}/404`;
  if (page === "project-detail") {
    return `/${language}/projects/${encodeURIComponent(projectSlug(projectName ?? ""))}`;
  }
  if (page === "project-releases") {
    const releasesPath = `/${language}/projects/${encodeURIComponent(projectSlug(projectName ?? ""))}/release`;
    return releaseVersion
      ? `${releasesPath}/${releaseVersionPath(releaseVersion)}`
      : releasesPath;
  }
  if (page === "blog" && blogSlug) {
    return `/${language}/blog/${encodeURIComponent(blogSlug)}`;
  }
  return `/${language}/${page}`;
}

const copy = {
  en: {
    home: "Home",
    about: "About",
    projects: "Projects",
    blog: "Blog",
    getInTouch: "Get in touch",
    brandDescription: [
      "An independent personal brand.",
      "Exploring ideas, building software, and sharing technology for what comes next.",
    ],
    projectHeading: "Projects",
    moreProjects: "More...",
    footerProjectsError: "Unable to load projects",
    connect: "Connect",
  },
  zh: {
    home: "首页",
    about: "关于",
    projects: "项目",
    blog: "博客",
    getInTouch: "联系我",
    brandDescription: [
      "一个独立的个人品牌。",
      "探索想法、构建软件，并分享面向未来的技术。",
    ],
    projectHeading: "项目",
    moreProjects: "更多项目...",
    footerProjectsError: "无法加载项目",
    connect: "联系",
  },
} as const;

type HomePageCopy = {
  heroGreeting: string;
  heroNameFirst: string;
  heroNameLast: string;
  intro: string;
  recentReleases: string;
  releasesDescription: string;
  viewAllProjects: string;
  viewRelease: string;
  latestRelease: string;
  preRelease: string;
  noRecentReleases: string;
  releaseLoadError: string;
  loadingReleases: string;
  badge: {
    role: string;
    specialtyLabel: string;
    specialtyValue: string;
    locationLabel: string;
    locationValue: string;
    experienceLabel: string;
    experienceValue: string;
    statusLabel: string;
    statusValue: string;
  };
};

const homeCopy: Record<Language, HomePageCopy> = {
  en: {
    heroGreeting: "Hi, I'm",
    heroNameFirst: "Muhammad Syalman",
    heroNameLast: "Al Farizi",
    intro:
      "I explore ideas and engineer software through Neverlabs. I build web and mobile applications alongside practical tools that turn useful ideas into reality.",
    recentReleases: "Recent releases",
    releasesDescription: "The newest updates across projects.",
    viewAllProjects: "All projects",
    viewRelease: "View release",
    latestRelease: "Latest",
    preRelease: "Pre-release",
    noRecentReleases: "No releases have been published yet.",
    releaseLoadError: "Recent releases could not be loaded.",
    loadingReleases: "Loading recent releases",
    badge: {
      role: "Software & App Developer",
      specialtyLabel: "SPECIALTY",
      specialtyValue: "Web, Mobile & Tools",
      locationLabel: "LOCATION",
      locationValue: "Depok, Jawa Barat",
      experienceLabel: "EXPERIENCE",
      experienceValue: "Since 2023",
      statusLabel: "STATUS",
      statusValue: "Active",
    },
  },
  zh: {
    heroGreeting: "你好，我是",
    heroNameFirst: "Muhammad Syalman",
    heroNameLast: "Al Farizi",
    intro:
      "我通过 Neverlabs 探索想法并构建软件，专注于开发 Web 与移动应用程序以及实用的数字工具，把有价值的想法变成现实。",
    recentReleases: "近期发布",
    releasesDescription: "各项目最新的版本动态。",
    viewAllProjects: "查看所有项目",
    viewRelease: "查看版本",
    latestRelease: "最新",
    preRelease: "预发布",
    noRecentReleases: "目前还没有已发布的版本。",
    releaseLoadError: "暂时无法加载近期发布。",
    loadingReleases: "正在加载近期发布",
    badge: {
      role: "软件与应用开发者",
      specialtyLabel: "专业领域",
      specialtyValue: "Web、移动应用与工具",
      locationLabel: "所在地",
      locationValue: "Depok, Jawa Barat",
      experienceLabel: "经验",
      experienceValue: "自 2023 年起",
      statusLabel: "状态",
      statusValue: "活跃",
    },
  },
} as const;

const pageTitles: Record<Language, Record<Page, string>> = {
  en: {
    home: "neverlabs — personal brand",
    about: "About — neverlabs",
    projects: "Projects — neverlabs",
    "project-detail": "Project — neverlabs",
    "project-releases": "Project releases — neverlabs",
    blog: "Blog — neverlabs",
    privacy: "Privacy Policy — neverlabs",
    terms: "Terms of Service — neverlabs",
    help: "Help Center — neverlabs",
    shares: "Ephemeral File Share — neverlabs",
    "not-found": "Page not found — neverlabs",
  },
  zh: {
    home: "neverlabs — 个人品牌",
    about: "关于 — neverlabs",
    projects: "项目 — neverlabs",
    "project-detail": "项目 — neverlabs",
    "project-releases": "项目版本 — neverlabs",
    blog: "博客 — neverlabs",
    privacy: "隐私政策 — neverlabs",
    terms: "服务条款 — neverlabs",
    help: "帮助中心 — neverlabs",
    shares: "临时文件分享 — neverlabs",
    "not-found": "页面未找到 — neverlabs",
  },
};

type AboutPageCopy = {
  introduction: string;
  educationTitle: string;
  education: { institution: string; program: string; status: string }[];
  skillsTitle: string;
  skills: string[];
  contactTitle: string;
  contactDescription: string;
  messageFormTitle: string;
  nameLabel: string;
  namePlaceholder: string;
  emailLabel: string;
  emailPlaceholder: string;
  messageLabel: string;
  messagePlaceholder: string;
  sendMessage: string;
  sending: string;
  sendSuccess: string;
  sendFailed: (reason: string) => string;
};

const aboutCopy: Record<Language, AboutPageCopy> = {
  en: {
    introduction:
      "I’m Muhammad Syalman Al Farizi. Neverlabs is my personal brand, where I publish independent projects and share the work behind them.",
    educationTitle: "Education",
    education: [
      {
        institution: "Universitas Pamulang (UNPAM)",
        program: "Informatics Engineering",
        status: "Accepted — incoming 2027",
      },
      {
        institution: "SMK Bumi Riyadhutholibin",
        program: "Computer & Network Engineering",
        status: "Graduated in 2026",
      },
    ],
    skillsTitle: "Personal skills",
    skills: [
      "Adaptability",
      "Teamwork & Collaboration",
      "Problem Solving",
      "Leadership",
      "Communication",
      "Continuous Learning",
    ],
    contactTitle: "Contact",
    contactDescription:
      "For questions about my work or just to say hello, reach out through one of my official profiles.",
    messageFormTitle: "Send a message",
    nameLabel: "Name",
    namePlaceholder: "Your name",
    emailLabel: "Email",
    emailPlaceholder: "you@example.com",
    messageLabel: "Message",
    messagePlaceholder: "What would you like to say?",
    sendMessage: "Send message",
    sending: "Sending...",
    sendSuccess: "Thanks for reaching out. Your message has been sent.",
    sendFailed: (reason) =>
      `Your message could not be sent: ${reason}. Please try again or email me directly.`,
  },
  zh: {
    introduction:
      "我叫 Muhammad Syalman Al Farizi。Neverlabs 是我的个人品牌，用于发布独立项目并记录项目背后的实践过程。",
    educationTitle: "教育经历",
    education: [
      {
        institution: "帕穆朗大学（Universitas Pamulang，UNPAM）",
        program: "信息技术专业",
        status: "已通过入学选拔，预计2027年入学",
      },
      {
        institution: "布米·利雅杜托利宾职业高中（SMK Bumi Riyadhutholibin）",
        program: "计算机与网络工程专业",
        status: "2026年毕业",
      },
    ],
    skillsTitle: "个人能力",
    skills: [
      "适应能力",
      "团队合作",
      "解决问题",
      "领导力",
      "沟通能力",
      "持续学习",
    ],
    contactTitle: "联系与官方链接",
    contactDescription: "如有关于作品的问题，或想打个招呼，欢迎通过以下官方账号联系我。",
    messageFormTitle: "发送消息",
    nameLabel: "姓名",
    namePlaceholder: "请输入姓名",
    emailLabel: "邮箱",
    emailPlaceholder: "you@example.com",
    messageLabel: "留言",
    messagePlaceholder: "请输入您想说的内容",
    sendMessage: "发送消息",
    sending: "正在发送...",
    sendSuccess: "感谢联系，您的消息已发送。",
    sendFailed: (reason) => `消息发送失败：${reason}。请重试或直接给我发送邮件。`,
  },
};

const pageCopy: Record<
  Language,
  Record<
    "projects" | "blog" | "privacy" | "terms" | "help",
    { title: string; description: string[]; emptyState?: string }
  >
> = {
  en: {
    projects: {
      title: "Projects",
      description: [
        "A collection of projects and experiments connected to Neverlabs.",
        "Each one starts with an idea and grows through making.",
      ],
    },
    blog: {
      title: "Notes from Neverlabs",
      description: ["This section is still under development."],
    },
    privacy: {
      title: "Privacy Policy",
      description: [
        "Learn what information Neverlabs processes, how it is used, and the choices available to you.",
      ],
    },
    terms: {
      title: "Terms of Service",
      description: [
        "Read the terms for using the Neverlabs website, project releases, and public resources.",
      ],
    },
    help: {
      title: "Help Center",
      description: [
        "Find answers about Neverlabs projects, releases, privacy, and getting in touch.",
      ],
    },
  },
  zh: {
    projects: {
      title: "项目",
      description: [
        "这里展示与 Neverlabs 相关的项目和实验。",
        "每个作品都从一个想法开始，并在实践中逐步成长。",
      ],
    },
    blog: {
      title: "Neverlabs 笔记",
      description: ["此部分仍在开发中。"],
    },
    privacy: {
      title: "隐私政策",
      description: [
        "了解 Neverlabs 会处理哪些信息、如何使用这些信息，以及您可以作出的选择。",
      ],
    },
    terms: {
      title: "服务条款",
      description: [
        "了解使用 Neverlabs 网站、项目发行文件和公开资源时适用的条款。",
      ],
    },
    help: {
      title: "帮助中心",
      description: [
        "查找有关 Neverlabs 项目、发行文件、隐私和联系方式的解答。",
      ],
    },
  },
};

const githubProfile = "https://github.com/neveerlabs/";
const emailAddress = "mailto:neverlabs4@gmail.com";
type ContactIconProps = SVGProps<SVGSVGElement> & { size?: number | string };

function ThreadsIcon({ size = 24, ...props }: ContactIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      {...props}
    >
      <path d="M18.263 11.097c-.03-3.486-1.92-5.586-5.111-5.586-2.13 0-3.922.963-4.863 2.499l2.062 1.438c.535-.843 1.272-1.543 2.628-1.543 1.528 0 2.318.85 2.544 2.431a15 15 0 0 0-2.236-.173c-4.125 0-6.068 1.867-6.068 4.336s1.943 3.99 4.804 3.99c3.139 0 5.013-2.115 5.781-4.735.798.361 1.348 1.204 1.348 2.47 0 3.387-3.907 5.232-7.22 5.232-4.885 0-8.077-3.207-8.077-8.424 0-6.392 4.223-10.487 9.9-10.487 3.808 0 5.69 1.671 6.97 3.914l2.108-1.475C21.44 2.078 18.331 0 13.663 0 6.227 0 1.168 5.277 1.168 12.934c0 7 4.953 11.066 10.856 11.066 4.878 0 9.809-2.846 9.809-7.716 0-2.545-1.46-4.231-3.569-5.187m-6.33 4.855c-1.077 0-2.026-.512-2.026-1.453 0-1.483 1.822-1.934 3.606-1.934.678 0 1.34.045 1.927.173-.422 1.927-1.671 3.215-3.508 3.214Z" />
    </svg>
  );
}

const contacts = [
  {
    label: "Email",
    href: emailAddress,
    Icon: Mail,
  },
  {
    label: "Threads",
    href: "https://www.threads.com/@neveerlabs",
    Icon: ThreadsIcon,
  },
  {
    label: "Instagram",
    href: "https://www.instagram.com/neveerlabs/",
    Icon: Instagram,
  },
  {
    label: "LinkedIn",
    href: "https://www.linkedin.com/in/neverlabs/",
    Icon: Linkedin,
  },
  {
    label: "GitHub",
    href: githubProfile,
    Icon: Github,
  },
];

function Brand({ href }: { href: string }) {
  return (
    <a className="brand" href={href} aria-label="neverlabs home">
      <img className="brand-logo" src="/images/logo.png" alt="neverlabs" />
    </a>
  );
}

const deviconUrl = (icon: string) =>
  `https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/${icon}/${icon}-original.svg`;

const techStack = [
  { name: "HTML5", icon: "html5" },
  { name: "CSS3", icon: "css3" },
  { name: "JavaScript", icon: "javascript" },
  { name: "TypeScript", icon: "typescript" },
  { name: "React", icon: "react" },
  { name: "Next.js", icon: "nextjs" },
  { name: "Vite", icon: "vitejs" },
  { name: "Tailwind CSS", icon: "tailwindcss" },
  { name: "Flutter", icon: "flutter" },
  { name: "Node.js", icon: "nodejs" },
  { name: "Express.js", icon: "express" },
  { name: "Python", icon: "python" },
  { name: "aiogram", icon: "python" },
  { name: "Gemini API", icon: "google" },
  { name: "Supabase", icon: "supabase" },
  { name: "PostgreSQL", icon: "postgresql" },
  { name: "MySQL", icon: "mysql" },
  { name: "SQLite", icon: "sqlite" },
  { name: "Three.js", icon: "threejs" },
  { name: "Linux", icon: "linux" },
] as const;

function TechMarquee({ language }: { language: Language }) {
  return (
    <section
      aria-label={language === "en" ? "Technology stack" : "技术栈"}
      className="relative z-10 mt-8 w-full overflow-hidden py-5 md:mt-10 md:py-6"
    >
      <h2 className="sr-only">
        {language === "en" ? "Languages and tools" : "编程语言与工具"}
      </h2>
      <div className="relative flex w-full items-center overflow-hidden">
        <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-20 bg-gradient-to-r from-[#faf9f8] to-transparent md:w-32" />
        <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-20 bg-gradient-to-l from-[#faf9f8] to-transparent md:w-32" />
        <div className="tech-marquee-track flex w-max items-center whitespace-nowrap py-1 hover:[animation-play-state:paused]">
          {[0, 1].map((copy) => (
            <div
              aria-hidden={copy === 1}
              className="flex shrink-0 items-center gap-3 px-3"
              key={copy}
            >
              {techStack.map((technology) => (
                <span
                  className="inline-flex shrink-0 cursor-default items-center gap-3 rounded-full border border-[#e6e5e3] bg-white px-4 py-2 text-xs font-medium text-[#22242b] shadow-[0_2px_8px_rgba(34,36,43,0.04)] transition-transform hover:scale-105 md:text-sm"
                  key={technology.name}
                >
                  <img
                    alt=""
                    aria-hidden="true"
                    className="h-5 w-5 object-contain"
                    decoding="async"
                    loading="lazy"
                    src={deviconUrl(technology.icon)}
                  />
                  <span className="tracking-wide">{technology.name}</span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function LanyardCard({ language }: { language: Language }) {
  const text = homeCopy[language].badge;
  const svgId = useId().replace(/:/g, "");
  const metadata = [
    [text.specialtyLabel, text.specialtyValue],
    [text.locationLabel, text.locationValue],
    [text.experienceLabel, text.experienceValue],
    [text.statusLabel, text.statusValue],
  ];

  return (
    <div className="relative mx-auto w-full max-w-[360px] pt-[34px]">
      <div className="relative mx-auto block w-[min(310px,calc(100vw-32px))] cursor-default select-none sm:w-[340px]">
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-[-34px] z-30 h-[44px] w-12 -translate-x-1/2 overflow-visible"
          fill="none"
          viewBox="0 0 48 44"
        >
          <defs>
            <linearGradient id={`${svgId}-stub`} x1="18" x2="30" y1="0" y2="14">
              <stop stopColor="#09090b" />
              <stop offset="0.45" stopColor="#3f3f46" />
              <stop offset="1" stopColor="#18181b" />
            </linearGradient>
            <linearGradient id={`${svgId}-steel`} x1="13" x2="35" y1="12" y2="22">
              <stop stopColor="#71717a" />
              <stop offset="0.45" stopColor="#3f3f46" />
              <stop offset="1" stopColor="#18181b" />
            </linearGradient>
            <linearGradient id={`${svgId}-hook`} x1="20" x2="29" y1="22" y2="39">
              <stop stopColor="#71717a" />
              <stop offset="0.45" stopColor="#27272a" />
              <stop offset="0.75" stopColor="#52525b" />
              <stop offset="1" stopColor="#18181b" />
            </linearGradient>
          </defs>
          <rect
            x="18"
            y="0"
            width="12"
            height="14"
            rx="2"
            fill={`url(#${svgId}-stub)`}
            stroke="#09090b"
            strokeWidth="0.8"
          />
          <path d="M20 2v10m2-10v10m4-10v10" stroke="#a1a1aa" strokeOpacity="0.22" strokeWidth="0.6" />
          <rect
            x="13"
            y="12"
            width="22"
            height="10"
            rx="2.5"
            fill={`url(#${svgId}-steel)`}
            stroke="#18181b"
            strokeWidth="0.8"
          />
          <path d="M15 14h18" stroke="#d4d4d8" strokeOpacity="0.35" strokeWidth="0.7" />
          <circle cx="18" cy="17" r="1.25" fill="#d4d4d8" stroke="#18181b" strokeWidth="0.5" />
          <circle cx="30" cy="17" r="1.25" fill="#71717a" stroke="#09090b" strokeWidth="0.5" />
          <path
            d="M21 22v2c0 1.8 1.3 3.2 3 3.2s3-1.4 3-3.2v-2"
            stroke={`url(#${svgId}-steel)`}
            strokeLinecap="round"
            strokeWidth="2.5"
          />
          <path
            d="M21.5 25.5v6.8c0 3.8 1.1 6.7 2.5 6.7s2.5-2.9 2.5-6.7v-4.1c0-2-1-3.2-2.5-3.2s-2.5 1.2-2.5 3.2v2"
            stroke={`url(#${svgId}-hook)`}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="3"
          />
          <path d="M27.5 28.5 24.5 31" stroke="#a1a1aa" strokeLinecap="round" strokeWidth="0.8" />
        </svg>

        <div className="relative h-[430px] w-full overflow-hidden rounded-[24px] border border-[#e6e5e3] bg-white shadow-[0_20px_50px_rgba(34,36,43,0.10)]">
          <div className="relative h-[118px]">
            <div aria-hidden="true" className="id-card-cover absolute inset-0">
              <svg
                className="id-card-dot-field"
                preserveAspectRatio="none"
                viewBox="0 0 340 118"
              >
                {Array.from({ length: 8 }, (_, row) =>
                  Array.from({ length: 25 }, (_, column) => (
                    <circle
                      className="id-card-dot"
                      cx={6 + column * 13.7}
                      cy={5 + row * 15.4}
                      key={`${row}-${column}`}
                      r="1.7"
                      style={{
                        animationDelay: `${column * 0.16}s`,
                      }}
                    />
                  )),
                )}
              </svg>
              <span
                aria-hidden="true"
                className="absolute left-1/2 top-1.5 z-20 h-1.5 w-9 -translate-x-1/2 rounded-full bg-[#18181b]"
              />
            </div>
            <img
              alt="Muhammad Syalman Al Farizi"
              className="absolute -bottom-[38px] left-1/2 z-20 h-[76px] w-[76px] shrink-0 -translate-x-1/2 rounded-full border-[3px] border-white object-cover shadow-md"
              src="/images/profile-avatar.png"
            />
          </div>

          <div className="px-5 pb-4 pt-[48px] text-center">
            <p className="text-[15px] font-extrabold leading-tight tracking-tight text-[#18181b]">
              M. Syalman Al Farizi
            </p>
            <p className="mt-1 inline-block rounded-full border border-[#d4d4d8] bg-white px-3.5 py-0.5 text-[11px] font-semibold text-[#18181b]">
              {text.role}
            </p>
            <div className="mt-3 border-t-[1.5px] border-[#18181b]" />

            <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-[#e4e4e7] p-3.5 text-left">
              {metadata.map(([label, value]) => (
                <div key={label}>
                  <p className="text-[8px] font-semibold tracking-[0.1em] text-[#9a9ba0]">
                    {label}
                  </p>
                  <p className="mt-1 flex items-center gap-1 text-[10px] font-medium text-[#22242b]">
                    {label === text.statusLabel && (
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 rounded-full bg-[#10b981]"
                      />
                    )}
                    {value}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-3 flex h-7 w-full items-end justify-center gap-[2.5px] rounded-lg border border-[#e4e4e7] bg-white/90 px-3 py-0.5">
              {Array.from({ length: 36 }, (_, index) => (
                <span
                  key={index}
                  aria-hidden="true"
                  className="shrink-0 rounded-[1px] bg-[#18181b]"
                  style={{
                    width: index % 4 === 0 ? "3.5px" : index % 2 === 0 ? "2px" : "1px",
                    height: `${50 + Math.sin(index * 1.4) * 45}%`,
                  }}
                />
              ))}
            </div>

            <div className="mt-2 flex items-center justify-between text-[9px] font-semibold tracking-[0.08em]">
              <span className="text-[#18181b]">SR-89240-PRO</span>
              <span className="text-[#9a9ba0]">LIGHTSWIND UI</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AuroraName({ text }: { text: string }) {
  return (
    <span className="home-aurora-text block w-fit select-none">
      <span className="home-aurora-base">{text}</span>
      <span aria-hidden="true" className="home-aurora-overlay">
        {text}
      </span>
    </span>
  );
}

function getRecentProjectReleases(projects: Project[]) {
  const seenProjects = new Set<string>();

  return projects
    .filter((project) =>
      project.visibility === "public" || project.visibility === "private",
    )
    .flatMap((project) =>
      project.changelogs
        .map((changelog) => ({
          project,
          changelog,
          releasedAt: new Date(changelog.released_at).getTime(),
        })),
    )
    .filter((release) => Number.isFinite(release.releasedAt))
    .sort((first, second) => second.releasedAt - first.releasedAt)
    .filter(({ project }) => {
      if (seenProjects.has(project.id)) return false;
      seenProjects.add(project.id);
      return true;
    })
    .slice(0, 3);
}

function HomePage({
  language,
  onNavigate,
  projects,
  projectsLoading,
  projectsError,
}: {
  language: Language;
  onNavigate: PageNavigationHandler;
  projects: Project[];
  projectsLoading: boolean;
  projectsError: string | null;
}) {
  const text = homeCopy[language];
  const projectsHref = getLocalizedPath(language, "projects");
  const recentReleases = getRecentProjectReleases(projects);
  const dateLocale = language === "zh" ? "zh-CN" : "en-US";

  return (
    <div>
      <div className="home-hero-canvas relative left-1/2 right-1/2 -ml-[50vw] -mr-[50vw] w-screen">
        <div className="relative z-10 mx-auto w-full max-w-[1260px] px-2 pt-0 pb-2 md:px-4">
          <section
            aria-labelledby="home-title"
            className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[1fr_340px] lg:gap-7"
          >
            <div className="mt-6 md:mt-10">
              <h1
                className="text-[30px] font-extrabold leading-[1.08] tracking-[-0.03em] sm:text-[46px] md:text-[64px]"
                id="home-title"
              >
                <span className="block text-[#18181b]">{text.heroGreeting}</span>
                <AuroraName text={text.heroNameFirst} />
                <AuroraName text={text.heroNameLast} />
              </h1>
              <p className="mt-5 max-w-[520px] text-[15px] leading-[1.68] text-[#6d6e73] md:text-[17px]">
                {text.intro}
              </p>
              <nav
                aria-label={language === "en" ? "Contact links" : "联系方式"}
                className="social-links home-social-links mt-6 flex items-center gap-5"
              >
                {contacts.map(({ label, href, Icon }) => (
                  <a
                    href={href}
                    key={label}
                    aria-label={label}
                    title={label}
                    target={href.startsWith("https://") ? "_blank" : undefined}
                    rel={href.startsWith("https://") ? "noreferrer" : undefined}
                  >
                    <Icon size={20} strokeWidth={1.8} />
                  </a>
                ))}
              </nav>
            </div>

            <div className="flex justify-center lg:justify-end">
              <LanyardCard language={language} />
            </div>
          </section>
        </div>
        <TechMarquee language={language} />
      </div>

      <div className="home-content-frame">
        <section
          aria-labelledby="home-releases-title"
          aria-busy={projectsLoading}
          className="home-releases-section"
        >
          <div className="home-releases-heading">
            <div>
              <h2 id="home-releases-title">{text.recentReleases}</h2>
              <p className="home-releases-intro">{text.releasesDescription}</p>
            </div>
            <a
              className="home-releases-all"
              href={projectsHref}
              onClick={(event) => onNavigate(event, "projects")}
            >
              {text.viewAllProjects}
              <ArrowUpRight size={16} strokeWidth={1.7} />
            </a>
          </div>

          {projectsLoading ? (
            <div
              aria-label={text.loadingReleases}
              className="home-releases-loading"
              role="status"
            >
              {Array.from({ length: 3 }, (_, index) => (
                <div className="home-release-skeleton" key={index}>
                  <span />
                  <span />
                </div>
              ))}
            </div>
          ) : projectsError ? (
            <p className="home-releases-message" role="status">
              {text.releaseLoadError}
            </p>
          ) : recentReleases.length > 0 ? (
            <ol className="home-release-list">
              {recentReleases.map(({ project, changelog }) => {
                const releaseHref = getLocalizedPath(
                  language,
                  "project-releases",
                  project.name,
                  changelog.version,
                );
                const summary =
                  plainMarkdownText(changelog.description[language]) ||
                  changelog.title ||
                  project.description[language];
                const versionLabel = changelog.version
                  .toLowerCase()
                  .startsWith("v")
                  ? changelog.version
                  : `v${changelog.version}`;
                const statusLabel =
                  changelog.release === "latest"
                    ? text.latestRelease
                    : changelog.release === "pre-release"
                      ? text.preRelease
                      : null;

                return (
                  <li className="home-release-row" key={project.id}>
                    <span aria-hidden="true" className="home-release-marker" />
                    <a
                      aria-label={`${project.name}, ${versionLabel}, ${text.viewRelease}`}
                      className="home-release-main-link"
                      href={releaseHref}
                      onClick={(event) =>
                        onNavigate(
                          event,
                          "project-releases",
                          project.name,
                          changelog.version,
                        )
                      }
                    >
                      <div className="home-release-main">
                        <h3>{project.name}</h3>
                        <div className="home-release-meta">
                          {statusLabel && (
                            <span
                              className={`home-release-status home-release-status--${changelog.release}`}
                            >
                              {statusLabel}
                            </span>
                          )}
                          <span className="home-release-version">{versionLabel}</span>
                          <span aria-hidden="true" className="home-release-separator">·</span>
                          <time dateTime={changelog.released_at}>
                            {new Intl.DateTimeFormat(dateLocale, {
                              year: "numeric",
                              month: "short",
                              day: "numeric",
                            }).format(new Date(changelog.released_at))}
                          </time>
                        </div>
                        <p>{summary}</p>
                      </div>
                    </a>
                    <a
                      className="home-release-link"
                      href={releaseHref}
                      onClick={(event) =>
                        onNavigate(
                          event,
                          "project-releases",
                          project.name,
                          changelog.version,
                        )
                      }
                    >
                      {text.viewRelease}
                      <ArrowUpRight size={16} strokeWidth={1.7} />
                    </a>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="home-releases-message">{text.noRecentReleases}</p>
          )}
        </section>
      </div>
    </div>
  );
}

function AboutPage({
  language,
}: { language: Language }) {
  const text = aboutCopy[language];
  const [isSending, setIsSending] = useState(false);
  const [formFeedback, setFormFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const contacts = [
    { label: "GitHub", href: "https://github.com/neveerlabs", Icon: Github },
    { label: "LinkedIn", href: "https://www.linkedin.com/in/neverlabs/", Icon: Linkedin },
    { label: "Instagram", href: "https://instagram.com/neveerlabs", Icon: Instagram },
    { label: "Telegram", href: "https://t.me/Neverlabs", Icon: Send },
  ];

  const handleMessageSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormFeedback(null);

    const form = event.currentTarget;
    setIsSending(true);
    try {
      const response = await fetch("https://formsubmit.co/ajax/neverlabs4@gmail.com", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new FormData(form),
      });

      let result: unknown;
      try {
        result = await response.json();
      } catch {
        throw new Error(`FormSubmit returned an invalid response (HTTP ${response.status}).`);
      }

      const responseData =
        typeof result === "object" && result !== null ? result : null;
      const success =
        responseData &&
        "success" in responseData &&
        (responseData.success === true || responseData.success === "true");
      if (!response.ok || !success) {
        const detail =
          responseData &&
          "message" in responseData &&
          typeof responseData.message === "string"
            ? responseData.message.trim().slice(0, 200)
            : "";
        throw new Error(
          detail || `FormSubmit returned HTTP ${response.status}.`,
        );
      }

      form.reset();
      setFormFeedback({ type: "success", message: text.sendSuccess });
    } catch (error) {
      console.error("Contact form submission failed:", error);
      const reason = error instanceof Error ? error.message : String(error);
      setFormFeedback({ type: "error", message: text.sendFailed(reason) });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="about-page">
      <header className="about-header">
        <img
          alt="Muhammad Syalman Al Farizi"
          className="about-profile-photo"
          height="112"
          src="/images/profile.png"
          width="112"
        />
        <p>{text.introduction}</p>
      </header>

      <div className="about-card-grid">
        <section
          aria-labelledby="about-education-title"
          className="about-card"
        >
          <h2 id="about-education-title">{text.educationTitle}</h2>
          <ul className="about-education-list">
            {text.education.map((item) => (
              <li key={item.institution}>
                <strong>{item.institution}</strong>
                <span>{item.program}</span>
                <small>{item.status}</small>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="about-skills-title" className="about-card">
          <h2 id="about-skills-title">{text.skillsTitle}</h2>
          <ul className="about-skill-list">
            {text.skills.map((skill) => <li key={skill}>{skill}</li>)}
          </ul>
        </section>
      </div>

      <section
        aria-labelledby="about-contact-title"
        className="about-contact-card"
      >
        <div className="about-contact-main">
          <h2 id="about-contact-title">{text.contactTitle}</h2>
          <p>{text.contactDescription}</p>
          <nav aria-label={text.contactTitle} className="about-social-links">
            {contacts.map(({ label, href, Icon }) => (
              <a href={href} key={label} rel="noreferrer" target="_blank">
                <Icon aria-hidden="true" size={16} />
                {label}
              </a>
            ))}
          </nav>
        </div>

        <form
          action="https://formsubmit.co/ajax/neverlabs4@gmail.com"
          className="about-message-form"
          method="POST"
          onSubmit={handleMessageSubmit}
        >
          <h3>{text.messageFormTitle}</h3>
          <input
            name="_subject"
            type="hidden"
            value="New message from Neverlabs About Page"
          />
          <input name="_template" type="hidden" value="table" />
          <input
            aria-hidden="true"
            autoComplete="off"
            className="about-form-honeypot"
            name="_honey"
            tabIndex={-1}
            type="text"
          />
          <div className="about-form-field">
            <label htmlFor="about-message-name">{text.nameLabel}</label>
            <input
              autoComplete="name"
              id="about-message-name"
              name="name"
              minLength={2}
              placeholder={text.namePlaceholder}
              required
              type="text"
            />
          </div>
          <div className="about-form-field">
            <label htmlFor="about-message-email">{text.emailLabel}</label>
            <input
              autoComplete="email"
              id="about-message-email"
              name="email"
              placeholder={text.emailPlaceholder}
              required
              type="email"
            />
          </div>
          <div className="about-form-field">
            <label htmlFor="about-message-content">{text.messageLabel}</label>
            <textarea
              id="about-message-content"
              name="message"
              placeholder={text.messagePlaceholder}
              required
              rows={4}
            />
          </div>
          <button
            className="about-message-submit"
            disabled={isSending}
            type="submit"
          >
            {isSending ? text.sending : text.sendMessage}
          </button>
          <p
            aria-live="polite"
            className={`about-form-feedback${formFeedback ? ` ${formFeedback.type}` : ""}`}
            role={formFeedback?.type === "error" ? "alert" : "status"}
          >
            {formFeedback?.message ?? ""}
          </p>
        </form>
      </section>
    </div>
  );
}

function PageSections({
  language,
  page,
  onNavigate,
  project,
  projects,
  projectsLoading,
  projectsError,
  releaseVersion,
  blogSlug,
  onProjectNavigate,
  onProjectBack,
  onReleasesBack,
  onProjectsBack,
  onBlogNavigate,
  onBlogBack,
}: {
  language: Language;
  page: Page;
  onNavigate: PageNavigationHandler;
  project: Project | null;
  projects: Project[];
  projectsLoading: boolean;
  projectsError: string | null;
  releaseVersion: string | null;
  blogSlug: string | null;
  onProjectNavigate: (name: string) => void;
  onProjectBack: () => void;
  onReleasesBack: () => void;
  onProjectsBack: () => void;
  onBlogNavigate: (slug: string) => void;
  onBlogBack: () => void;
}) {
  const isProjectContentPage =
    page === "projects" ||
    page === "project-detail" ||
    page === "project-releases";

  if (page === "not-found" || (isProjectContentPage && projectsError)) {
    const kind = page === "not-found" || projectsError === "not-found"
      ? "not-found"
      : "load-failed";
    return (
      <ErrorPage
        kind={kind}
        language={language}
      />
    );
  }

  if (page === "about") {
    return <AboutPage language={language} />;
  }

  if (page === "home") {
    return (
      <HomePage
        language={language}
        onNavigate={onNavigate}
        projects={projects}
        projectsLoading={projectsLoading}
        projectsError={projectsError}
      />
    );
  }

  if (page === "projects") {
    if (projectsLoading) {
      return (
        <div aria-hidden="true" className="min-h-[50vh]" />
      );
    }
    return (
      <ProjectsPage
        language={language}
        onNavigate={onProjectNavigate}
        projects={projects}
      />
    );
  }

  if (page === "project-detail") {
    return (
      <ProjectDetailPage
        error={projectsError}
        language={language}
        loading={projectsLoading}
        onNavigate={onProjectNavigate}
        onBack={onProjectsBack}
        project={project}
        projects={projects}
      />
    );
  }

  if (page === "project-releases") {
    if (releaseVersion) {
      return (
        <ProjectReleaseDetailPage
          error={projectsError}
          language={language}
          loading={projectsLoading}
          onBackToProject={onProjectBack}
          onBackToReleases={onReleasesBack}
          project={project}
          releaseVersion={releaseVersion}
        />
      );
    }
    return (
      <ProjectReleasesPage
        error={projectsError}
        language={language}
        loading={projectsLoading}
        onBackToProject={onProjectBack}
        onProjectsBack={onProjectsBack}
        project={project}
        releaseVersion={releaseVersion}
      />
    );
  }

  if (page === "blog") {
    return (
      <BlogPage
        language={language}
        slug={blogSlug}
        onNavigate={onBlogNavigate}
        onBack={onBlogBack}
      />
    );
  }

  if (page === "privacy") {
    return <PrivacyPage language={language} onNavigate={onNavigate} />;
  }

  if (page === "terms") {
    return <TermsPage language={language} onNavigate={onNavigate} />;
  }

  if (page === "help") {
    return <HelpCenterPage language={language} onNavigate={onNavigate} />;
  }

  if (page === "shares") {
    return <SharesPage language={language} />;
  }

  return null;
}

function PortfolioApp() {
  const [language, setLanguage] = useState<Language>(
    () =>
      getLanguageFromPathname(window.location.pathname) ??
      getStoredLanguagePreference() ??
      "en",
  );
  const [currentPage, setCurrentPage] = useState<Page>(
    () => getPageFromPathname(window.location.pathname),
  );
  const [projectName, setProjectName] = useState<string | null>(
    () => getProjectNameFromPathname(window.location.pathname),
  );
  const [releaseVersion, setReleaseVersion] = useState<string | null>(
    () => getProjectReleaseVersionFromPathname(window.location.pathname),
  );
  const [blogSlug, setBlogSlug] = useState<string | null>(
    () => getBlogSlugFromPathname(window.location.pathname),
  );
  const [projects, setProjects] = useState<Project[]>([]);
  const [footerProjects, setFooterProjects] = useState<FooterProject[]>([]);
  const [footerProjectsError, setFooterProjectsError] = useState(false);
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  const lastSlideDirection = useRef<number | null>(null);
  const routeRef = useRef({
    language,
    page: currentPage,
    projectName,
    releaseVersion,
    blogSlug,
  });
  const hasLoadedProjects = useRef(false);
  const text = copy[language];
  const isChinese = language === "zh";

  useEffect(() => {
    saveLanguagePreference(language);
  }, [language]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/projects?footer=pinned", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Pinned projects API returned ${response.status}.`);
        }
        const data = (await response.json()) as FooterProject[];
        if (!Array.isArray(data)) {
          throw new Error("Pinned projects API returned an invalid response.");
        }
        setFooterProjects(data);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.error("Unable to load pinned projects:", error);
        setFooterProjectsError(true);
      });

    return () => controller.abort();
  }, []);

  useEffect(() => {
    const isProjectPage =
      currentPage === "project-detail" || currentPage === "project-releases";
    const isProjectsSection = currentPage === "projects" || isProjectPage;
    const errorKind = currentPage === "not-found"
      ? "not-found"
      : isProjectsSection && projectsError
        ? projectsError === "not-found"
          ? "not-found"
          : "load-failed"
        : null;
    const title =
      errorKind
        ? errorKind === "not-found"
          ? language === "en"
            ? "Page not found — neverlabs"
            : "页面未找到 — neverlabs"
          : language === "en"
            ? "Something went wrong — neverlabs"
            : "出了点问题 — neverlabs"
        : isProjectPage && selectedProject
        ? currentPage === "project-releases"
          ? `${selectedProject.name} — ${releaseVersion ? `${releaseVersion} — ` : ""}${language === "en" ? "Releases" : "版本"} — neverlabs`
          : `neverlabs - ${selectedProject.name}`
        : pageTitles[language][currentPage];
    const description =
      errorKind
        ? errorKind === "not-found"
          ? language === "en"
            ? "The page you’re looking for doesn’t exist or may have moved."
            : "你访问的页面不存在，或可能已移动。"
          : language === "en"
            ? "We couldn’t load this page. Please try again."
            : "页面暂时无法加载，请重试。"
        : currentPage === "home"
          ? language === "en"
            ? "Muhammad Syalman Al Farizi — exploring ideas and engineering software, web & mobile applications, and practical tools through Neverlabs."
            : homeCopy.zh.intro
          : currentPage === "about"
              ? aboutCopy[language].introduction
            : currentPage === "projects" || isProjectPage
              ? language === "en"
                ? "Explore projects and software experiments by Neverlabs."
                : "探索 Neverlabs 的项目与软件实验。"
              : currentPage === "blog"
                ? language === "en"
                  ? "Ideas, experiments, and notes on building useful software."
                  : "关于构建实用软件的想法、实验与记录。"
                : currentPage === "privacy" || currentPage === "terms" ||
                    currentPage === "help"
                  ? pageCopy[language][currentPage].description.join(" ")
                  : "";
    const canonicalPath = getLocalizedPath(
      language,
      currentPage,
      projectName,
      releaseVersion,
      blogSlug,
    );
    const canonicalUrl = `${window.location.origin}${canonicalPath}`;
    const websiteTitle = "neverlabs — personal brand";
    const websiteDescription =
      language === "en"
        ? "Muhammad Syalman Al Farizi — exploring ideas and engineering software, web & mobile applications, and practical tools through Neverlabs."
        : homeCopy.zh.intro;
    const metadataTitle = isProjectsSection ? websiteTitle : title;
    const metadataDescription = isProjectsSection ? websiteDescription : description;
    const metadataUrl = isProjectsSection
      ? `${window.location.origin}/`
      : canonicalUrl;
    const imageUrl = `${window.location.origin}/images/og-preview.png`;

    document.title = title;
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";

    const canonicalLink =
      document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonicalLink) {
      throw new Error("Missing required canonical link element.");
    }
    canonicalLink.href = canonicalUrl;

    const metaContent: Record<string, string> = {
      'meta[name="description"]': metadataDescription,
      'meta[property="og:url"]': metadataUrl,
      'meta[property="og:title"]': metadataTitle,
      'meta[property="og:description"]': metadataDescription,
      'meta[property="og:image"]': imageUrl,
      'meta[property="og:image:secure_url"]': imageUrl,
      'meta[name="twitter:title"]': metadataTitle,
      'meta[name="twitter:description"]': metadataDescription,
      'meta[name="twitter:image"]': imageUrl,
    };

    for (const [selector, content] of Object.entries(metaContent)) {
      const meta = document.querySelector<HTMLMetaElement>(selector);
      if (!meta) {
        throw new Error(`Missing required metadata element: ${selector}`);
      }
      meta.content = content;
    }
  }, [
    language,
    currentPage,
    projectName,
    releaseVersion,
    blogSlug,
    selectedProject,
    projectsError,
  ]);

  useEffect(() => {
    const isProjectDetailPage =
      currentPage === "project-detail" || currentPage === "project-releases";
    const isProjectListPage = currentPage === "home" || currentPage === "projects";
    if (!isProjectListPage && !isProjectDetailPage) {
      setProjectsLoading(false);
      setProjectsError(null);
      return;
    }

    if (isProjectListPage && hasLoadedProjects.current) {
      setProjectsLoading(false);
      setProjectsError(null);
      return;
    }

    const controller = new AbortController();
    const endpoint =
      isProjectDetailPage
        ? `/api/projects?name=${encodeURIComponent(projectName ?? "")}`
        : "/api/projects";

    setProjectsLoading(true);
    setProjectsError(null);
    if (isProjectDetailPage) setSelectedProject(null);
    void fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 404 && isProjectDetailPage) {
          setSelectedProject(null);
          setProjectsError("not-found");
          return;
        }
        if (!response.ok) {
          throw new Error(`Projects API returned ${response.status}.`);
        }
        const data = (await response.json()) as Project | Project[];
        if (isProjectDetailPage) {
          setSelectedProject(data as Project);
        } else {
          setProjects(data as Project[]);
          hasLoadedProjects.current = true;
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.error("Unable to load project data:", error);
        setProjectsError("load-failed");
      })
      .finally(() => {
        if (!controller.signal.aborted) setProjectsLoading(false);
      });

    return () => controller.abort();
  }, [currentPage, projectName]);

  useEffect(() => {
    if (currentPage !== "project-detail" || hasLoadedProjects.current) return;

    const controller = new AbortController();
    void fetch("/api/projects", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Projects API returned ${response.status}.`);
        }
        const data = (await response.json()) as Project[];
        if (!Array.isArray(data)) {
          throw new Error("Projects API returned an invalid response.");
        }
        setProjects(data);
        hasLoadedProjects.current = true;
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.error("Unable to load project list for detail navigation:", error);
      });

    return () => controller.abort();
  }, [currentPage]);

  useEffect(() => {
    const initialLanguage =
      getLanguageFromPathname(window.location.pathname) ?? language;
    const initialPage = getPageFromPathname(window.location.pathname);
    const initialProjectName = getProjectNameFromPathname(
      window.location.pathname,
    );
    const initialReleaseVersion = getProjectReleaseVersionFromPathname(
      window.location.pathname,
    );
    const initialBlogSlug = getBlogSlugFromPathname(window.location.pathname);
    const initialPath = getLocalizedPath(
      initialLanguage,
      initialPage,
      initialProjectName,
      initialReleaseVersion,
      initialBlogSlug,
    );
    const initialUrl = `${initialPath}${window.location.search}${window.location.hash}`;

    if (window.location.pathname !== initialPath) {
      window.history.replaceState(null, "", initialUrl);
    }

    routeRef.current = {
      language: initialLanguage,
      page: initialPage,
      projectName: initialProjectName,
      releaseVersion: initialReleaseVersion,
      blogSlug: initialBlogSlug,
    };

    const historyState = window.history.state;
    const hasAppHistoryEntry =
      typeof historyState === "object" &&
      historyState !== null &&
      "neverlabsRoute" in historyState;

    if (initialPage !== "home" && !hasAppHistoryEntry) {
      const fallbackPage =
        initialPage === "blog" && initialBlogSlug
          ? "blog"
          : initialPage === "project-releases"
          ? "project-detail"
          : initialPage === "project-detail"
            ? "projects"
            : "home";
      const fallbackPath = getLocalizedPath(
        initialLanguage,
        fallbackPage,
        initialProjectName,
        null,
        null,
      );
      window.history.replaceState(
        { neverlabsRoute: fallbackPage },
        "",
        `${fallbackPath}${window.location.search}`,
      );
      if (initialPage === "project-releases" && initialReleaseVersion) {
        const releasesPath = getLocalizedPath(
          initialLanguage,
          "project-releases",
          initialProjectName,
        );
        window.history.pushState(
          { neverlabsRoute: "project-releases" },
          "",
          `${releasesPath}${window.location.search}`,
        );
      }
      window.history.pushState(
        { neverlabsRoute: initialPage },
        "",
        initialUrl,
      );
    }

    const handlePopState = (event: PopStateEvent) => {
      const state = event.state;
      const isKeywordPickerHistoryState =
        typeof state === "object" &&
        state !== null &&
        (("neverlabsKeywordPicker" in state &&
          state.neverlabsKeywordPicker === true) ||
          ("neverlabsKeywordPickerReturn" in state &&
            state.neverlabsKeywordPickerReturn === true));
      const isMediaLightboxState =
        typeof state === "object" &&
        state !== null &&
        "neverlabsMediaLightbox" in state &&
        state.neverlabsMediaLightbox === true;
      const isMediaLightboxReturnState =
        typeof state === "object" &&
        state !== null &&
        "neverlabsMediaLightboxReturn" in state &&
        state.neverlabsMediaLightboxReturn === true;
      if (isMediaLightboxReturnState) {
        const nextState = { ...state };
        delete nextState.neverlabsMediaLightboxReturn;
        window.history.replaceState(nextState, "", window.location.href);
      }
      if (
        isKeywordPickerHistoryState ||
        isMediaLightboxState ||
        isMediaLightboxReturnState
      ) {
        return;
      }

      const currentRoute = routeRef.current;
      const pathLanguage = getLanguageFromPathname(window.location.pathname);
      const nextLanguage = pathLanguage ?? currentRoute.language;
      let nextPage = getPageFromPathname(window.location.pathname);
      let nextProjectName = getProjectNameFromPathname(
        window.location.pathname,
      );
      const nextReleaseVersion = getProjectReleaseVersionFromPathname(
        window.location.pathname,
      );
      let nextBlogSlug = getBlogSlugFromPathname(window.location.pathname);

      if (currentRoute.page === "project-detail") {
        if (nextPage !== "project-releases") {
          nextPage = "projects";
          nextProjectName = null;
        }
      } else if (currentRoute.page === "blog" && nextPage === "blog") {
        // Keep blog detail/list transitions within the blog history stack.
      } else if (
        currentRoute.page !== "home" &&
        currentRoute.page !== "project-releases"
      ) {
        nextPage = "home";
        nextProjectName = null;
        nextBlogSlug = null;
      }

      const canonicalPath = getLocalizedPath(
        nextLanguage,
        nextPage,
        nextProjectName,
        nextReleaseVersion,
        nextBlogSlug,
      );
      if (window.location.pathname !== canonicalPath) {
        window.history.replaceState(
          { neverlabsRoute: nextPage },
          "",
          `${canonicalPath}${window.location.search}${window.location.hash}`,
        );
      }

      routeRef.current = {
        language: nextLanguage,
        page: nextPage,
        projectName: nextProjectName,
        releaseVersion: nextReleaseVersion,
        blogSlug: nextBlogSlug,
      };
      flushSync(() => {
        setLanguage(nextLanguage);
        setCurrentPage(nextPage);
        setProjectName(nextProjectName);
        setReleaseVersion(nextReleaseVersion);
        setBlogSlug(nextBlogSlug);
        setIsHeaderVisible(true);
      });

      if (
        currentRoute.page !== "project-detail" &&
        currentRoute.page !== "project-releases" &&
        nextPage === "home"
      ) {
        window.scrollTo(0, 0);
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    let previousScrollY = window.scrollY;

    const handleScroll = () => {
      const currentScrollY = window.scrollY;

      if (currentScrollY <= 8) {
        setIsHeaderVisible(true);
      } else if (currentScrollY < previousScrollY) {
        setIsHeaderVisible(true);
      } else if (currentScrollY > previousScrollY) {
        setIsHeaderVisible(false);
      }

      previousScrollY = currentScrollY;
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const beginNavigation = (
    nextLanguage: Language,
    nextPage: Page,
    nextProjectName: string | null = null,
    nextReleaseVersion: string | null = null,
    nextBlogSlug: string | null = null,
  ) => {
    if (
      nextLanguage === language &&
      nextPage === currentPage &&
      nextProjectName === projectName &&
      nextReleaseVersion === releaseVersion &&
      nextBlogSlug === blogSlug
    ) {
      setIsHeaderVisible(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const updatePage = () => {
      const path = `${getLocalizedPath(
        nextLanguage,
        nextPage,
        nextProjectName,
        nextReleaseVersion,
        nextBlogSlug,
      )}${window.location.search}`;
      window.history.pushState({ neverlabsRoute: nextPage }, "", path);
      routeRef.current = {
        language: nextLanguage,
        page: nextPage,
        projectName: nextProjectName,
        releaseVersion: nextReleaseVersion,
        blogSlug: nextBlogSlug,
      };

      flushSync(() => {
        setLanguage(nextLanguage);
        setCurrentPage(nextPage);
        setProjectName(nextProjectName);
        setReleaseVersion(nextReleaseVersion);
        setBlogSlug(nextBlogSlug);
        setIsHeaderVisible(true);
      });

      window.scrollTo(0, 0);
    };

    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      typeof document.startViewTransition !== "function"
    ) {
      updatePage();
      return;
    }

    const availableDirections = slideDirections
      .map((_, index) => index)
      .filter((index) => index !== lastSlideDirection.current);
    const directionIndex =
      availableDirections[Math.floor(Math.random() * availableDirections.length)];
    const direction = slideDirections[directionIndex];
    lastSlideDirection.current = directionIndex;

    document.documentElement.style.setProperty("--page-slide-x", direction.x);
    document.documentElement.style.setProperty("--page-slide-y", direction.y);
    document.documentElement.style.setProperty(
      "--page-slide-rotate-x",
      direction.rotateX,
    );
    document.documentElement.style.setProperty(
      "--page-slide-rotate-y",
      direction.rotateY,
    );
    document.documentElement.style.setProperty(
      "--page-slide-origin",
      direction.origin,
    );
    document.documentElement.style.setProperty(
      "--page-slide-shadow",
      direction.shadow,
    );

    document.startViewTransition(updatePage);
  };

  const handleNavigationClick: PageNavigationHandler = (
    event: MouseEvent<HTMLAnchorElement>,
    page: Page,
    nextProjectName,
    nextReleaseVersion,
  ) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    event.preventDefault();
    beginNavigation(
      language,
      page,
      nextProjectName ?? null,
      nextReleaseVersion ?? null,
    );
  };

  const homeUrl = getLocalizedPath(language, "home");
  const aboutUrl = getLocalizedPath(language, "about");
  const projectsUrl = getLocalizedPath(language, "projects");
  const blogUrl = getLocalizedPath(language, "blog");
  const privacyUrl = getLocalizedPath(language, "privacy");
  const termsUrl = getLocalizedPath(language, "terms");
  const pageClassName = [
    "page",
    isChinese && "page-zh",
    currentPage === "projects" && "page-projects",
    currentPage === "about" && "page-about",
    currentPage === "blog" && "page-blog",
    currentPage === "privacy" && "page-privacy",
    currentPage === "terms" && "page-terms",
    currentPage === "help" && "page-help",
    currentPage === "not-found" && "page-error",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <main
      className={pageClassName}
      lang={isChinese ? "zh-CN" : "en"}
    >
      {projectsLoading && (
        <div
          aria-label={isChinese ? "正在加载页面内容" : "Loading page content"}
          className="top-loading-indicator"
          role="progressbar"
        >
          <span className="top-loading-indicator-bar" />
        </div>
      )}
      <header
        className={isHeaderVisible ? "topbar" : "topbar topbar-hidden"}
        aria-hidden={!isHeaderVisible}
      >
        <Brand href={homeUrl} />
        <nav className="main-nav" aria-label={isChinese ? "主导航" : "Main navigation"}>
          <a
            href={homeUrl}
            aria-current={currentPage === "home" ? "page" : undefined}
            onClick={(event) => handleNavigationClick(event, "home")}
          >
            {text.home}
          </a>
          <a
            href={aboutUrl}
            aria-current={currentPage === "about" ? "page" : undefined}
            onClick={(event) => handleNavigationClick(event, "about")}
          >
            {text.about}
          </a>
          <a
            href={projectsUrl}
            aria-current={
              currentPage === "projects" ||
              currentPage === "project-detail" ||
              currentPage === "project-releases"
                ? "page"
                : undefined
            }
            onClick={(event) => handleNavigationClick(event, "projects")}
          >
            {text.projects}
          </a>
          <a
            href={blogUrl}
            aria-current={currentPage === "blog" ? "page" : undefined}
            onClick={(event) => handleNavigationClick(event, "blog")}
          >
            {text.blog}
          </a>
        </nav>
        <div className="topbar-actions">
          <a className="get-app" href={emailAddress}>
            {text.getInTouch}
            <ArrowUpRight size={17} strokeWidth={1.7} />
          </a>
          <div className="language-switch" role="group" aria-label="Language">
            <button
              className={isChinese ? "language-option active" : "language-option"}
              type="button"
              onClick={() =>
                beginNavigation("zh", currentPage, projectName, releaseVersion, blogSlug)
              }
              aria-pressed={isChinese}
            >
              中文
            </button>
            <button
              className={!isChinese ? "language-option active" : "language-option"}
              type="button"
              onClick={() =>
                beginNavigation("en", currentPage, projectName, releaseVersion, blogSlug)
              }
              aria-pressed={!isChinese}
            >
              EN
            </button>
          </div>
        </div>
      </header>

      <PageSections
        language={language}
        page={currentPage}
        onNavigate={handleNavigationClick}
        project={selectedProject}
        projects={projects}
        projectsLoading={projectsLoading}
        projectsError={projectsError}
        releaseVersion={releaseVersion}
        blogSlug={blogSlug}
        onProjectNavigate={(name) =>
          beginNavigation(language, "project-detail", name)
        }
        onProjectBack={() =>
          beginNavigation(language, "project-detail", projectName)
        }
        onReleasesBack={() =>
          beginNavigation(language, "project-releases", projectName)
        }
        onProjectsBack={() => beginNavigation(language, "projects")}
        onBlogNavigate={(slug) =>
          beginNavigation(language, "blog", null, null, slug)
        }
        onBlogBack={() => beginNavigation(language, "blog")}
      />

      <div className="section-rule home-footer-rule" />
      <footer className="site-footer">
        <div className="footer-grid">
          <section className="footer-brand" id="about" aria-label="Neverlabs">
            <Brand href={homeUrl} />
            <div className="brand-description">
              {text.brandDescription.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
            <nav className="social-links" aria-label={isChinese ? "联系方式" : "Contact links"}>
              {contacts.map(({ label, href, Icon }) => (
                <a
                  href={href}
                  key={label}
                  aria-label={label}
                  title={label}
                  target={href.startsWith("https://") ? "_blank" : undefined}
                  rel={href.startsWith("https://") ? "noreferrer" : undefined}
                >
                  <Icon size={20} strokeWidth={1.8} />
                </a>
              ))}
            </nav>
          </section>

          <nav className="footer-column changelog-column" aria-label={text.projectHeading}>
            <h2>{text.projectHeading}</h2>
            {footerProjectsError ? (
              <span className="footer-link">{text.footerProjectsError}</span>
            ) : footerProjects.map((project) => (
              <a
                className="footer-link"
                href={getLocalizedPath(language, "project-detail", project.name)}
                key={project.id}
                onClick={(event) => handleNavigationClick(event, "project-detail", project.name)}
              >
                {project.name}
              </a>
            ))}
            <a
              className="footer-link"
              href={getLocalizedPath(language, "projects")}
              onClick={(event) => handleNavigationClick(event, "projects")}
            >
              {text.moreProjects}
            </a>
          </nav>

          <nav className="footer-column legal-column" aria-label={text.connect}>
            <h2>{text.connect}</h2>
            {contacts.slice(0, 3).map(({ label, href }) => (
              <a
                className="footer-link"
                href={href}
                key={label}
                target={href.startsWith("https://") ? "_blank" : undefined}
                rel={href.startsWith("https://") ? "noreferrer" : undefined}
              >
                {label}
              </a>
            ))}
          </nav>
        </div>

        <div className="footer-bottom">
          <span>
            <span className="footer-bottom-desktop">
              © 2027 Neverlabs · Operating since 2026. All rights reserved.
            </span>
            <span className="footer-bottom-mobile">© 2027 Neverlabs. All rights reserved.</span>
          </span>
          <a
            href={privacyUrl}
            onClick={(event) => handleNavigationClick(event, "privacy")}
          >
            <span className="footer-bottom-desktop">Privacy Policy</span>
            <span className="footer-bottom-mobile">Privacy</span>
          </a>
          <a
            href={termsUrl}
            onClick={(event) => handleNavigationClick(event, "terms")}
          >
            <span className="footer-bottom-desktop">Terms of Service</span>
            <span className="footer-bottom-mobile">Terms</span>
          </a>
          <a
            className="footer-bottom-help"
            href={getLocalizedPath(language, "help")}
            onClick={(event) => handleNavigationClick(event, "help")}
          >
            Help center
          </a>
        </div>
      </footer>
    </main>
  );
}

export default function App() {
  return /^\/admin\/?$/.test(window.location.pathname)
    ? <AdminPage />
    : <PortfolioApp />;
}
