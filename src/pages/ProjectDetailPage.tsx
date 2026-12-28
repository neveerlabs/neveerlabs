import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  CircleAlert,
  LoaderCircle,
  X,
} from "lucide-react";
import {
  MediaLightbox,
  MediaThumbnail,
} from "../components/MediaThumbnail";
import { MarkdownContent, MarkdownSummary } from "../components/MarkdownContent";
import {
  isReleaseDownloadHref,
  PrivateReleaseDownloadDialog,
  releaseDownloadFileName,
  useReleaseDownload,
} from "../components/PrivateReleaseDownloadDialog";
import { projectSlug, releaseVersionPath, releaseAssetPath, projectMediaPath } from "../utils/projectSlug";
import { plainMarkdownText } from "../utils/markdownText";
import type {
  Language,
  Project,
  ProjectChangelog,
  ProjectContributor,
  ReleaseAsset,
} from "../types/projects";

const releaseClass: Record<Exclude<ProjectChangelog["release"], "none">, string> = {
  latest: "border-emerald-200 bg-emerald-50 text-emerald-700",
  "pre-release": "border-amber-200 bg-amber-50 text-amber-700",
};
const compactProjectTagClass =
  "whitespace-nowrap rounded-md bg-[#edf4ff] px-2 py-0.5 text-xs font-medium leading-4 text-[#4774ed] transition-colors hover:bg-[#e0ecff]";
const galleryProjectTagClass =
  "whitespace-nowrap rounded-md bg-[#edf4ff] px-1.5 py-0 text-[10px] font-medium leading-3 text-[#4774ed] transition-colors hover:bg-[#e0ecff]";

const detailText = {
  en: {
    back: "Back to Projects",
    created: "Created",
    completed: "Completed",
    ongoing: "Ongoing",
    about: "About",
    selectAbout: "Select project information",
    url: "Website",
    release: "Release",
    backToProject: "Back to project",
    latestRelease: "Latest release",
    allReleases: "View all releases",
    moreReleases: "More releases",
    selectMedia: "Select media",
    tech_stacks: "Tech Stack",
    keywords: "Keywords",
    contributors: "Contributors",
    showAll: "Show all",
    createdBy: "Created by",
    previousProject: "Previous project",
    nextProject: "Next project",
    previousShort: "Prev",
    nextShort: "Next",
    noPreviousProject: "No previous project",
    noNextProject: "No next project",
    projectPage: "Project page",
    projectNavigation: "Project navigation",
    showAllContributors: "Show all contributors",
    releasedThis: "released this",
    released: "Released",
    releaseThisSuffix: "",
    previousMedia: "Previous media",
    nextMedia: "Next media",
    close: "Close",
    changelog: "Changelog",
    assets: "Assets",
    noAssets: "No assets yet",
    downloadingAsset: "Downloading asset…",
    downloadComplete: "Download complete",
    downloadFailed: "Download failed. Please try again.",
    notFound: "Project not found",
    notFoundDescription: "This project may have moved or is not publicly available.",
    releases: { latest: "Latest", "pre-release": "Pre-release" },
  },
  zh: {
    back: "返回项目列表",
    created: "创建时间",
    completed: "完成时间",
    ongoing: "进行中",
    about: "关于",
    selectAbout: "选择项目信息",
    url: "项目链接",
    release: "版本",
    backToProject: "返回项目",
    latestRelease: "最新版本",
    allReleases: "查看所有版本",
    moreReleases: "更多版本",
    selectMedia: "选择媒体",
    tech_stacks: "技术栈",
    keywords: "关键词",
    contributors: "贡献者",
    showAll: "显示全部",
    createdBy: "创建者",
    previousProject: "上一个项目",
    nextProject: "下一个项目",
    previousShort: "上一个",
    nextShort: "下一个",
    noPreviousProject: "没有上一个项目",
    noNextProject: "没有下一个项目",
    projectPage: "项目页",
    projectNavigation: "项目导航",
    showAllContributors: "显示所有贡献者",
    releasedThis: "于",
    released: "发布于",
    releaseThisSuffix: "发布此版本",
    previousMedia: "上一项媒体",
    nextMedia: "下一项媒体",
    close: "关闭",
    changelog: "更新日志",
    assets: "资源",
    noAssets: "暂无资源",
    downloadingAsset: "正在下载资源…",
    downloadComplete: "下载完成",
    downloadFailed: "下载失败，请重试。",
    notFound: "未找到项目",
    notFoundDescription: "该项目可能已移动或当前未公开。",
    releases: { latest: "最新版本", "pre-release": "预发布" },
  },
} as const;

function localize(project: Project, language: Language): string {
  return project.description?.[language] || project.description?.en || "";
}

function projectDescription(project: Project, language: Language): string {
  const lines = localize(project, language).split(/\r?\n/);
  const firstContentIndex = lines.findIndex((line) => line.trim().length > 0);
  const heading = lines[firstContentIndex]?.match(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/);

  if (heading?.[1].trim() === project.name.trim()) {
    lines.splice(firstContentIndex, 1);
    return lines.join("\n").trimStart();
  }

  return lines.join("\n");
}

type ProjectInfoDialogData =
  | { kind: "keyword" | "tech_stack"; items: string[] }
  | { kind: "contributors"; items: ProjectContributor[] };

type GalleryItem =
  | { kind: "media"; id: string; url: string }
  | { kind: "about"; id: "about" };

function dateLabel(date: string, language: Language): string {
  return new Intl.DateTimeFormat(language === "en" ? "en" : "zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(new Date(date));
}

function relativeTimeLabel(date: string, language: Language): string {
  const timestamp = new Date(date).getTime();
  const elapsedSeconds = Math.abs(Date.now() - timestamp) / 1000;
  const units: Array<{ unit: Intl.RelativeTimeFormatUnit; seconds: number }> = [
    { unit: "year", seconds: 31_557_600 },
    { unit: "month", seconds: 2_629_800 },
    { unit: "week", seconds: 604_800 },
    { unit: "day", seconds: 86_400 },
    { unit: "hour", seconds: 3_600 },
    { unit: "minute", seconds: 60 },
  ];
  const { unit, seconds } =
    units.find((candidate) => elapsedSeconds >= candidate.seconds) ?? {
      unit: "minute",
      seconds: 60,
    };
  const amount = Math.max(1, Math.round(elapsedSeconds / seconds));
  const value = timestamp > Date.now() ? amount : -amount;

  return new Intl.RelativeTimeFormat(language === "en" ? "en" : "zh-CN", {
    numeric: "always",
  }).format(value, unit);
}

function hasProjectMetadata(project: Project): boolean {
  return Boolean(
    project.url ||
      project.license_name ||
      project.keyword?.length ||
      project.changelogs.length ||
      project.contributors?.length ||
      project.tech_stack?.length,
  );
}

function MediaGallery({
  project,
  language,
  onOpenDialog,
  onDownloadLicense,
}: {
  project: Project;
  language: Language;
  onOpenDialog: (dialog: ProjectInfoDialogData) => void;
  onDownloadLicense: (href: string, fileName: string) => void;
}) {
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const media = [...new Set([project.primary_media, ...(project.media ?? [])].filter(
    (item): item is string => Boolean(item),
  ))];
  const publicMedia = media.map((url) => projectMediaPath(project.name, url));
  const hasMetadata = hasProjectMetadata(project);
  const [isDesktop, setIsDesktop] = useState(() =>
    window.matchMedia("(min-width: 64rem)").matches,
  );
  const galleryItems: GalleryItem[] = publicMedia.map((url) => ({
    kind: "media",
    id: url,
    url,
  }));
  if (!isDesktop && hasMetadata) {
    galleryItems.push({ kind: "about", id: "about" });
  }
  const [activeItemIndex, setActiveItemIndex] = useState(0);
  const thumbnailsRef = useRef<HTMLDivElement>(null);
  const mediaTrackRef = useRef<HTMLDivElement>(null);
  const swipeStartRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    dragging: boolean;
  } | null>(null);
  const pendingMediaIndexRef = useRef<number | null>(null);
  const lastSwipeAtRef = useRef(0);
  const [dragOffset, setDragOffset] = useState(0);
  const [previewMediaIndex, setPreviewMediaIndex] = useState<number | null>(null);
  const [swipePhase, setSwipePhase] = useState<
    "idle" | "dragging" | "settling" | "resetting"
  >("idle");
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  useLayoutEffect(() => {
    if (swipePhase !== "resetting") return;
    mediaTrackRef.current?.getBoundingClientRect();
    setSwipePhase("idle");
  }, [swipePhase]);

  useEffect(() => {
    const desktopQuery = window.matchMedia("(min-width: 64rem)");
    const handleViewportChange = (event: MediaQueryListEvent) => {
      setIsDesktop(event.matches);
    };
    desktopQuery.addEventListener("change", handleViewportChange);
    return () => {
      desktopQuery.removeEventListener("change", handleViewportChange);
    };
  }, []);

  useEffect(() => {
    setActiveItemIndex((index) =>
      Math.min(index, Math.max(0, galleryItems.length - 1)),
    );
    setPreviewMediaIndex(null);
    pendingMediaIndexRef.current = null;
    swipeStartRef.current = null;
    setDragOffset(0);
    setSwipePhase("idle");
  }, [galleryItems.length]);

  useEffect(() => {
    const thumbnails = thumbnailsRef.current;
    if (!thumbnails || media.length < 2) return;

    const updateScrollButtons = () => {
      const maxScroll = thumbnails.scrollWidth - thumbnails.clientWidth;
      setCanScrollLeft(thumbnails.scrollLeft > 1);
      setCanScrollRight(maxScroll - thumbnails.scrollLeft > 1);
    };

    updateScrollButtons();
    thumbnails.addEventListener("scroll", updateScrollButtons, { passive: true });
    const resizeObserver = new ResizeObserver(updateScrollButtons);
    resizeObserver.observe(thumbnails);

    return () => {
      thumbnails.removeEventListener("scroll", updateScrollButtons);
      resizeObserver.disconnect();
    };
  }, [media.length]);

  const scrollThumbnails = (direction: -1 | 1) => {
    const thumbnails = thumbnailsRef.current;
    if (!thumbnails) return;
    const firstThumbnail = thumbnails.querySelector("button");
    if (!firstThumbnail) return;
    const gap = Number.parseFloat(getComputedStyle(thumbnails).columnGap) || 0;
    thumbnails.scrollBy({
      left: direction * (firstThumbnail.getBoundingClientRect().width + gap),
      behavior: "smooth",
    });
  };

  if (galleryItems.length === 0) return null;
  const activeIndex = Math.min(
    activeItemIndex,
    Math.max(0, galleryItems.length - 1),
  );
  const displayedItem = galleryItems[activeIndex];
  const hasMultipleItems = galleryItems.length > 1;
  const adjacentItems = [
    galleryItems[(activeIndex - 1 + galleryItems.length) % galleryItems.length],
    displayedItem,
    galleryItems[(activeIndex + 1) % galleryItems.length],
  ];
  const activeIndicatorWidth = Math.max(
    12,
    24 - Math.max(0, galleryItems.length - 2) * 2,
  );

  return (
    <>
      <div className="w-full">
        <div
          className="aspect-video w-full touch-pan-y overflow-hidden rounded-2xl border border-[#e6e5e3] bg-[#f3f2ef]"
          onClickCapture={(event) => {
            if (Date.now() - lastSwipeAtRef.current < 400) {
              event.preventDefault();
              event.stopPropagation();
              lastSwipeAtRef.current = 0;
            }
          }}
          onPointerCancel={() => {
            swipeStartRef.current = null;
            setPreviewMediaIndex(null);
            if (swipePhase === "dragging") {
              setSwipePhase("settling");
              setDragOffset(0);
            }
          }}
          onPointerDown={(event) => {
            if (
              event.pointerType !== "touch" ||
              !hasMultipleItems ||
              swipePhase !== "idle"
            ) {
              return;
            }
            swipeStartRef.current = {
              pointerId: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              dragging: false,
            };
          }}
          onPointerMove={(event) => {
            const start = swipeStartRef.current;
            if (!start || start.pointerId !== event.pointerId) return;

            const deltaX = event.clientX - start.x;
            const deltaY = event.clientY - start.y;
            if (!start.dragging) {
              if (Math.abs(deltaX) < 8 && Math.abs(deltaY) < 8) return;
              if (Math.abs(deltaX) <= Math.abs(deltaY)) {
                swipeStartRef.current = null;
                return;
              }
              start.dragging = true;
              setSwipePhase("dragging");
            }

            const width = event.currentTarget.clientWidth;
            setDragOffset(Math.max(-width, Math.min(width, deltaX)));
            if (Math.abs(deltaX) >= Math.max(40, width * 0.18)) {
              const direction = deltaX < 0 ? 1 : -1;
              setPreviewMediaIndex(
                (activeIndex + direction + galleryItems.length) %
                  galleryItems.length,
              );
            } else {
              setPreviewMediaIndex(null);
            }
          }}
          onPointerUp={(event) => {
            const start = swipeStartRef.current;
            swipeStartRef.current = null;
            if (!start || start.pointerId !== event.pointerId || !start.dragging) {
              return;
            }

            const deltaX = event.clientX - start.x;
            const deltaY = event.clientY - start.y;
            const threshold = Math.max(40, event.currentTarget.clientWidth * 0.18);
            if (Math.abs(deltaX) < threshold || Math.abs(deltaX) <= Math.abs(deltaY)) {
              setPreviewMediaIndex(null);
              setSwipePhase("settling");
              setDragOffset(0);
              return;
            }

            lastSwipeAtRef.current = Date.now();
            const direction = deltaX < 0 ? 1 : -1;
            pendingMediaIndexRef.current =
              (activeIndex + direction + galleryItems.length) %
              galleryItems.length;
            setPreviewMediaIndex(pendingMediaIndexRef.current);
            setSwipePhase("settling");
            setDragOffset(direction < 0 ? event.currentTarget.clientWidth : -event.currentTarget.clientWidth);
          }}
        >
          <div
            className={`flex h-full ${hasMultipleItems ? "w-[300%]" : "w-full"}`}
            ref={mediaTrackRef}
            onTransitionEnd={(event) => {
              if (event.target !== event.currentTarget || event.propertyName !== "transform") {
                return;
              }

              const nextMediaIndex = pendingMediaIndexRef.current;
              if (nextMediaIndex === null) {
                setPreviewMediaIndex(null);
                setSwipePhase("idle");
                return;
              }

              pendingMediaIndexRef.current = null;
              setActiveItemIndex(nextMediaIndex);
              setPreviewMediaIndex(null);
              setSwipePhase("resetting");
              setDragOffset(0);
            }}
            style={{
              transform:
                hasMultipleItems
                  ? `translate3d(calc(-33.333333% + ${dragOffset}px), 0, 0)`
                  : undefined,
              transition:
                swipePhase === "dragging" || swipePhase === "resetting"
                  ? "none"
                  : "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            {(hasMultipleItems ? adjacentItems : [displayedItem]).map(
              (item, index) =>
                item.kind === "about" ? (
                  <div
                    className={`h-full ${
                      hasMultipleItems ? "w-1/3 shrink-0" : "w-full"
                    } overflow-hidden bg-white`}
                    key={`${index}-${item.id}`}
                  >
                    <ProjectMetadata
                      language={language}
                      onOpenDialog={onOpenDialog}
                      onDownloadLicense={onDownloadLicense}
                      project={project}
                      variant="gallery"
                    />
                  </div>
                ) : (
                  <MediaThumbnail
                    className={`h-full ${
                      hasMultipleItems ? "w-1/3 shrink-0" : "w-full"
                    }`}
                    contentClassName="!max-h-full !max-w-full"
                    fetchPriority={
                      item.url === publicMedia[0] ? "high" : "auto"
                    }
                    fit="contain"
                    key={`${index}-${item.id}`}
                    loading={item.url === publicMedia[0] ? "eager" : "lazy"}
                    onPreviewClick={() => setLightboxUrl(item.url)}
                    preload={item.url === publicMedia[0] ? "auto" : "metadata"}
                    url={item.url}
                  />
                ),
            )}
          </div>
        </div>
        {media.length > 1 && (
          <div className="relative mt-3 hidden lg:block">
            <div
              className="no-scrollbar flex w-full gap-2 overflow-x-auto overscroll-x-contain scroll-smooth"
              ref={thumbnailsRef}
            >
              {publicMedia.map((url, index) => (
                <button
                  aria-label={`${detailText[language].selectMedia} ${index + 1}`}
                  aria-pressed={
                    displayedItem.kind === "media" &&
                    displayedItem.url === url
                  }
                  className={`aspect-video w-24 shrink-0 overflow-hidden rounded-lg border-2 bg-[#f3f2ef] transition ${
                    displayedItem.kind === "media" && displayedItem.url === url
                      ? "border-[#1a1918]"
                      : "border-transparent opacity-75 hover:border-[#b8b7b4] hover:opacity-100"
                  }`}
                  key={url}
                  onClick={() => setActiveItemIndex(index)}
                  onFocus={() => setActiveItemIndex(index)}
                  onMouseEnter={() => setActiveItemIndex(index)}
                  type="button"
                >
                  <MediaThumbnail
                    centerPlayIcon
                    className="h-full w-full"
                    contentClassName="!max-h-full !max-w-full"
                    fit="contain"
                    url={url}
                  />
                </button>
              ))}
            </div>
            {canScrollLeft && (
              <button
                aria-label={detailText[language].previousMedia}
                className="absolute left-2 top-1/2 z-10 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-white/30 bg-black/55 text-white shadow-md backdrop-blur-sm transition-colors hover:bg-black/75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                onClick={() => scrollThumbnails(-1)}
                type="button"
              >
                <ChevronLeft aria-hidden="true" size={20} />
              </button>
            )}
            {canScrollRight && (
              <button
                aria-label={detailText[language].nextMedia}
                className="absolute right-2 top-1/2 z-10 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-white/30 bg-black/55 text-white shadow-md backdrop-blur-sm transition-colors hover:bg-black/75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                onClick={() => scrollThumbnails(1)}
                type="button"
              >
                <ChevronRight aria-hidden="true" size={20} />
              </button>
            )}
          </div>
        )}
        {galleryItems.length > 1 && (
          <div
            aria-label={detailText[language].selectMedia}
            className="mt-3 flex w-full items-center justify-center gap-1.5 lg:hidden"
            role="group"
          >
            {galleryItems.map((item, index) => {
              const isActive = (previewMediaIndex ?? activeIndex) === index;
              const label =
                item.kind === "about"
                  ? detailText[language].selectAbout
                  : `${detailText[language].selectMedia} ${index + 1}`;
              return (
                <button
                  aria-label={label}
                  aria-pressed={isActive}
                  className={`h-1.5 rounded-full transition-all duration-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed] ${
                    isActive
                      ? "bg-[#1a1918]"
                      : "w-1.5 shrink-0 bg-[#d2d1cf] hover:bg-[#9a9ba0]"
                  }`}
                  key={item.id}
                  onClick={() => setActiveItemIndex(index)}
                  style={isActive ? { width: activeIndicatorWidth } : undefined}
                  type="button"
                >
                  <span className="sr-only">
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      {lightboxUrl && (
        <MediaLightbox
          alt="Project media"
          onClose={() => setLightboxUrl(null)}
          url={lightboxUrl}
        />
      )}
    </>
  );
}

function ProjectTag({
  language,
  kind,
  value,
  variant = "default",
}: {
  language: Language;
  kind: "tech_stack" | "keyword";
  value: string;
  variant?: "default" | "github" | "gallery";
}) {
  const className =
    variant === "gallery"
      ? galleryProjectTagClass
      : variant === "github"
        ? compactProjectTagClass
        : "rounded-full border border-[#e6e5e3] bg-[#faf9f8] px-2.5 py-1 text-xs text-[#6d6e73] transition-colors hover:border-[#b8b7b4] hover:text-[#1a1918]";
  if (kind === "tech_stack") {
    return <span className={className}>{value}</span>;
  }

  const params = new URLSearchParams();
  params.set("keyword", value);
  return (
    <a
      className={className}
      href={`/${language}/projects?${params.toString()}`}
    >
      {value}
    </a>
  );
}

function fitsWithinTwoRows(
  widths: number[],
  containerWidth: number,
  gap: number,
): boolean {
  let row = 1;
  let rowWidth = 0;

  for (const width of widths) {
    if (width > containerWidth) return false;
    if (rowWidth > 0 && rowWidth + gap + width > containerWidth) {
      row += 1;
      rowWidth = width;
    } else {
      rowWidth = rowWidth === 0 ? width : rowWidth + gap + width;
    }
    if (row > 2) return false;
  }

  return true;
}

function CompactProjectTags({
  items,
  kind,
  language,
  showAllLabel,
  onShowAll,
  variant = "github",
}: {
  items: string[];
  kind: "tech_stack" | "keyword";
  language: Language;
  showAllLabel: string;
  onShowAll: () => void;
  variant?: "github" | "gallery";
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const measurementRef = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState(items.length);
  const tagClassName =
    variant === "gallery" ? galleryProjectTagClass : compactProjectTagClass;
  const hiddenCount = items.length - visibleCount;

  useLayoutEffect(() => {
    const container = containerRef.current;
    const measurement = measurementRef.current;
    if (!container || !measurement) return;

    const measure = () => {
      const containerWidth = container.clientWidth;
      if (containerWidth <= 0) return;

      const tagWidths = [
        ...measurement.querySelectorAll<HTMLElement>("[data-tag-measure]"),
      ].map((element) => element.getBoundingClientRect().width);
      const overflowWidths = [
        ...measurement.querySelectorAll<HTMLElement>("[data-overflow-measure]"),
      ].map((element) => element.getBoundingClientRect().width);
      const gap = Number.parseFloat(getComputedStyle(container).columnGap) || 0;
      let nextVisibleCount = items.length;

      if (!fitsWithinTwoRows(tagWidths, containerWidth, gap)) {
        nextVisibleCount = 0;
        for (let count = items.length - 1; count >= 0; count -= 1) {
          const hidden = items.length - count;
          if (
            fitsWithinTwoRows(
              [...tagWidths.slice(0, count), overflowWidths[hidden - 1]],
              containerWidth,
              gap,
            )
          ) {
            nextVisibleCount = count;
            break;
          }
        }
      }

      setVisibleCount((current) =>
        current === nextVisibleCount ? current : nextVisibleCount,
      );
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [items]);

  return (
    <div className="relative mt-1">
      <div
        className={`flex flex-wrap ${
          variant === "gallery" ? "gap-0.5" : "gap-1"
        }`}
        ref={containerRef}
      >
        {items.slice(0, visibleCount).map((item) => (
          <ProjectTag
            key={item}
            kind={kind}
            language={language}
            value={item}
            variant={variant}
          />
        ))}
        {hiddenCount > 0 && (
          <button
            aria-label={showAllLabel}
            className={`${tagClassName} shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]`}
            onClick={onShowAll}
            type="button"
          >
            +{hiddenCount}
          </button>
        )}
      </div>
      <div
        aria-hidden="true"
        className={`pointer-events-none invisible absolute left-0 top-0 flex h-0 flex-col items-start overflow-hidden ${
          variant === "gallery" ? "gap-0.5" : "gap-1"
        }`}
        ref={measurementRef}
      >
        {items.map((item) => (
          <span className={tagClassName} data-tag-measure key={item}>
            {item}
          </span>
        ))}
        {items.map((_, index) => (
          <span
            className={tagClassName}
            data-overflow-measure
            key={`overflow-${index + 1}`}
          >
            +{index + 1}
          </span>
        ))}
      </div>
    </div>
  );
}

function ContributorName({
  contributor,
  className,
}: {
  contributor: ProjectContributor;
  className: string;
}) {
  if (!contributor.url) {
    return <span className={className}>{contributor.name}</span>;
  }

  return (
    <a
      className={`${className} hover:underline`}
      href={contributor.url}
      rel="noreferrer"
      target="_blank"
    >
      {contributor.name}
    </a>
  );
}

function ReleaseAssetLink({
  asset,
  href,
  language,
  isPrivate,
}: {
  asset: ReleaseAsset;
  href: string;
  language: Language;
  isPrivate: boolean;
}) {
  const [status, setStatus] = useState<"idle" | "downloading" | "success" | "error">("idle");
  const [toastDismissed, setToastDismissed] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const statusTimerRef = useRef<number | null>(null);
  const releaseDownload = useReleaseDownload(language);
  const text = detailText[language];
  const formattedSize = typeof asset.size === "number"
    ? asset.size >= 1024 * 1024
      ? `${(asset.size / 1024 / 1024).toFixed(1)} MB`
      : `${Math.max(1, Math.ceil(asset.size / 1024))} KB`
    : null;

  useEffect(() => () => {
    controllerRef.current?.abort();
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
  }, []);

  const setTemporaryStatus = (nextStatus: "success" | "error") => {
    setStatus(nextStatus);
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      statusTimerRef.current = null;
      setStatus("idle");
    }, nextStatus === "success" ? 5000 : 7000);
  };

  const downloadAsset = async () => {
    if (status === "downloading") return;
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
      statusTimerRef.current = null;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    setToastDismissed(false);
    setStatus("downloading");
    try {
      const downloaded = await releaseDownload.download(
        href,
        asset.name,
        isPrivate,
        controller.signal,
      );
      if (downloaded) setTemporaryStatus("success");
      else setStatus("idle");
    } catch (error) {
      if (controller.signal.aborted) return;
      setTemporaryStatus("error");
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  };

  const dismissToast = () => {
    if (status === "downloading") {
      controllerRef.current?.abort();
      controllerRef.current = null;
      setStatus("idle");
    }
    setToastDismissed(true);
  };

  return (
    <>
      <a
        aria-busy={status === "downloading"}
        className="flex items-center justify-between gap-3 py-2.5 text-sm text-[#454440] transition-colors hover:text-[#4774ed]"
        download={asset.name}
        href={href}
        onClick={(event) => {
          if (
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          ) return;
          event.preventDefault();
          void downloadAsset();
        }}
      >
        <span className="min-w-0 break-words font-medium">{asset.name}</span>
        {formattedSize && (
          <span className="shrink-0 text-xs text-[#9a9ba0]">{formattedSize}</span>
        )}
      </a>
      {status !== "idle" && !toastDismissed && (
        <div
          aria-live="polite"
          className="fixed bottom-2 right-2 z-[100] flex w-[min(18rem,calc(100vw-1rem))] items-center gap-2 rounded-lg border border-[#e6e5e3] bg-white px-3 py-2 text-[#454440] shadow-md sm:bottom-4 sm:right-4 sm:w-[min(22rem,calc(100vw-2rem))]"
          role="status"
        >
          {status === "downloading" ? (
            <LoaderCircle aria-hidden="true" className="shrink-0 animate-spin text-[#4774ed]" size={16} />
          ) : status === "success" ? (
            <CheckCircle2 aria-hidden="true" className="shrink-0 text-emerald-600" size={16} />
          ) : (
            <CircleAlert aria-hidden="true" className="shrink-0 text-red-600" size={16} />
          )}
          <span
            className="min-w-0 flex-1 truncate text-sm font-medium"
            title={`${status === "downloading"
              ? text.downloadingAsset
              : status === "success"
                ? text.downloadComplete
                : text.downloadFailed} ${asset.name}`}
          >
            {status === "downloading"
              ? text.downloadingAsset
              : status === "success"
                ? text.downloadComplete
                : text.downloadFailed}
            {" "}{asset.name}
          </span>
          <button
            aria-label={text.close}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#76777c] transition-colors hover:bg-[#f2f1ef] hover:text-[#454440] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#4774ed]"
            onClick={dismissToast}
            title={text.close}
            type="button"
          >
            <X aria-hidden="true" size={14} />
          </button>
        </div>
      )}
      <PrivateReleaseDownloadDialog {...releaseDownload.dialogProps} />
    </>
  );
}

function ProjectMetadata({
  project,
  language,
  onOpenDialog,
  onDownloadLicense,
  variant = "sidebar",
}: {
  project: Project;
  language: Language;
  onOpenDialog: (dialog: ProjectInfoDialogData) => void;
  onDownloadLicense: (href: string, fileName: string) => void;
  variant?: "sidebar" | "gallery";
}) {
  const text = detailText[language];
  const isGalleryCard = variant === "gallery";
  const sectionHeadingClass = isGalleryCard
    ? "text-[9px] font-semibold uppercase tracking-[0.08em] text-[#9a9ba0]"
    : "text-[11px] font-semibold uppercase tracking-[0.08em] text-[#9a9ba0]";
  const latestRelease = [...project.changelogs].sort(
    (first, second) =>
      new Date(second.released_at).getTime() - new Date(first.released_at).getTime(),
  )[0];
  const releaseCount = project.changelogs.length;
  const releasesHref = `/${language}/projects/${encodeURIComponent(projectSlug(project.name))}/release`;
  const latestReleaseHref = latestRelease
    ? `${releasesHref}/${releaseVersionPath(latestRelease.version)}`
    : releasesHref;

  if (!hasProjectMetadata(project)) return null;

  const licenseSection = project.license_name && project.license_file_name ? (
    <section className="min-w-0">
      <h3 className={sectionHeadingClass}>{language === "zh" ? "许可证" : "License"}</h3>
      <button
        className={`${isGalleryCard ? "mt-1" : "mt-0.5"} max-w-full truncate text-left text-[#454440] hover:text-[#4774ed] ${
          isGalleryCard ? "text-xs" : "text-[13px]"
        }`}
        onClick={() => {
          const href = `/archive/projects/${encodeURIComponent(projectSlug(project.name))}/license/${encodeURIComponent(project.license_file_name ?? "LICENSE")}`;
          onDownloadLicense(href, project.license_file_name ?? "LICENSE");
        }}
        type="button"
      >
        {project.license_name}
      </button>
    </section>
  ) : null;

  const websiteSection = project.url ? (
    <section className="min-w-0">
      <h3 className={sectionHeadingClass}>{text.url}</h3>
      <a
        className={`${isGalleryCard ? "mt-1" : "mt-0.5"} inline-flex max-w-full min-w-0 items-center gap-1 text-[#454440] hover:text-[#1a1918] ${
          isGalleryCard ? "text-xs" : "text-[13px]"
        }`}
        href={project.url}
        rel="noreferrer"
        target="_blank"
        title={project.url}
      >
        <span className="min-w-0 truncate">{project.url}</span>
        <ArrowUpRight className="shrink-0" size={13} />
      </a>
    </section>
  ) : null;

  const keywordsSection = project.keyword?.length ? (
    <section className="min-w-0">
      <h3 className={sectionHeadingClass}>{text.keywords}</h3>
      <CompactProjectTags
        items={project.keyword}
        kind="keyword"
        language={language}
        onShowAll={() => onOpenDialog({ kind: "keyword", items: project.keyword ?? [] })}
        showAllLabel={`${text.showAll} ${text.keywords.toLowerCase()}`}
        variant={isGalleryCard ? "gallery" : "github"}
      />
    </section>
  ) : null;

  const latestReleaseSection = latestRelease ? (
    <section className="min-w-0">
      {isGalleryCard ? (
        <>
          <a
            aria-label={text.allReleases}
            className={`${sectionHeadingClass} block w-fit focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]`}
            href={releasesHref}
          >
            {text.release}
          </a>
          <a
            aria-label={latestRelease.title || latestRelease.version}
            className="mt-1 inline-flex min-w-0 max-w-full items-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
            href={latestReleaseHref}
            title={latestRelease.title || latestRelease.version}
          >
            <span className="min-w-0 truncate text-[11px] font-medium leading-none text-[#1a1918]">
              {latestRelease.title || latestRelease.version}
            </span>
            {latestRelease.release !== "none" && (
              <span
                className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-medium ${
                  releaseClass[latestRelease.release]
                }`}
              >
                {text.releases[latestRelease.release]}
              </span>
            )}
          </a>
          <a
            className="mb-2 -mt-1 flex min-w-0 items-center gap-1.5 text-[11px] leading-none text-[#76777c] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
            href={latestReleaseHref}
          >
            <span>{latestRelease.version}</span>
            <span aria-hidden="true">·</span>
            <time className="truncate" dateTime={latestRelease.released_at}>
              {relativeTimeLabel(latestRelease.released_at, language)}
            </time>
          </a>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <a
              aria-label={text.allReleases}
              className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#9a9ba0] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
              href={releasesHref}
            >
              {text.release}
            </a>
          </div>
          <a
            aria-label={latestRelease.title || latestRelease.version}
            className="mt-1 flex min-w-0 items-center gap-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
            href={latestReleaseHref}
            title={latestRelease.title || latestRelease.version}
          >
            <span className="min-w-0 truncate text-sm font-medium text-[#1a1918]">
              {latestRelease.title || latestRelease.version}
            </span>
            {latestRelease.release !== "none" && (
              <span
                className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-medium ${
                  releaseClass[latestRelease.release]
                }`}
              >
                {text.releases[latestRelease.release]}
              </span>
            )}
          </a>
          <div className="-mt-1 flex items-baseline gap-0.5 text-[11px] text-[#76777c]">
            <a
              className="flex min-w-0 items-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
              href={latestReleaseHref}
            >
              <span>{latestRelease.version}</span>
              <span aria-hidden="true">-</span>
              <time className="truncate" dateTime={latestRelease.released_at}>
                {relativeTimeLabel(latestRelease.released_at, language)}
              </time>
            </a>
            {releaseCount > 1 && (
              <a
                aria-label={`${text.moreReleases}: ${releaseCount - 1}`}
                className="shrink-0 text-[#4774ed] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
                href={releasesHref}
              >
                +{releaseCount - 1}
              </a>
            )}
          </div>
        </>
      )}
    </section>
  ) : null;

  const contributorsSection = project.contributors?.length ? (
    <section className="min-w-0">
      <h3 className={sectionHeadingClass}>{text.contributors}</h3>
      <div
        className={`mt-1 flex min-w-0 items-center gap-1 font-medium text-[#1a1918] ${
          isGalleryCard ? "text-[10px]" : "text-xs"
        }`}
      >
        <ContributorName
          className="min-w-0 truncate text-[#1a1918]"
          contributor={project.contributors[0]}
        />
        {project.contributors.length > 1 && (
          <button
            aria-label={text.showAllContributors}
            className="shrink-0 text-[#4774ed] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
            onClick={() =>
              onOpenDialog({
                kind: "contributors",
                items: project.contributors ?? [],
              })
            }
            type="button"
          >
            +{project.contributors.length - 1}
          </button>
        )}
      </div>
    </section>
  ) : null;

  const tech_stacksSection = project.tech_stack?.length ? (
    <section
      className={`min-w-0 ${
        isGalleryCard && project.keyword?.length ? "mt-1" : ""
      }`}
    >
      <h3 className={sectionHeadingClass}>{text.tech_stacks}</h3>
      <CompactProjectTags
        items={project.tech_stack}
        kind="tech_stack"
        language={language}
        onShowAll={() => onOpenDialog({ kind: "tech_stack", items: project.tech_stack ?? [] })}
        showAllLabel={`${text.showAll} ${text.tech_stacks.toLowerCase()}`}
        variant={isGalleryCard ? "gallery" : "github"}
      />
    </section>
  ) : null;

  const hasLeftColumn = Boolean(
    project.url || project.license_name || latestRelease || project.contributors?.length,
  );
  const hasRightColumn = Boolean(project.keyword?.length || project.tech_stack?.length);
  const useGalleryColumns =
    isGalleryCard && hasLeftColumn && hasRightColumn;

  return (
    <aside
      className={
        isGalleryCard
          ? "h-full min-w-0 overflow-hidden p-1.5"
          : "h-fit min-w-0"
      }
    >
      <h2
        className={`font-semibold text-[#1a1918] ${
          isGalleryCard ? "text-[11px]" : "text-sm"
        }`}
      >
        {text.about}
      </h2>
      <div
        className={
          isGalleryCard
            ? `mt-0.5 ${
                useGalleryColumns
                  ? "grid grid-cols-2 items-start gap-x-2"
                  : "flex flex-col gap-y-0.5"
              }`
            : "mt-3 space-y-3"
        }
      >
        {useGalleryColumns ? (
          <>
            <div className="flex min-w-0 flex-col gap-y-0.5">
              {websiteSection}
              {licenseSection}
              {latestReleaseSection}
              {contributorsSection}
            </div>
            <div className="flex min-w-0 flex-col gap-y-0.5">
              {keywordsSection}
              {tech_stacksSection}
            </div>
          </>
        ) : (
          <>
            {websiteSection}
            {licenseSection}
            {keywordsSection}
            {latestReleaseSection}
            {contributorsSection}
            {tech_stacksSection}
          </>
        )}
      </div>
    </aside>
  );
}

function ProjectChangelogHistory({
  changelogs,
  projectName,
  isPrivate,
  language,
  projectContributors,
  onOpenDialog,
}: {
  changelogs: ProjectChangelog[];
  projectName: string;
  isPrivate: boolean;
  language: Language;
  projectContributors: ProjectContributor[] | null;
  onOpenDialog: (dialog: ProjectInfoDialogData) => void;
}) {
  const text = detailText[language];
  const orderedChangelogs = useMemo(
    () =>
      [...changelogs].sort(
        (first, second) =>
          new Date(second.released_at).getTime() -
          new Date(first.released_at).getTime(),
      ),
    [changelogs],
  );
  const [activeReleaseId, setActiveReleaseId] = useState(
    orderedChangelogs[0]?.id ?? null,
  );
  const [openAssetReleaseIds, setOpenAssetReleaseIds] = useState<string[]>(() =>
    orderedChangelogs.map((entry) => entry.id),
  );

  useEffect(() => {
    const sections = orderedChangelogs
      .map((entry) => document.getElementById(`release-${entry.id}`))
      .filter((section): section is HTMLElement => section !== null);

    if (sections.length === 0) return;

    const updateActiveRelease = () => {
      const activationLine = window.innerHeight * 0.25;
      const activeSection =
        sections.reduce<HTMLElement | null>((active, section) => {
          return section.getBoundingClientRect().top <= activationLine
            ? section
            : active;
        }, null) ?? sections[0];

      setActiveReleaseId(activeSection.id.slice("release-".length));
    };
    const observer = new IntersectionObserver(updateActiveRelease, {
      rootMargin: "-25% 0px -70% 0px",
      threshold: 0,
    });

    sections.forEach((section) => observer.observe(section));
    updateActiveRelease();

    return () => observer.disconnect();
  }, [orderedChangelogs]);

  return (
    <div className="grid gap-y-4 pt-0 lg:grid-cols-[minmax(190px,0.32fr)_minmax(0,1fr)] lg:pt-0">
      <ol className="project-releases-sticky-nav hidden space-y-1 lg:-mt-px lg:sticky lg:top-16 lg:block lg:self-start lg:border-t lg:border-[#e6e5e3] lg:pt-3">
        {orderedChangelogs.map((entry) => {
          const isActive = entry.id === activeReleaseId;

          return (
            <li key={entry.id}>
              <a
                aria-current={isActive ? "location" : undefined}
                className={`flex w-full min-w-0 rounded-md border px-2 py-1.5 text-left transition-colors ${
                  isActive
                    ? "border-[#d8d7d4] bg-white"
                    : "border-transparent hover:border-[#e6e5e3] hover:bg-white"
                }`}
                href={`/${language}/projects/${encodeURIComponent(projectSlug(projectName))}/release/${releaseVersionPath(entry.version)}`}
              >
                <span
                  className={`min-w-0 break-words text-base leading-snug text-[#1a1918] ${
                    isActive ? "font-bold" : "font-medium"
                  }`}
                >
                  {entry.title || entry.version}
                </span>
              </a>
            </li>
          );
        })}
      </ol>

      <div className="min-w-0 lg:pt-3">
        <div className="divide-y divide-[#e6e5e3]">
          {orderedChangelogs.map((entry) => {
            const description =
              entry.description?.[language] || entry.description?.en || "";
            const contributors = entry.contributors?.length
              ? entry.contributors
              : projectContributors ?? [];

            return (
              <section
                className="scroll-mt-6 py-4 first:pt-0 last:pb-0 lg:scroll-mt-16 lg:py-5"
                id={`release-${entry.id}`}
                key={entry.id}
              >
                <div className="mb-2 min-w-0">
                  <div className="flex min-w-0 flex-nowrap items-center gap-1 lg:gap-2">
                    <h3 className="min-w-0 break-words text-xl font-semibold leading-snug text-[#1a1918] lg:text-2xl">
                      <a
                        className="transition-colors hover:text-[#4774ed] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
                        href={`/${language}/projects/${encodeURIComponent(projectSlug(projectName))}/release/${releaseVersionPath(entry.version)}`}
                      >
                        {entry.title || entry.version}
                      </a>
                    </h3>
                    {entry.release !== "none" && (
                      <span
                        className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-medium lg:px-2 lg:text-[10px] ${releaseClass[entry.release]}`}
                      >
                        {text.releases[entry.release]}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 min-w-0 text-xs text-[#76777c] lg:text-sm">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-1">
                      {contributors.length > 0 && (
                        <>
                          <ContributorName
                            className="font-bold text-[#454440]"
                            contributor={contributors[0]}
                          />
                          {contributors.length > 1 && (
                            <button
                              aria-label={text.showAllContributors}
                              className="font-bold text-[#4774ed] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
                              onClick={() =>
                                onOpenDialog({
                                  kind: "contributors",
                                  items: contributors,
                                })
                              }
                              type="button"
                            >
                              +{contributors.length - 1}
                            </button>
                          )}
                        </>
                      )}
                      <span>
                        {contributors.length > 0
                          ? text.releasedThis
                          : text.released}
                      </span>
                      <span>
                        <time dateTime={entry.released_at}>
                          {relativeTimeLabel(entry.released_at, language)}
                        </time>
                        {language === "zh" && contributors.length > 0 && (
                          <span>{text.releaseThisSuffix}</span>
                        )}
                        {" - "}
                        {entry.version}
                      </span>
                    </div>
                  </div>
                </div>
                {description && (
                  <MarkdownContent source={description} variant="release" />
                )}
                <div className="mt-4">
                  <button
                    aria-controls={`release-assets-${entry.id}`}
                    aria-expanded={openAssetReleaseIds.includes(entry.id)}
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-[#454440] hover:text-[#4774ed] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
                    onClick={() =>
                      setOpenAssetReleaseIds((current) =>
                        current.includes(entry.id)
                          ? current.filter((id) => id !== entry.id)
                          : [...current, entry.id],
                      )
                    }
                    type="button"
                  >
                    {openAssetReleaseIds.includes(entry.id) ? (
                      <ChevronDown aria-hidden="true" size={16} />
                    ) : (
                      <ChevronRight aria-hidden="true" size={16} />
                    )}
                    {text.assets}
                  </button>
                  {openAssetReleaseIds.includes(entry.id) && (
                    <div
                      className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3"
                      id={`release-assets-${entry.id}`}
                    >
                      {(entry.assets?.length ?? 0) > 0 ? (
                        <div className="col-span-full divide-y divide-[#e6e5e3] border-t border-[#e6e5e3]">
                          {entry.assets?.map((asset, index) => (
                            <ReleaseAssetLink
                              asset={asset}
                              href={releaseAssetPath(projectName, entry.version, asset.name)}
                              isPrivate={isPrivate}
                              key={`${asset.url}-${index}`}
                              language={language}
                            />
                          ))}
                        </div>
                      ) : (
                        <p className="col-span-full text-sm text-[#76777c]">
                          {text.noAssets}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ProjectDetailPage({
  language,
  project,
  projects,
  loading,
  error,
  onNavigate,
  onBack,
}: {
  language: Language;
  project: Project | null;
  projects: Project[];
  loading: boolean;
  error: string | null;
  onNavigate: (name: string) => void;
  onBack: () => void;
}) {
  const text = detailText[language];
  const [dialog, setDialog] = useState<ProjectInfoDialogData | null>(null);
  const releaseDownload = useReleaseDownload(language);

  if (loading) {
    return (
      <div aria-hidden="true" className="min-h-[50vh]" />
    );
  }

  if (error || !project) {
    return (
      <div className="mx-auto flex min-h-[55vh] w-full max-w-3xl flex-col items-start justify-center px-5 py-16">
        <h1 className="text-3xl font-bold tracking-tight text-[#1a1918]">{text.notFound}</h1>
        <p className="mt-3 text-[#76777c]">{text.notFoundDescription}</p>
        <button
          className="mt-6 inline-flex items-center gap-2 rounded-full border border-[#e6e5e3] bg-white px-4 py-2 text-sm text-[#1a1918]"
          onClick={onBack}
          type="button"
        >
          <ArrowLeft size={16} />
          {text.back}
        </button>
      </div>
    );
  }

  const hasMedia = Boolean(project.primary_media || project.media.length > 0);
  const hasMetadata = hasProjectMetadata(project);
  const handleLicenseDownload = (href: string, fileName: string) => {
    void releaseDownload.download(
      href,
      fileName,
      project.visibility === "private",
    ).catch((error: unknown) => {
      releaseDownload.showNotice(
        error instanceof Error ? error.message : text.downloadFailed,
      );
    });
  };
  const latestChangelog = [...project.changelogs].sort(
    (first, second) =>
      new Date(second.released_at).getTime() -
      new Date(first.released_at).getTime(),
  )[0];
  const latestContributors = latestChangelog?.contributors?.length
    ? latestChangelog.contributors
    : project.contributors ?? [];
  const latestReleaseDescription = latestChangelog
    ? latestChangelog.description?.[language] || latestChangelog.description?.en || ""
    : "";
  const latestReleaseHasSummary = Boolean(
    latestReleaseDescription &&
      plainMarkdownText(
        latestReleaseDescription.replace(/!\[[^\]]*\]\([^)]*\)/g, " "),
      ),
  );
  const projectContributors = project.contributors ?? [];
  const projectIndex = projects.findIndex(
    (candidate) => projectSlug(candidate.name) === projectSlug(project.name),
  );
  const previousProject = projectIndex > 0 ? projects[projectIndex - 1] : undefined;
  const nextProject = projectIndex >= 0 ? projects[projectIndex + 1] : undefined;
  const canShowProjectNavigation = projects.length > 0;
  const firstVisibleProjectIndex = Math.max(
    0,
    Math.min(projectIndex - 2, projects.length - 5),
  );
  const visibleProjectPages = projectIndex >= 0
    ? projects.slice(firstVisibleProjectIndex, firstVisibleProjectIndex + 5)
    : [];

  return (
    <>
    <article className="project-detail mx-auto w-full max-w-none px-0 pb-4 pt-2 md:px-5 md:pt-5 lg:-mt-2 lg:pt-0">
      <header className="border-b-0 pb-0 lg:border-b lg:border-[#e6e5e3] lg:pb-1">
        <div className="flex flex-col gap-0 lg:flex-row lg:items-end lg:justify-between lg:gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <h1 className="text-[26px] font-bold tracking-tight text-[#1a1918] sm:text-[32px] lg:leading-none">
              {project.name}
            </h1>
            {project.visibility && (
              <span className="inline-flex items-center rounded-full border border-[#e6e5e3] bg-white px-2 py-0.5 text-[11px] font-medium text-[#76777c]">
                {project.visibility}
              </span>
            )}
          </div>
          <dl className="-mt-1 flex items-center gap-1 text-xs text-[#76777c] lg:hidden">
            <div className="flex items-center gap-1">
              <dt>{text.created}</dt>
              <dd className="text-[#454440]">
                <time dateTime={project.created_at}>
                  {dateLabel(project.created_at, language)}
                </time>
                <span aria-hidden="true"> - </span>
                {project.completed_at ? (
                  <time dateTime={project.completed_at}>
                    {dateLabel(project.completed_at, language)}
                  </time>
                ) : (
                  text.ongoing
                )}
              </dd>
            </div>
          </dl>
          <dl className="hidden flex-wrap items-center gap-x-6 gap-y-1 text-xs text-[#76777c] lg:flex lg:justify-end">
            <div className="flex items-center gap-1.5">
              <dt>{text.created}</dt>
              <dd className="text-[#454440]">{dateLabel(project.created_at, language)}</dd>
            </div>
            <div className="flex items-center gap-1.5">
              <dt>{text.completed}</dt>
              <dd className="text-[#454440]">
                {project.completed_at ? dateLabel(project.completed_at, language) : text.ongoing}
              </dd>
            </div>
          </dl>
        </div>
      </header>

      <div
        className={`mt-2 grid grid-cols-1 items-start gap-6 lg:mt-6 ${
          hasMedia
            ? "lg:grid-cols-[minmax(0,690px)_minmax(280px,1fr)]"
            : ""
        }`}
      >
        {(hasMedia || hasMetadata) && (
          <MediaGallery
            key={project.id}
            language={language}
            onOpenDialog={setDialog}
            onDownloadLicense={handleLicenseDownload}
            project={project}
          />
        )}
        {hasMetadata && (
          <div className="hidden lg:block">
            <ProjectMetadata
              language={language}
              onOpenDialog={setDialog}
              onDownloadLicense={handleLicenseDownload}
              project={project}
            />
          </div>
        )}
      </div>

      <section
        className="mt-4 pb-1 md:pb-3 lg:pb-0"
        onClick={(event) => {
          if (!(event.target instanceof Element)) return;
          const anchor = event.target.closest("a");
          const href = anchor?.getAttribute("href");
          if (!anchor || !href || !isReleaseDownloadHref(href)) return;
          event.preventDefault();
          event.stopPropagation();
          void releaseDownload.download(
            href,
            releaseDownloadFileName(href),
            project.visibility === "private",
          ).catch((error: unknown) => {
            releaseDownload.showNotice(
              error instanceof Error
                ? error.message
                : text.downloadFailed,
            );
          });
        }}
      >
        <MarkdownContent source={projectDescription(project, language)} />
        {latestChangelog && (
          <section className="mt-3 lg:hidden">
            <h2 className="mb-2 text-lg font-semibold tracking-tight text-[#1a1918]">
              {text.latestRelease}
            </h2>
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
                <a
                  className="min-w-0 break-words text-base font-semibold leading-5 text-[#1a1918] hover:text-[#4774ed]"
                  href={`/${language}/projects/${encodeURIComponent(projectSlug(project.name))}/release/${releaseVersionPath(latestChangelog.version)}`}
                >
                  {latestChangelog.title || latestChangelog.version}
                </a>
                {latestChangelog.release !== "none" && (
                  <span
                    className={`shrink-0 rounded-full border px-1.5 py-0 text-[9px] font-medium leading-4 ${releaseClass[latestChangelog.release]}`}
                  >
                    {text.releases[latestChangelog.release]}
                  </span>
                )}
              </div>
              <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1 text-xs leading-4 text-[#76777c]">
                {latestContributors.length > 0 && (
                  <>
                    <ContributorName
                      className="font-semibold text-[#454440]"
                      contributor={latestContributors[0]}
                    />
                    {latestContributors.length > 1 && (
                      <button
                        aria-label={text.showAllContributors}
                        className="font-semibold text-[#4774ed] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
                        onClick={() =>
                          setDialog({
                            kind: "contributors",
                            items: latestContributors,
                          })
                        }
                        type="button"
                      >
                        +{latestContributors.length - 1}
                      </button>
                    )}
                  </>
                )}
                <span>
                  {latestContributors.length > 0 ? text.releasedThis : text.released}
                </span>
                <time dateTime={latestChangelog.released_at}>
                  {relativeTimeLabel(latestChangelog.released_at, language)}
                </time>
                {language === "zh" && latestContributors.length > 0 && (
                  <span>{text.releaseThisSuffix}</span>
                )}
                <span>- {latestChangelog.version}</span>
              </div>
              {latestReleaseHasSummary && (
                <MarkdownSummary source={latestReleaseDescription} />
              )}
            </div>
          </section>
        )}
        <div className="mt-1 flex justify-end md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-center">
          {canShowProjectNavigation && (
            <nav
              aria-label={text.projectNavigation}
              className="hidden items-center gap-3 md:col-start-2 md:flex md:translate-y-2"
            >
              <button
                aria-label={
                  previousProject
                    ? `${text.previousProject}: ${previousProject.name}`
                    : text.noPreviousProject
                }
                className="inline-flex items-center gap-1 px-1 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-[#76777c] transition-colors hover:text-[#1a1918] focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed] disabled:cursor-not-allowed disabled:text-[#c9c7c3]"
                disabled={!previousProject}
                onClick={() => {
                  if (previousProject) onNavigate(previousProject.name);
                }}
                type="button"
              >
                <ChevronLeft aria-hidden="true" size={14} />
                {text.previousShort}
              </button>
              <div className="flex items-center gap-2">
                {visibleProjectPages.map((pageProject, index) => {
                  const pageNumber = firstVisibleProjectIndex + index + 1;
                  const isCurrentPage = pageNumber === projectIndex + 1;

                  return (
                    <button
                      aria-current={isCurrentPage ? "page" : undefined}
                      aria-label={`${text.projectPage} ${pageNumber}: ${pageProject.name}`}
                      className={`min-w-5 px-1 py-1 text-center text-xs transition-colors focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed] disabled:cursor-default ${
                        isCurrentPage
                          ? "font-semibold text-[#1a1918] underline underline-offset-4"
                          : "text-[#76777c] hover:text-[#1a1918]"
                      }`}
                      disabled={isCurrentPage}
                      key={pageProject.id}
                      onClick={() => onNavigate(pageProject.name)}
                      type="button"
                    >
                      {pageNumber}
                    </button>
                  );
                })}
              </div>
              <button
                aria-label={
                  nextProject
                    ? `${text.nextProject}: ${nextProject.name}`
                    : text.noNextProject
                }
                className="inline-flex items-center gap-1 px-1 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-[#76777c] transition-colors hover:text-[#1a1918] focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed] disabled:cursor-not-allowed disabled:text-[#c9c7c3]"
                disabled={!nextProject}
                onClick={() => {
                  if (nextProject) onNavigate(nextProject.name);
                }}
                type="button"
              >
                {text.nextShort}
                <ChevronRight aria-hidden="true" size={14} />
              </button>
            </nav>
          )}
          <div className="flex flex-col items-end gap-0.5 text-xs text-[#76777c] md:col-start-3 md:justify-self-end">
            <div className="flex items-center gap-1">
              {projectContributors.length > 0 ? (
                <>
                  <span>{text.createdBy}</span>
                  <ContributorName
                    className="font-medium text-[#454440]"
                    contributor={projectContributors[0]}
                  />
                  {projectContributors.length > 1 && (
                    <button
                      aria-label={text.showAllContributors}
                      className="font-medium text-[#4774ed] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
                      onClick={() =>
                        setDialog({
                          kind: "contributors",
                          items: projectContributors,
                        })
                      }
                      type="button"
                    >
                      +{projectContributors.length - 1}
                    </button>
                  )}
                </>
              ) : (
                <span>{text.created}</span>
              )}
            </div>
            <time className="text-[#9a9ba0]" dateTime={project.created_at}>
              {dateLabel(project.created_at, language)}
            </time>
          </div>
        </div>
      </section>

    </article>
    <ProjectInfoDialog
      dialog={dialog}
      language={language}
      onClose={() => setDialog(null)}
    />
    <PrivateReleaseDownloadDialog {...releaseDownload.dialogProps} />
    {releaseDownload.notice && (
      <div
        aria-live="polite"
        className="fixed bottom-2 right-2 z-[110] flex max-w-[calc(100vw-1rem)] items-center gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm text-red-700 shadow-md sm:bottom-4 sm:right-4"
        role="alert"
      >
        <span>{releaseDownload.notice}</span>
        <button
          aria-label={language === "en" ? "Close" : "关闭"}
          className="shrink-0 text-red-700"
          onClick={releaseDownload.clearNotice}
          type="button"
        >
          <X aria-hidden="true" size={16} />
        </button>
      </div>
    )}
    </>
  );
}

function ProjectReleaseDetailContent({
  entry,
  language,
  project,
  onOpenDialog,
}: {
  entry: ProjectChangelog;
  language: Language;
  project: Project;
  onOpenDialog: (dialog: ProjectInfoDialogData) => void;
}) {
  const text = detailText[language];
  const [assetsOpen, setAssetsOpen] = useState(true);
  const description =
    entry.description?.[language] || entry.description?.en || "";
  const contributors = entry.contributors?.length
    ? entry.contributors
    : project.contributors ?? [];

  return (
    <div className="min-w-0">
      <div className="mb-2 lg:mb-3">
        <div className="flex min-w-0 flex-nowrap items-center gap-1 lg:gap-2">
          <h2 className="min-w-0 break-words text-xl font-semibold leading-snug text-[#1a1918] lg:text-2xl">
            {entry.title || entry.version}
          </h2>
          {entry.release !== "none" && (
            <span
              className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9px] font-medium lg:px-2 lg:text-[10px] ${releaseClass[entry.release]}`}
            >
              {text.releases[entry.release]}
            </span>
          )}
        </div>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-[#76777c] lg:text-sm">
          {contributors.length > 0 && (
            <>
              <ContributorName
                className="font-bold text-[#454440]"
                contributor={contributors[0]}
              />
              {contributors.length > 1 && (
                <button
                  aria-label={text.showAllContributors}
                  className="font-bold text-[#4774ed] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
                  onClick={() =>
                    onOpenDialog({
                      kind: "contributors",
                      items: contributors,
                    })
                  }
                  type="button"
                >
                  +{contributors.length - 1}
                </button>
              )}
            </>
          )}
          <span>
            {contributors.length > 0 ? text.releasedThis : text.released}
          </span>
          <time dateTime={entry.released_at}>
            {relativeTimeLabel(entry.released_at, language)}
          </time>
          {language === "zh" && contributors.length > 0 && (
            <span>{text.releaseThisSuffix}</span>
          )}
          <span>- {entry.version}</span>
        </div>
      </div>
      {description && (
        <MarkdownContent source={description} variant="release-detail" />
      )}
      <div className="mt-4">
        <button
          aria-controls={`release-detail-assets-${entry.id}`}
          aria-expanded={assetsOpen}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#454440] hover:text-[#4774ed] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
          onClick={() => setAssetsOpen((open) => !open)}
          type="button"
        >
          {assetsOpen ? (
            <ChevronDown aria-hidden="true" size={16} />
          ) : (
            <ChevronRight aria-hidden="true" size={16} />
          )}
          {text.assets}
        </button>
        {assetsOpen && (
          <div
            className="mt-3"
            id={`release-detail-assets-${entry.id}`}
          >
            {(entry.assets?.length ?? 0) > 0 ? (
              <div className="divide-y divide-[#e6e5e3] border-t border-[#e6e5e3]">
                {entry.assets?.map((asset, index) => (
                  <ReleaseAssetLink
                    asset={asset}
                    href={releaseAssetPath(project.name, entry.version, asset.name)}
                    isPrivate={project.visibility === "private"}
                    key={`${asset.url}-${index}`}
                    language={language}
                  />
                ))}
              </div>
            ) : (
              <p className="text-sm text-[#76777c]">{text.noAssets}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function ProjectReleaseDetailPage({
  language,
  project,
  loading,
  error,
  releaseVersion,
  onBackToReleases,
  onBackToProject,
}: {
  language: Language;
  project: Project | null;
  loading: boolean;
  error: string | null;
  releaseVersion: string | null;
  onBackToReleases: () => void;
  onBackToProject: () => void;
}) {
  const text = detailText[language];
  const [dialog, setDialog] = useState<ProjectInfoDialogData | null>(null);

  if (loading) {
    return (
      <div aria-hidden="true" className="min-h-[50vh]" />
    );
  }

  if (error || !project) {
    return (
      <div className="mx-auto flex min-h-[55vh] w-full max-w-3xl flex-col items-start justify-center px-5 py-16">
        <h1 className="text-3xl font-bold tracking-tight text-[#1a1918]">
          {text.notFound}
        </h1>
        <button className="mt-6 inline-flex items-center gap-2 text-sm" onClick={onBackToProject} type="button">
          <ArrowLeft size={14} />
          {text.backToProject}
        </button>
      </div>
    );
  }

  const selectedRelease = releaseVersion === "latest"
    ? [...project.changelogs].sort(
        (first, second) =>
          new Date(second.released_at).getTime() -
          new Date(first.released_at).getTime(),
      )[0]
    : project.changelogs.find((entry) => entry.version === releaseVersion);

  if (!selectedRelease) {
    return (
      <article className="project-detail mx-auto w-full max-w-none px-0 pb-4 pt-3 md:px-5 md:pt-5 lg:-mt-2 lg:pt-0">
        <nav aria-label={language === "en" ? "Release breadcrumb" : "版本面包屑"} className="hidden items-center gap-2 border-b border-[#e6e5e3] pb-3 text-sm text-[#76777c] lg:flex">
          <button
            className="font-medium text-[#454440] hover:text-[#4774ed] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
            onClick={onBackToReleases}
            type="button"
          >
            {text.release}
          </button>
          <span aria-hidden="true">/</span>
          <span className="text-[#1a1918]">{releaseVersion}</span>
        </nav>
        <p className="py-8 text-sm text-[#76777c]">
          {language === "en" ? "Release not found." : "未找到此版本。"}
        </p>
      </article>
    );
  }

  return (
    <article className="project-detail mx-auto w-full max-w-[1120px] px-0 pb-0 pt-2 md:px-0 md:pt-5 lg:-mt-2 lg:pt-0">
      <nav aria-label={language === "en" ? "Release breadcrumb" : "版本面包屑"} className="hidden items-center gap-2 border-b border-[#e6e5e3] pb-3 text-sm text-[#76777c] lg:flex">
        <button
          className="font-medium text-[#454440] hover:text-[#4774ed] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
          onClick={onBackToReleases}
          type="button"
        >
          {text.release}
        </button>
        <span aria-hidden="true">/</span>
        <span className="text-[#1a1918]">{selectedRelease.version}</span>
      </nav>
      <div className="mt-0 lg:mt-6">
        <ProjectReleaseDetailContent
          entry={selectedRelease}
          language={language}
          onOpenDialog={setDialog}
          project={project}
        />
      </div>
      <ProjectInfoDialog
        dialog={dialog}
        language={language}
        onClose={() => setDialog(null)}
      />
    </article>
  );
}

export function ProjectReleasesPage({
  language,
  project,
  loading,
  error,
  releaseVersion,
  onBackToProject,
  onProjectsBack,
}: {
  language: Language;
  project: Project | null;
  loading: boolean;
  error: string | null;
  releaseVersion: string | null;
  onBackToProject: () => void;
  onProjectsBack: () => void;
}) {
  const text = detailText[language];
  const [dialog, setDialog] = useState<ProjectInfoDialogData | null>(null);

  if (loading) {
    return (
      <div aria-hidden="true" className="min-h-[50vh]" />
    );
  }

  if (error || !project) {
    return (
      <div className="mx-auto flex min-h-[55vh] w-full max-w-3xl flex-col items-start justify-center px-5 py-16">
        <h1 className="text-3xl font-bold tracking-tight text-[#1a1918]">
          {text.notFound}
        </h1>
        <p className="mt-3 text-[#76777c]">{text.notFoundDescription}</p>
        <button
          className="mt-6 inline-flex items-center gap-2 rounded-full border border-[#e6e5e3] bg-white px-4 py-2 text-sm text-[#1a1918]"
          onClick={onProjectsBack}
          type="button"
        >
          <ArrowLeft size={16} />
          {text.back}
        </button>
      </div>
    );
  }

  return (
    <>
      <article className="project-detail mx-auto w-full max-w-none px-0 pb-0 pt-2 md:px-5 md:pt-5 lg:-mt-2 lg:pt-0">
        <header className="project-releases-sticky-header hidden border-b border-[#c9c7c3] bg-[#fbfaf8] py-2 lg:sticky lg:top-0 lg:z-10 lg:block">
          <div className="flex items-end justify-between gap-4">
            <h1 className="min-w-0 text-[26px] font-bold tracking-tight text-[#1a1918] sm:text-[32px] lg:leading-none">
              <button
                className="block max-w-full truncate text-left transition-colors hover:text-[#4774ed] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
                onClick={onBackToProject}
                type="button"
              >
                {project.name}
              </button>
            </h1>
            <h2 className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#9a9ba0]">
              {text.release}
            </h2>
          </div>
        </header>
        <div className="mt-0 lg:mt-4">
          {project.changelogs.length > 0 ? (
            <ProjectChangelogHistory
              changelogs={project.changelogs}
              key={`${project.id}-${releaseVersion ?? "all"}`}
              language={language}
              onOpenDialog={setDialog}
              projectContributors={project.contributors}
              projectName={project.name}
              isPrivate={project.visibility === "private"}
            />
          ) : (
            <p className="py-8 text-sm text-[#76777c]">
              {language === "en" ? "No releases yet." : "暂无版本记录。"}
            </p>
          )}
        </div>
      </article>
      <ProjectInfoDialog
        dialog={dialog}
        language={language}
        onClose={() => setDialog(null)}
      />
    </>
  );
}

function ProjectInfoDialog({
  dialog,
  language,
  onClose,
}: {
  dialog: ProjectInfoDialogData | null;
  language: Language;
  onClose: () => void;
}) {
  const text = detailText[language];

  useEffect(() => {
    if (!dialog) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [dialog, onClose]);

  if (!dialog) return null;

  const title =
    dialog.kind === "keyword"
      ? text.keywords
      : dialog.kind === "tech_stack"
        ? text.tech_stacks
        : text.contributors;

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/30 p-4"
      onClick={onClose}
      role="presentation"
    >
      <section
        aria-labelledby="project-info-dialog-title"
        aria-modal="true"
        className="max-h-[80vh] w-full max-w-md overflow-y-auto rounded-xl border border-[#e6e5e3] bg-white p-4 shadow-xl sm:p-5"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <header className="mb-4 flex items-center justify-between gap-4">
          <h2
            className="text-base font-semibold text-[#1a1918]"
            id="project-info-dialog-title"
          >
            {title}
          </h2>
          <button
            aria-label={text.close}
            autoFocus
            className="rounded-md p-1 text-[#76777c] transition-colors hover:bg-[#f3f2ef] hover:text-[#1a1918] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed]"
            onClick={onClose}
            type="button"
          >
            <X size={18} />
          </button>
        </header>
        {dialog.kind === "contributors" ? (
          <ul className="space-y-2">
            {dialog.items.map((contributor) => (
              <li
                className="text-sm font-medium text-[#454440]"
                key={`${contributor.name}-${contributor.url ?? ""}`}
              >
                <ContributorName
                  className="text-[#454440]"
                  contributor={contributor}
                />
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex flex-wrap gap-2">
            {dialog.items.map((item) => (
              <ProjectTag
                key={item}
                kind={dialog.kind}
                language={language}
                value={item}
                variant="github"
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
