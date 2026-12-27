import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { ArrowLeft, ArrowUpRight, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { MarkdownContent } from "../components/MarkdownContent";
import type { Language } from "../types/projects";
import type { BlogPost } from "../types/blog";
import "./BlogPage.css";

type BlogPageProps = {
  language: Language;
  slug: string | null;
  onNavigate: (slug: string) => void;
  onBack: () => void;
};

const copy = {
  en: {
    title: "Notes from Neverlabs",
    description: "Ideas, experiments, and notes on building useful software.",
    search: "Search articles",
    allTags: "All topics",
    featuredOnly: "Featured only",
    featured: "Featured",
    moreStories: "More stories",
    recommendedReading: "Recommended reading",
    readMore: "Read article",
    noPosts: "No published posts yet",
    noPostsDescription: "New notes will appear here when they are ready.",
    noResults: "No matching articles",
    noResultsDescription: "Try a different search or filter.",
    loading: "Loading articles…",
    loadError: "Unable to load blog posts. Please try again.",
    retry: "Try again",
    back: "Back to blog",
    notFound: "Article not found",
    notFoundDescription: "This article may have been moved or is no longer published.",
    clear: "Clear search",
    previousPost: "Previous article",
    nextPost: "Next article",
    previousShort: "Prev",
    nextShort: "Next",
    noPreviousPost: "No previous article",
    noNextPost: "No next article",
    postPage: "Article page",
    blogNavigation: "Blog article navigation",
  },
  zh: {
    title: "Neverlabs 笔记",
    description: "关于构建实用软件的想法、实验与记录。",
    search: "搜索文章",
    allTags: "所有主题",
    featuredOnly: "仅看精选",
    featured: "精选",
    moreStories: "更多文章",
    recommendedReading: "相关阅读",
    readMore: "阅读文章",
    noPosts: "暂无已发布文章",
    noPostsDescription: "新文章发布后会显示在这里。",
    noResults: "没有找到匹配文章",
    noResultsDescription: "请尝试其他搜索或筛选条件。",
    loading: "正在加载文章…",
    loadError: "无法加载博客文章，请重试。",
    retry: "重试",
    back: "返回博客",
    notFound: "文章未找到",
    notFoundDescription: "文章可能已移动或不再发布。",
    clear: "清除搜索",
    previousPost: "上一篇文章",
    nextPost: "下一篇文章",
    previousShort: "上一个",
    nextShort: "下一个",
    noPreviousPost: "没有上一篇文章",
    noNextPost: "没有下一篇文章",
    postPage: "文章页",
    blogNavigation: "文章导航",
  },
} as const;

function localizedText(
  value: Record<Language, string> | null | undefined,
  language: Language,
): string {
  return value?.[language] || value?.en || value?.zh || "";
}

function formattedDate(value: string | null, language: Language): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
}

function postHref(language: Language, slug: string): string {
  return `/${language}/blog/${encodeURIComponent(slug)}`;
}

function coverImageSource(value: string): string {
  return /^https?:\/\//i.test(value) || value.startsWith("/")
    ? value
    : `/${value}`;
}

function recommendPosts(post: BlogPost, candidates: BlogPost[]): BlogPost[] {
  return candidates
    .filter((candidate) => candidate.id !== post.id)
    .map((candidate, index) => ({
      candidate,
      index,
      sharedTags: candidate.tags.filter((item) => post.tags.includes(item)).length,
    }))
    .sort((a, b) => b.sharedTags - a.sharedTags || a.index - b.index)
    .slice(0, 3)
    .map(({ candidate }) => candidate);
}

export function BlogPage({ language, slug, onNavigate, onBack }: BlogPageProps) {
  const text = copy[language];
  const [posts, setPosts] = useState<BlogPost[]>([]);
  const [post, setPost] = useState<BlogPost | null>(null);
  const [recommendedPosts, setRecommendedPosts] = useState<BlogPost[]>([]);
  const [navigationPosts, setNavigationPosts] = useState<BlogPost[]>([]);
  const [loadState, setLoadState] = useState<
    "loading" | "ready" | "error" | "not-found"
  >("loading");
  const [search, setSearch] = useState("");
  const [tag, setTag] = useState("");
  const [featuredOnly, setFeaturedOnly] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setPosts([]);
    setPost(null);
    setRecommendedPosts([]);
    setNavigationPosts([]);
    setLoadState("loading");
    const endpoint = slug
      ? `/api/blog?slug=${encodeURIComponent(slug)}`
      : "/api/blog";

    void fetch(endpoint, { signal: controller.signal })
      .then(async (response) => {
        if (response.status === 404 && slug) {
          setLoadState("not-found");
          return;
        }
        if (!response.ok) {
          throw new Error(`Blog API returned ${response.status}.`);
        }
        const data = (await response.json()) as BlogPost | BlogPost[];
        if (slug) {
          if (!data || Array.isArray(data)) {
            throw new Error("Blog API returned an invalid article.");
          }
          setPost(data);
          void fetch("/api/blog", { signal: controller.signal })
            .then(async (response) => {
              if (!response.ok) {
                throw new Error(`Blog recommendations API returned ${response.status}.`);
              }
              const recommendations = (await response.json()) as BlogPost[];
              if (!Array.isArray(recommendations)) {
                throw new Error("Blog API returned an invalid recommendations list.");
              }
              setNavigationPosts(recommendations);
              setRecommendedPosts(recommendPosts(data, recommendations));
            })
            .catch((error: unknown) => {
              if (controller.signal.aborted) return;
              console.error("Unable to load blog recommendations:", error);
            });
        } else {
          if (!Array.isArray(data)) {
            throw new Error("Blog API returned an invalid article list.");
          }
          setPosts(data);
        }
        setLoadState("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.error("Unable to load blog data:", error);
        setLoadState("error");
      });

    return () => controller.abort();
  }, [reloadKey, slug]);

  const tags = useMemo(
    () => [...new Set(posts.flatMap((item) => item.tags ?? []))].sort((a, b) =>
      a.localeCompare(b, language),
    ),
    [language, posts],
  );
  const normalizedSearch = search.trim().toLocaleLowerCase(language);
  const filteredPosts = posts.filter((item) =>
    (!tag || item.tags.includes(tag)) &&
    (!featuredOnly || item.featured) &&
    (!normalizedSearch || [
      localizedText(item.title, language),
      localizedText(item.excerpt, language),
      ...item.tags,
    ].join(" ").toLocaleLowerCase(language).includes(normalizedSearch)),
  );

  const handlePostClick = (
    event: MouseEvent<HTMLAnchorElement>,
    targetSlug: string,
  ) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) return;
    event.preventDefault();
    onNavigate(targetSlug);
  };

  const leadPost = filteredPosts.find((item) => item.featured) ?? filteredPosts[0] ?? null;
  const otherPosts = leadPost
    ? filteredPosts.filter((item) => item.id !== leadPost.id)
    : [];
  const moreStories = otherPosts.slice(0, 3);
  const feedPosts = otherPosts.slice(3);

  const renderBlogCard = (
    item: BlogPost,
    variant: "lead" | "popular" | "feed",
  ) => {
    const itemTitle = localizedText(item.title, language);
    const itemExcerpt = localizedText(item.excerpt, language);
    const date = formattedDate(item.published_at, language);
    const href = postHref(language, item.slug);
    return (
      <article className={`blog-card blog-card--${variant}`} key={item.id}>
        <a
          aria-label={`${text.readMore}: ${itemTitle}`}
          className="blog-card-link"
          href={href}
          onClick={(event) => handlePostClick(event, item.slug)}
        >
          {item.cover_image ? (
            <img
              alt=""
              className="blog-card-cover"
              loading="lazy"
              src={coverImageSource(item.cover_image)}
            />
          ) : (
            <div aria-hidden="true" className="blog-card-cover-placeholder" />
          )}
          <div className="blog-card-content">
            <div className="blog-card-meta">
              {item.tags[0] && <span className="blog-card-category">{item.tags[0]}</span>}
              {item.featured && <span className="blog-featured-mark">{text.featured}</span>}
              {date && <time dateTime={item.published_at ?? undefined}>{date}</time>}
            </div>
            <h2>{itemTitle}</h2>
            {itemExcerpt && <p>{itemExcerpt}</p>}
            <div className="blog-card-bottom">
              <div className="blog-tags">
                {item.tags.map((itemTag) => <span key={itemTag}>{itemTag}</span>)}
              </div>
              <span className="blog-read-more">{text.readMore}<ArrowUpRight size={15} /></span>
            </div>
          </div>
        </a>
      </article>
    );
  };

  if (loadState === "loading") {
    return (
      <section aria-live="polite" className="blog-state">
        <span className="blog-state-mark" />
        <p>{text.loading}</p>
      </section>
    );
  }

  if (loadState === "error") {
    return (
      <section aria-live="polite" className="blog-state">
        <h1>{text.loadError}</h1>
        <button className="blog-back-link" onClick={() => setReloadKey((key) => key + 1)} type="button">
          {text.retry}
        </button>
      </section>
    );
  }

  if (slug) {
    if (loadState === "not-found" || !post) {
      return (
        <section aria-live="polite" className="blog-state">
          <h1>{text.notFound}</h1>
          <p>{text.notFoundDescription}</p>
          <button className="blog-back-link" onClick={onBack} type="button">
            <ArrowLeft size={15} /> {text.back}
          </button>
        </section>
      );
    }

    const title = localizedText(post.title, language);
    const publishedDate = formattedDate(post.published_at, language);
    const postIndex = navigationPosts.findIndex((item) => item.id === post.id);
    const previousPost = postIndex > 0 ? navigationPosts[postIndex - 1] : undefined;
    const nextPost = postIndex >= 0 ? navigationPosts[postIndex + 1] : undefined;
    const canShowBlogNavigation = navigationPosts.length > 0;
    const firstVisiblePostIndex = Math.max(
      0,
      Math.min(postIndex - 2, navigationPosts.length - 5),
    );
    const visiblePostPages = postIndex >= 0
      ? navigationPosts.slice(firstVisiblePostIndex, firstVisiblePostIndex + 5)
      : [];
    return (
      <article className={`blog-article${recommendedPosts.length ? " blog-article--with-recommendations" : ""}`}>
        <div className="blog-article-main">
          <header className="blog-article-header">
            <div className="blog-article-meta">
              {publishedDate && <time dateTime={post.published_at ?? undefined}>{publishedDate}</time>}
              {post.featured && <span className="blog-featured-mark">{text.featured}</span>}
            </div>
            <h1>{title}</h1>
            {localizedText(post.excerpt, language) && (
              <p className="blog-article-excerpt">{localizedText(post.excerpt, language)}</p>
            )}
            {post.tags.length > 0 && (
              <div className="blog-tags" aria-label={language === "zh" ? "文章标签" : "Article tags"}>
                {post.tags.map((item) => <span key={item}>{item}</span>)}
              </div>
            )}
          </header>
          {post.cover_image && (
            <img
              alt=""
              className="blog-article-cover"
              src={coverImageSource(post.cover_image)}
            />
          )}
          <div className="blog-article-content">
            <MarkdownContent source={localizedText(post.content, language)} />
          </div>
          {canShowBlogNavigation && (
            <div className="mt-8 flex items-center justify-center">
              <nav aria-label={text.blogNavigation} className="flex items-center gap-3">
                <button
                  aria-label={previousPost
                    ? `${text.previousPost}: ${localizedText(previousPost.title, language)}`
                    : text.noPreviousPost}
                  className="inline-flex items-center gap-1 px-1 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-[#76777c] transition-colors hover:text-[#1a1918] focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed] disabled:cursor-not-allowed disabled:text-[#c9c7c3]"
                  disabled={!previousPost}
                  onClick={() => {
                    if (previousPost) onNavigate(previousPost.slug);
                  }}
                  type="button"
                >
                  <ChevronLeft aria-hidden="true" size={14} />
                  {text.previousShort}
                </button>
                <div className="flex items-center gap-2">
                  {visiblePostPages.map((pagePost, index) => {
                    const pageNumber = firstVisiblePostIndex + index + 1;
                    const isCurrentPage = pageNumber === postIndex + 1;
                    return (
                      <button
                        aria-current={isCurrentPage ? "page" : undefined}
                        aria-label={`${text.postPage} ${pageNumber}: ${localizedText(pagePost.title, language)}`}
                        className={`min-w-5 px-1 py-1 text-center text-xs transition-colors focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed] disabled:cursor-default ${isCurrentPage ? "font-semibold text-[#1a1918] underline underline-offset-4" : "text-[#76777c] hover:text-[#1a1918]"}`}
                        disabled={isCurrentPage}
                        key={pagePost.id}
                        onClick={() => onNavigate(pagePost.slug)}
                        type="button"
                      >
                        {pageNumber}
                      </button>
                    );
                  })}
                </div>
                <button
                  aria-label={nextPost
                    ? `${text.nextPost}: ${localizedText(nextPost.title, language)}`
                    : text.noNextPost}
                  className="inline-flex items-center gap-1 px-1 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-[#76777c] transition-colors hover:text-[#1a1918] focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed] disabled:cursor-not-allowed disabled:text-[#c9c7c3]"
                  disabled={!nextPost}
                  onClick={() => {
                    if (nextPost) onNavigate(nextPost.slug);
                  }}
                  type="button"
                >
                  {text.nextShort}
                  <ChevronRight aria-hidden="true" size={14} />
                </button>
              </nav>
            </div>
          )}
        </div>
        {recommendedPosts.length > 0 && (
          <aside aria-labelledby="blog-recommendations-heading" className="blog-recommendations">
            <h2 id="blog-recommendations-heading">{text.recommendedReading}</h2>
            <div className="blog-recommendations-list">
              {recommendedPosts.map((item) => {
                const itemTitle = localizedText(item.title, language);
                const itemExcerpt = localizedText(item.excerpt, language);
                const date = formattedDate(item.published_at, language);
                return (
                  <a
                    aria-label={`${text.readMore}: ${itemTitle}`}
                    className="blog-recommendation"
                    href={postHref(language, item.slug)}
                    key={item.id}
                    onClick={(event) => handlePostClick(event, item.slug)}
                  >
                    {item.cover_image ? (
                      <img alt="" src={coverImageSource(item.cover_image)} loading="lazy" />
                    ) : (
                      <span aria-hidden="true" className="blog-recommendation-placeholder" />
                    )}
                    <span className="blog-recommendation-content">
                      <span className="blog-recommendation-meta">
                        {item.tags[0] && <span>{item.tags[0]}</span>}
                        {date && <time dateTime={item.published_at ?? undefined}>{date}</time>}
                      </span>
                      <strong>{itemTitle}</strong>
                      {itemExcerpt && <span className="blog-recommendation-excerpt">{itemExcerpt}</span>}
                    </span>
                  </a>
                );
              })}
            </div>
          </aside>
        )}
      </article>
    );
  }

  const hasPublishedPosts = posts.length > 0;
  return (
    <section className="blog-list-page">
      <header className="blog-list-header">
        <h1>{text.title}</h1>
        <p>{text.description}</p>
      </header>

      {hasPublishedPosts && (
        <div className="blog-filters">
          <label className="blog-search">
            <Search aria-hidden="true" size={16} />
            <input
              aria-label={text.search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={text.search}
              type="search"
              value={search}
            />
            {search && (
              <button
                aria-label={text.clear}
                onClick={() => setSearch("")}
                type="button"
              >
                ×
              </button>
            )}
          </label>
          <select
            aria-label={text.allTags}
            onChange={(event) => setTag(event.target.value)}
            value={tag}
          >
            <option value="">{text.allTags}</option>
            {tags.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <label className="blog-featured-filter">
            <input
              checked={featuredOnly}
              onChange={(event) => setFeaturedOnly(event.target.checked)}
              type="checkbox"
            />
            {text.featuredOnly}
          </label>
        </div>
      )}

      {!hasPublishedPosts ? (
        <div className="blog-empty">
          <h2>{text.noPosts}</h2>
          <p>{text.noPostsDescription}</p>
        </div>
      ) : filteredPosts.length === 0 ? (
        <div className="blog-empty">
          <h2>{text.noResults}</h2>
          <p>{text.noResultsDescription}</p>
        </div>
      ) : (
        <>
          <div className={`blog-editorial-layout${moreStories.length === 0 ? " blog-editorial-layout--single" : ""}`}>
            {leadPost && renderBlogCard(leadPost, "lead")}
            {moreStories.length > 0 && (
              <aside aria-labelledby="blog-more-stories-heading" className="blog-more-stories">
                <h2 id="blog-more-stories-heading">{text.moreStories}</h2>
                <div className="blog-more-stories-list">
                  {moreStories.map((item) => renderBlogCard(item, "popular"))}
                </div>
              </aside>
            )}
          </div>
          {feedPosts.length > 0 && <hr className="blog-featured-divider" />}
          {feedPosts.length > 0 && (
            <div className="blog-post-grid">
              {feedPosts.map((item) => renderBlogCard(item, "feed"))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
