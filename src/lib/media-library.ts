export type LibraryCategory = "all" | "image" | "audio" | "video" | "pdf" | "other";
export type ItemMediaKind = "image" | "audio" | "video" | "pdf" | "note" | "link";

export type LibraryItemLike = {
  kind: string;
  title: string;
  url: string;
  content: string;
};

export function isPdfLibraryItem(item: LibraryItemLike): boolean {
  const lowerUrl = item.url.trim().toLowerCase();
  const lowerTitle = item.title.trim().toLowerCase();
  const lowerContent = item.content.trim().toLowerCase();
  return (
    lowerUrl.startsWith("data:application/pdf") ||
    /\.pdf(?:$|[?#])/i.test(lowerUrl) ||
    lowerTitle.endsWith(".pdf") ||
    lowerContent.includes("application/pdf")
  );
}

export function isImageLibraryItem(item: LibraryItemLike): boolean {
  if (isPdfLibraryItem(item)) return false;
  const lowerKind = item.kind.trim().toLowerCase();
  const lowerUrl = item.url.trim().toLowerCase();
  const lowerTitle = item.title.trim().toLowerCase();
  return (
    lowerKind === "image" ||
    lowerUrl.startsWith("data:image/") ||
    /\.(png|jpe?g|webp|gif|bmp)(?:$|[?#])/i.test(lowerUrl) ||
    (/\.(png|jpe?g|webp|gif|bmp)$/i.test(lowerTitle) && Boolean(lowerUrl))
  );
}

export function classifyLibraryItem(item: LibraryItemLike): ItemMediaKind {
  if (isPdfLibraryItem(item)) return "pdf";
  if (isImageLibraryItem(item)) return "image";
  if (item.kind === "music" || item.url.startsWith("data:audio/")) return "audio";
  if (item.kind === "video" || item.url.startsWith("data:video/")) return "video";
  if (item.kind === "link") return "link";
  return "note";
}

export function filterLibraryByCategory<T extends LibraryItemLike>(
  items: readonly T[],
  category: LibraryCategory,
  searchQuery = "",
): T[] {
  const needle = searchQuery.trim().toLowerCase();
  return items.filter((item) => {
    const kind = classifyLibraryItem(item);
    if (category === "image" && kind !== "image") return false;
    if (category === "audio" && kind !== "audio") return false;
    if (category === "video" && kind !== "video") return false;
    if (category === "pdf" && kind !== "pdf") return false;
    if (category === "other" && kind !== "note" && kind !== "link") return false;
    if (!needle) return true;
    return `${item.title} ${item.content}`.toLowerCase().includes(needle);
  });
}

export function countLibraryCategories(
  items: readonly LibraryItemLike[],
): Record<LibraryCategory, number> {
  const counts: Record<LibraryCategory, number> = {
    all: items.length,
    image: 0,
    audio: 0,
    video: 0,
    pdf: 0,
    other: 0,
  };
  for (const item of items) {
    const kind = classifyLibraryItem(item);
    if (kind === "image") counts.image++;
    else if (kind === "audio") counts.audio++;
    else if (kind === "video") counts.video++;
    else if (kind === "pdf") counts.pdf++;
    else counts.other++;
  }
  return counts;
}
