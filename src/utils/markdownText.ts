export function plainMarkdownText(
  description: string,
  headingToOmit?: string,
): string {
  const heading = description.match(/^[ \t]{0,3}#{1,6}[ \t]+([^\r\n]+)[ \t]*(?:\r?\n|$)/);
  const source =
    heading &&
    headingToOmit &&
    heading[1].replace(/[*_~`]/g, "").trim() === headingToOmit.trim()
      ? description.slice(heading[0].length)
      : description;

  return source
    .replace(/<(script|style|pre)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/(^|\n)\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, " ")
    .replace(/<(https?:\/\/[^>\s]+)>/gi, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/`+/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?[A-Za-z][^>]*>/g, " ")
    .replace(/^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/gm, " ")
    .replace(/^\s*(?:[-*_]){3,}\s*$/gm, " ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/\[[ xX]\]/g, " ")
    .replace(/\\([\\`*_{}\[\]()#+.!>~-])/g, "$1")
    .replace(/[*_~`#|]/g, " ")
    .replace(/\s+([,.;:!?，。！？；：])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

