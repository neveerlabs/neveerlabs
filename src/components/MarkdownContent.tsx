import { useState } from "react";
import type { CSSProperties } from "react";
import { Play } from "lucide-react";
import ReactMarkdown, { type Components } from "react-markdown";
import type { Root, RootContent } from "hast";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, {
  defaultSchema,
  type Options as SanitizeSchema,
} from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { isVideoMedia, MediaLightbox } from "./MediaThumbnail";

const cssLength =
  /^(?:0|(?:\d{1,4}(?:\.\d{1,2})?)(?:px|%|em|rem|vw|vh))$/i;
const namedColors = new Set([
  "aqua",
  "black",
  "blue",
  "fuchsia",
  "gray",
  "green",
  "grey",
  "lime",
  "maroon",
  "navy",
  "olive",
  "orange",
  "purple",
  "red",
  "silver",
  "teal",
  "transparent",
  "white",
  "yellow",
]);

function isSafeLength(value: string, allowAuto = false): boolean {
  const normalized = value.trim().toLowerCase();
  if (allowAuto && ["auto", "fit-content", "max-content", "min-content"].includes(normalized)) {
    return true;
  }
  if (!cssLength.test(normalized)) return false;

  const amount = Number.parseFloat(normalized);
  const unit = normalized.match(/[a-z%]+$/)?.[0];
  const maximum = unit === "px" ? 4096 : 100;
  return amount <= maximum;
}

function isPercentage(value: CSSProperties["width"]): value is string {
  return typeof value === "string" && /^\d+(?:\.\d+)?%$/.test(value);
}

function isSafeColor(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return (
    namedColors.has(normalized) ||
    /^#[\da-f]{3,8}$/i.test(normalized) ||
    /^(?:rgb|rgba|hsl|hsla)\([\d\s.,%/+()-]+\)$/i.test(normalized)
  );
}

function isSafeMargin(value: string): boolean {
  const parts = value.trim().split(/\s+/);
  return (
    parts.length <= 4 &&
    parts.every((part) => part === "auto" || isSafeLength(part))
  );
}

function getMarginStyles(
  style: CSSProperties,
): Pick<
  CSSProperties,
  "marginBottom" | "marginLeft" | "marginRight" | "marginTop"
> {
  const parts =
    style.margin === undefined ? [] : String(style.margin).trim().split(/\s+/);
  const [top, right = top, bottom = top, left = right] = parts;

  return {
    marginBottom: style.marginBottom ?? bottom,
    marginLeft: style.marginLeft ?? left,
    marginRight: style.marginRight ?? right,
    marginTop: style.marginTop ?? top,
  };
}

const safeStyleValues: Record<string, (value: string) => boolean> = {
  "background-color": isSafeColor,
  color: isSafeColor,
  display: (value) => ["block", "inline", "inline-block"].includes(value),
  float: (value) => ["left", "right", "none"].includes(value),
  "font-size": (value) => isSafeLength(value) && Number.parseFloat(value) <= 96,
  "font-style": (value) => ["normal", "italic", "oblique"].includes(value),
  "font-weight": (value) =>
    ["normal", "bold", "bolder", "lighter"].includes(value) || /^[1-9]00$/.test(value),
  height: (value) => isSafeLength(value, true),
  "line-height": (value) =>
    isSafeLength(value, true) ||
    (/^(?:\d+(?:\.\d{1,2})?)$/.test(value) && Number.parseFloat(value) <= 4),
  margin: isSafeMargin,
  "margin-bottom": (value) => value === "auto" || isSafeLength(value),
  "margin-left": (value) => value === "auto" || isSafeLength(value),
  "margin-right": (value) => value === "auto" || isSafeLength(value),
  "margin-top": (value) => value === "auto" || isSafeLength(value),
  "max-height": (value) => isSafeLength(value),
  "max-width": (value) => isSafeLength(value),
  "min-height": (value) => isSafeLength(value),
  "min-width": (value) => isSafeLength(value),
  "object-fit": (value) =>
    ["contain", "cover", "fill", "none", "scale-down"].includes(value),
  "object-position": (value) =>
    /^(?:(?:left|center|right|top|bottom|\d+(?:\.\d+)?%)(?:\s+|$)){1,2}$/i.test(value),
  padding: (value) =>
    value
      .trim()
      .split(/\s+/)
      .every((part) => isSafeLength(part)),
  "padding-bottom": (value) => isSafeLength(value),
  "padding-left": (value) => isSafeLength(value),
  "padding-right": (value) => isSafeLength(value),
  "padding-top": (value) => isSafeLength(value),
  "text-align": (value) =>
    ["center", "end", "justify", "left", "right", "start"].includes(value),
  "text-decoration": (value) =>
    ["line-through", "none", "overline", "underline"].includes(value),
  "vertical-align": (value) =>
    ["baseline", "bottom", "middle", "sub", "super", "text-bottom", "text-top", "top"].includes(value),
  width: (value) => isSafeLength(value, true),
};

function sanitizeStyleAttribute(style: string): string {
  return style
    .split(";")
    .flatMap((declaration) => {
      const separator = declaration.indexOf(":");
      if (separator < 1) return [];

      const property = declaration.slice(0, separator).trim().toLowerCase();
      const value = declaration.slice(separator + 1).trim().toLowerCase();
      const validate = safeStyleValues[property];
      return validate?.(value) ? [`${property}: ${value}`] : [];
    })
    .join("; ");
}

function sanitizeInlineStyles(node: Root | RootContent): void {
  if (node.type === "element") {
    const style = typeof node.properties.style === "string" ? node.properties.style : "";
    const alignment =
      node.tagName === "img" ||
      node.tagName === "video" ||
      node.tagName === "p" ||
      node.tagName === "div"
        ? node.properties.align
        : undefined;
    const alignmentStyle = alignment
      ? node.tagName === "p" || node.tagName === "div"
        ? `text-align: ${alignment}`
        : alignment === "center"
          ? "display: block; margin-left: auto; margin-right: auto"
          : `float: ${alignment}`
      : "";

    if (alignment !== undefined) {
      delete node.properties.align;
    }

    const combinedStyle = [style, alignmentStyle].filter(Boolean).join("; ");
    if (combinedStyle) {
      const safeStyle = sanitizeStyleAttribute(combinedStyle);
      if (safeStyle) {
        node.properties.style = safeStyle;
      } else {
        delete node.properties.style;
      }
    } else if (node.properties.style !== undefined) {
      delete node.properties.style;
    }
  }

  if ("children" in node) {
    node.children.forEach(sanitizeInlineStyles);
  }
}

const rehypeSafeStyles = () => (tree: Root) => sanitizeInlineStyles(tree);
const rehypeMarkLinkedImages = () => (tree: Root) => {
  const visit = (node: Root | RootContent, insideLink = false): void => {
    const isElement = node.type === "element";
    if (isElement && node.tagName === "img" && insideLink) {
      node.properties.dataLinkedImage = true;
    }
    if ("children" in node) {
      const childInsideLink = insideLink || (isElement && node.tagName === "a");
      node.children.forEach((child) => visit(child, childInsideLink));
    }
  };
  visit(tree);
};
const safeHtmlSchema: SanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(defaultSchema.attributes?.["*"] ?? []), "style"],
    img: [...(defaultSchema.attributes?.img ?? []), "style"],
    video: ["src", "poster", "width", "height", "style"],
  },
  protocols: {
    ...defaultSchema.protocols,
    poster: ["http", "https"],
  },
  strip: [...(defaultSchema.strip ?? []), "style", "iframe", "object", "embed"],
  tagNames: [...(defaultSchema.tagNames ?? []), "figcaption", "figure", "video"],
};

function safeMarkdownUrl(url: string): string {
  const normalized = url.trim();
  if (normalized.startsWith("/") && !normalized.startsWith("//")) {
    return normalized;
  }
  try {
    const protocol = new URL(normalized, "http://localhost").protocol;
    return [
      "http:",
      "https:",
      "irc:",
      "ircs:",
      "mailto:",
      "xmpp:",
    ].includes(protocol)
      ? normalized
      : "";
  } catch {
    return "";
  }
}

function MarkdownMedia({
  alt,
  height,
  poster,
  src,
  style,
  width,
}: {
  alt: string;
  height?: number | string;
  poster?: string;
  src: string;
  style?: CSSProperties;
  width?: number | string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const isVideo = isVideoMedia(src);
  const previewLabel = alt || (isVideo ? "video" : "image");
  const mediaWidth = style?.width ?? width;
  const mediaHeight = style?.height ?? height;
  const maxHeight =
    style?.maxHeight ?? (mediaHeight === undefined ? "360px" : undefined);
  const mediaWidthStyle = isPercentage(mediaWidth) ? "100%" : mediaWidth;
  const mediaHeightStyle = isPercentage(mediaHeight) ? "100%" : mediaHeight;
  const mediaMaxWidth = isPercentage(style?.maxWidth)
    ? "100%"
    : style?.maxWidth ?? "100%";
  const mediaMaxHeight = isPercentage(style?.maxHeight)
    ? "100%"
    : maxHeight;
  const hasAutoHorizontalMargin =
    style?.marginLeft === "auto" ||
    style?.marginRight === "auto" ||
    (typeof style?.margin === "string" &&
      /^(?:auto(?:\s+0)?|(?:0\s+)?auto(?:\s+0)?)$/.test(
        style.margin.trim(),
      ));
  const buttonStyle: CSSProperties = {
    display: style?.display ?? (hasAutoHorizontalMargin ? "block" : undefined),
    float: style?.float,
    height: mediaHeight,
    ...getMarginStyles(style ?? {}),
    maxHeight: style?.maxHeight,
    maxWidth: style?.maxWidth ?? "100%",
    verticalAlign: style?.verticalAlign,
    width: mediaWidth ?? (hasAutoHorizontalMargin ? "fit-content" : undefined),
  };
  const mediaStyle: CSSProperties = {
    height: mediaHeightStyle,
    maxHeight: mediaMaxHeight,
    maxWidth: mediaMaxWidth,
    objectFit: style?.objectFit ?? "contain",
    objectPosition: style?.objectPosition,
    width: mediaWidthStyle,
  };

  return (
    <>
      <button
        aria-label={`Preview ${previewLabel}`}
        className="my-2 inline-flex max-w-full cursor-zoom-in rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4774ed] lg:my-4 lg:rounded-lg max-lg:!max-h-[260px]"
        onClick={() => setIsOpen(true)}
        style={buttonStyle}
        type="button"
      >
        {isVideo ? (
          <span
            className="relative inline-flex max-w-full overflow-hidden rounded-md border border-[#e6e5e3] bg-[#f3f2ef] lg:rounded-lg max-lg:!max-h-[260px]"
            style={{
              height: mediaHeightStyle,
              maxHeight: mediaMaxHeight,
              maxWidth: mediaMaxWidth,
              width: mediaWidthStyle,
            }}
          >
            <video
              aria-label={previewLabel}
              className="block max-w-full max-lg:!max-h-[260px]"
              muted
              playsInline
              preload="metadata"
              poster={poster}
              src={`${src}#t=0.5`}
              style={mediaStyle}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/10"
            >
              <span className="flex size-7 items-center justify-center rounded-full border border-white/60 bg-black/50 text-white shadow-lg backdrop-blur-sm lg:size-11">
                <Play className="size-3.5 lg:size-[18px]" fill="currentColor" size={18} />
              </span>
            </span>
          </span>
        ) : (
          <img
            alt={alt}
            className="block h-auto max-w-full w-auto rounded-md border border-[#e6e5e3] lg:rounded-lg max-lg:!max-h-[260px]"
            loading="lazy"
            src={src}
            style={mediaStyle}
          />
        )}
      </button>
      {isOpen && (
        <MediaLightbox
          alt={previewLabel}
          onClose={() => setIsOpen(false)}
          url={src}
        />
      )}
    </>
  );
}

const components: Components = {
  a: ({ children, href }) => {
    if (href && isVideoMedia(href) && typeof children === "string") {
      return <MarkdownMedia alt={children} src={href} />;
    }

    return (
      <a className="font-medium text-[#4774ed] underline decoration-[#b8c8f7] underline-offset-2 hover:decoration-[#4774ed]" href={href}>
        {children}
      </a>
    );
  },
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-[#d8d7d4] pl-2 text-[#76777c] lg:my-4 lg:border-l-4 lg:pl-4">
      {children}
    </blockquote>
  ),
  code: ({ children, className }) => (
    <code
      className={
        className
        ? "font-mono text-[0.8em] lg:text-[0.9em]"
        : "rounded-sm bg-[#f0efed] px-1 py-px font-mono text-[0.8em] text-[#3d3c39] lg:rounded lg:py-0.5 lg:px-1.5 lg:text-[0.9em]"
      }
    >
      {children}
    </code>
  ),
  del: ({ children }) => <del className="text-[#76777c]">{children}</del>,
  h1: ({ children }) => (
    <h1 className="mb-3 mt-6 border-b border-[#e6e5e3] pb-1 text-2xl font-semibold tracking-tight text-[#1a1918] first:mt-0 lg:mb-4 lg:mt-8 lg:pb-2 lg:text-3xl">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-3 mt-6 border-b border-[#e6e5e3] pb-1 text-xl font-semibold tracking-tight text-[#1a1918] first:mt-0 lg:mb-4 lg:mt-8 lg:pb-2 lg:text-2xl">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mb-2 mt-4 text-lg font-semibold tracking-tight text-[#1a1918] first:mt-0 lg:mb-3 lg:mt-6 lg:text-xl">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="mb-2 mt-4 text-base font-semibold text-[#1a1918] first:mt-0 lg:mt-5 lg:text-lg">
      {children}
    </h4>
  ),
  h5: ({ children }) => (
    <h5 className="mb-1 mt-3 text-sm font-semibold text-[#1a1918] first:mt-0 lg:mb-2 lg:mt-4 lg:text-base">
      {children}
    </h5>
  ),
  h6: ({ children }) => (
    <h6 className="mb-1 mt-3 text-xs font-semibold text-[#76777c] first:mt-0 lg:mb-2 lg:mt-4 lg:text-sm">
      {children}
    </h6>
  ),
  hr: () => <hr className="my-3 border-0 border-t border-[#e6e5e3] lg:my-6" />,
  img: ({ alt, height, node, src, style, width }) => {
    if (!src) return null;
    if (node?.properties.dataLinkedImage) {
      return (
        <img
          alt={alt ?? ""}
          className="inline-block h-auto max-w-full align-middle max-lg:!max-h-6 max-lg:!w-auto"
          height={height}
          src={src}
          style={style}
          width={width}
        />
      );
    }
    return (
      <MarkdownMedia
        alt={alt ?? ""}
        height={height}
        src={src}
        style={style}
        width={width}
      />
    );
  },
  input: ({ checked, type }) =>
    type === "checkbox" ? (
      <input
        aria-label="Task"
        checked={Boolean(checked)}
        className="mr-1.5 accent-[#4774ed] lg:mr-2"
        disabled
        readOnly
        type="checkbox"
      />
    ) : null,
  li: ({ children, style }) => <li style={style}>{children}</li>,
  ol: ({ children, style }) => (
    <ol className="my-3 list-decimal space-y-0.5 pl-5 lg:my-4 lg:space-y-1 lg:pl-6" style={style}>
      {children}
    </ol>
  ),
  p: ({ children, style }) => (
    <p className="my-3 leading-6 text-[#454440] first:mt-0 last:mb-0 lg:my-4 lg:leading-7" style={style}>
      {children}
    </p>
  ),
  pre: ({ children }) => (
    <pre className="my-3 overflow-x-auto rounded-md border border-[#e6e5e3] bg-[#f6f8fa] p-2 text-[11px] leading-4 lg:my-5 lg:rounded-lg lg:p-4 lg:text-[15px] lg:leading-6">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto lg:my-5">
      <table className="w-full border-collapse text-left text-[11px] lg:text-sm">{children}</table>
    </div>
  ),
  video: ({ height, poster, src, style, width }) =>
    src && isVideoMedia(src) ? (
      <MarkdownMedia
        alt="video"
        height={height}
        poster={poster}
        src={src}
        style={style}
        width={width}
      />
    ) : null,
  th: ({ children }) => (
    <th className="border border-[#d0d7de] bg-[#f6f8fa] px-1.5 py-1 font-semibold text-[#1a1918] lg:px-3 lg:py-2">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border border-[#d0d7de] px-1.5 py-1 text-[#454440] lg:px-3 lg:py-2">{children}</td>
  ),
  ul: ({ children, className, style }) => {
    const isTaskList = className?.split(/\s+/).includes("contains-task-list");
    return (
      <ul
        className={`my-3 space-y-0.5 lg:my-4 lg:space-y-1 ${isTaskList ? "list-none pl-0" : "list-disc pl-5 lg:pl-6"}`}
        style={style}
      >
        {children}
      </ul>
    );
  },
};

const summaryComponents: Components = {
  a: ({ children, href }) =>
    href ? (
      <a className="font-medium text-[#4774ed] underline" href={href}>
        {children}
      </a>
    ) : (
      <>{children}</>
    ),
  blockquote: ({ children }) => (
    <span className="italic text-[#76777c]">{children} </span>
  ),
  br: () => " ",
  code: ({ children }) => (
    <code className="rounded-sm bg-[#f0efed] px-0.5 font-mono text-[0.9em]">
      {children}
    </code>
  ),
  del: ({ children }) => <del>{children}</del>,
  div: ({ children }) => <span>{children} </span>,
  figcaption: ({ children }) => <span>{children} </span>,
  figure: ({ children }) => <span>{children} </span>,
  h1: ({ children }) => (
    <span className="mr-1 text-sm font-bold text-[#1a1918]">{children} </span>
  ),
  h2: ({ children }) => (
    <span className="mr-1 text-sm font-bold text-[#1a1918]">{children} </span>
  ),
  h3: ({ children }) => (
    <span className="mr-1 text-[13px] font-semibold text-[#1a1918]">
      {children}{" "}
    </span>
  ),
  h4: ({ children }) => (
    <span className="mr-1 text-xs font-semibold text-[#1a1918]">
      {children}{" "}
    </span>
  ),
  h5: ({ children }) => (
    <span className="mr-1 text-xs font-semibold text-[#1a1918]">
      {children}{" "}
    </span>
  ),
  h6: ({ children }) => (
    <span className="mr-1 text-[11px] font-semibold text-[#76777c]">
      {children}{" "}
    </span>
  ),
  hr: () => null,
  img: () => null,
  input: () => null,
  li: ({ children }) => <span>• {children} </span>,
  ol: ({ children }) => <span>{children}</span>,
  p: ({ children }) => <span>{children} </span>,
  pre: () => null,
  table: ({ children }) => <span>{children} </span>,
  tbody: ({ children }) => <span>{children}</span>,
  td: ({ children }) => <span>{children} · </span>,
  tfoot: ({ children }) => <span>{children}</span>,
  th: ({ children }) => <span>{children} · </span>,
  thead: ({ children }) => <span>{children}</span>,
  tr: ({ children }) => <span>{children} </span>,
  ul: ({ children }) => <span>{children}</span>,
  video: () => null,
};

const projectCardSummaryComponents: Components = {
  ...summaryComponents,
  a: ({ children }) => (
    <span className="font-medium text-white underline decoration-white/50 underline-offset-2">
      {children}
    </span>
  ),
  blockquote: ({ children }) => (
    <span className="italic text-white/70">{children} </span>
  ),
  h1: ({ children }) => (
    <span className="mr-1 font-bold text-white">{children} </span>
  ),
  h2: ({ children }) => (
    <span className="mr-1 font-bold text-white">{children} </span>
  ),
  h3: ({ children }) => (
    <span className="mr-1 font-semibold text-white">{children} </span>
  ),
  h4: ({ children }) => (
    <span className="mr-1 font-semibold text-white">{children} </span>
  ),
  h5: ({ children }) => (
    <span className="mr-1 font-semibold text-white">{children} </span>
  ),
  h6: ({ children }) => (
    <span className="mr-1 font-semibold text-white/80">{children} </span>
  ),
};

const releaseHeadingClasses =
  "[&>h1]:mb-2 [&>h1]:mt-5 [&>h1]:text-base lg:[&>h1]:mb-3 lg:[&>h1]:mt-6 lg:[&>h1]:text-lg " +
  "[&>h2]:mb-2 [&>h2]:mt-4 [&>h2]:text-[15px] lg:[&>h2]:mb-3 lg:[&>h2]:mt-5 lg:[&>h2]:text-base " +
  "[&>h3]:mb-2 [&>h3]:mt-3 [&>h3]:text-sm lg:[&>h3]:mt-4 lg:[&>h3]:text-[15px] " +
  "[&>h4]:mb-1 [&>h4]:mt-3 [&>h4]:text-[13px] lg:[&>h4]:mb-2 lg:[&>h4]:text-sm " +
  "[&>h5]:mb-1 [&>h5]:mt-2 [&>h5]:text-xs lg:[&>h5]:mb-2 lg:[&>h5]:mt-3 lg:[&>h5]:text-[13px] " +
  "[&>h6]:mb-1 [&>h6]:mt-2 [&>h6]:text-[11px] lg:[&>h6]:mb-2 lg:[&>h6]:mt-3 lg:[&>h6]:text-xs";

export function MarkdownContent({
  source,
  variant = "default",
}: {
  source: string;
  variant?: "default" | "release" | "release-detail";
}) {
  const variantClasses = variant === "default" ? "" : releaseHeadingClasses;
  const variantName =
    variant === "release-detail" ? " release-detail-markdown" : "";

  return (
    <div className={`min-w-0 break-words text-[14px] leading-6 text-[#454440] lg:text-[15px] lg:leading-7 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 ${variantClasses}${variantName}`}>
      <ReactMarkdown
        components={components}
        rehypePlugins={[
          rehypeRaw,
          rehypeSafeStyles,
          [rehypeSanitize, safeHtmlSchema],
          rehypeMarkLinkedImages,
        ]}
        remarkPlugins={[remarkGfm]}
        urlTransform={safeMarkdownUrl}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}

export function MarkdownSummary({
  source,
  variant = "default",
}: {
  source: string;
  variant?: "default" | "project-card";
}) {
  const isProjectCard = variant === "project-card";
  return (
    <div
      className={
        isProjectCard
          ? "line-clamp-3 min-w-0 break-words text-[13px] leading-relaxed text-white/80"
          : "line-clamp-2 min-w-0 break-words text-xs leading-4 text-[#76777c]"
      }
    >
      <ReactMarkdown
        components={isProjectCard ? projectCardSummaryComponents : summaryComponents}
        rehypePlugins={[
          rehypeRaw,
          rehypeSafeStyles,
          [rehypeSanitize, safeHtmlSchema],
          rehypeMarkLinkedImages,
        ]}
        remarkPlugins={[remarkGfm]}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}
