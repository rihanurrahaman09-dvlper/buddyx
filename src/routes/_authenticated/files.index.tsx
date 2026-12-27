import { useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ChevronDown,
  ChevronRight,
  FileUp,
  Folder,
  FolderPlus,
  Link2,
  Play,
  Plus,
} from "lucide-react";
import { toast } from "sonner";
import { LibraryCategoryTabs, LibraryItemCard } from "@/components/LibraryItemCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useBuddyVoice } from "@/contexts/LiveVoiceContext";
import { supabase } from "@/integrations/supabase/client";
import {
  countLibraryCategories,
  filterLibraryByCategory,
  type LibraryCategory,
} from "@/lib/media-library";
import { deriveLinkTitle, resolveLinkEmbed } from "@/lib/media-state";
import { saveLibraryItem } from "@/lib/workspace.functions";
import { defaultSettings, safeMediaUrl, settingsSchema } from "@/lib/workspace";

export const Route = createFileRoute("/_authenticated/files/")({
  head: () => ({ meta: [{ title: "Files & Media — BuddyX" }] }),
  component: FilesOverviewPage,
});

function FilesOverviewPage() {
  const qc = useQueryClient();
  const save = useServerFn(saveLibraryItem);
  const voiceCtx = useBuddyVoice();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [newFolder, setNewFolder] = useState("");
  const [targetFolder, setTargetFolder] = useState("Notes");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<LibraryCategory>("all");
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<"note" | "video" | "music" | "link" | "pdf">("note");
  const [content, setContent] = useState("");
  const [url, setUrl] = useState("");
  const [quickLinkUrl, setQuickLinkUrl] = useState("");
  const [quickLinkTitle, setQuickLinkTitle] = useState("");
  const [quickLinkMode, setQuickLinkMode] = useState<"video" | "music">("video");
  const [busy, setBusy] = useState(false);
  const [foldersOpen, setFoldersOpen] = useState(false);

  const workspace = useQuery({
    queryKey: ["workspace"],
    queryFn: async () => {
      const r = await supabase.from("workspace_settings").select("settings").maybeSingle();
      if (r.error) throw r.error;
      return settingsSchema.parse(r.data?.settings ?? defaultSettings);
    },
  });

  const folders = useQuery({
    queryKey: ["folders"],
    queryFn: async () => {
      const r = await supabase.from("folders").select("*").order("name");
      if (r.error) throw r.error;
      return r.data;
    },
  });

  const items = useQuery({
    queryKey: ["library"],
    queryFn: async () => {
      const r = await supabase
        .from("library_items")
        .select("*")
        .order("created_at", { ascending: false });
      if (r.error) throw r.error;
      return r.data;
    },
  });

  const settings = workspace.data ?? defaultSettings;
  const allItems = items.data ?? [];
  const counts = countLibraryCategories(allItems);
  const visibleItems = filterLibraryByCategory(allItems, category, search);

  async function createFolder(e: React.FormEvent) {
    e.preventDefault();
    const name = newFolder.trim();
    if (!name) return;
    const r = await supabase
      .from("folders")
      .upsert({ name }, { onConflict: "name" })
      .select("id")
      .single();
    if (r.error) {
      toast.error("Could not create folder.");
      return;
    }
    setNewFolder("");
    setTargetFolder(name);
    void qc.invalidateQueries({ queryKey: ["folders"] });
    toast.success(`Folder “${name}” ready`);
  }

  function handleUploadFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const folderName = targetFolder.trim() || "Uploads";
    const isImage =
      file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
    const isAudio = file.type.startsWith("audio/");
    const isVideo = file.type.startsWith("video/");
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    const isText =
      file.type.startsWith("text/") || /\.(txt|md|csv|json|ts|tsx|js|py|html)$/i.test(file.name);

    if (file.size > 2_400_000) {
      toast.error(
        "Uploaded files saved in folders must be under 2.4 MB (or add media/PDF by HTTPS link).",
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        setBusy(true);
        const raw = String(reader.result ?? "");
        if (isText) {
          await save({
            data: {
              title: file.name,
              folder: folderName,
              kind: "note",
              content: raw.slice(0, 90_000),
              url: "",
            },
          });
        } else if (isImage) {
          await save({
            data: {
              title: file.name,
              folder: folderName,
              kind: "image",
              content: `Image file (${Math.round(file.size / 1024)} KB)`,
              url: safeMediaUrl(raw),
            },
          });
        } else if (isAudio || isVideo) {
          await save({
            data: {
              title: file.name,
              folder: folderName,
              kind: isAudio ? "music" : "video",
              content: "",
              url: raw,
            },
          });
        } else if (isPdf) {
          await save({
            data: {
              title: file.name,
              folder: folderName,
              kind: "note",
              content: `PDF document (${Math.round(file.size / 1024)} KB)`,
              url: safeMediaUrl(raw),
            },
          });
        } else {
          await save({
            data: {
              title: file.name,
              folder: folderName,
              kind: "note",
              content: `Uploaded file (${file.type || "binary"}, ${Math.round(file.size / 1024)} KB)`,
              url: safeMediaUrl(raw),
            },
          });
        }
        await qc.invalidateQueries({ queryKey: ["library"] });
        await qc.invalidateQueries({ queryKey: ["folders"] });
        toast.success(`Uploaded ${file.name} to ${folderName}`);
      } catch {
        toast.error("Could not upload file to library.");
      } finally {
        setBusy(false);
      }
    };

    if (isText) reader.readAsText(file);
    else reader.readAsDataURL(file);
  }

  return (
    <div className="buddy-panel-enter flex min-h-0 flex-1 flex-col overflow-y-auto p-5 md:p-8">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
          <div>
            <h1 className="font-display text-2xl font-semibold">Files &amp; Media Library</h1>
            <p className="text-sm text-muted-foreground">
              Images, Audio, Video, PDF documents, Notes &amp; Links neatly separated by category
              and folder.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,audio/*,video/*,application/pdf,.pdf,text/*,.md,.txt,.csv,.json"
              className="hidden"
              onChange={handleUploadFile}
              aria-label="Upload file into folder"
            />
            <Button variant="outline" disabled={busy} onClick={() => fileInputRef.current?.click()}>
              <FileUp className="size-4" /> Upload file
            </Button>
            <Button onClick={() => setShowAdd(!showAdd)}>
              <Plus className="size-4" /> Add item
            </Button>
          </div>
        </header>

        <div className="grid gap-4 md:grid-cols-2">
          <form
            onSubmit={(e) => void createFolder(e)}
            className="flex items-end gap-2 rounded-2xl border bg-card/70 p-4"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <Label htmlFor="new-folder-name">Create a dedicated folder page</Label>
              <Input
                id="new-folder-name"
                placeholder="e.g. Physics, Music, PDF Books"
                value={newFolder}
                onChange={(e) => setNewFolder(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={!newFolder.trim()}>
              <FolderPlus className="size-4" /> Create
            </Button>
          </form>

          <div className="flex items-end gap-2 rounded-2xl border bg-card/70 p-4">
            <div className="min-w-0 flex-1 space-y-1">
              <Label htmlFor="upload-target-folder">Target folder for quick uploads</Label>
              <Input
                id="upload-target-folder"
                placeholder="Folder name"
                value={targetFolder}
                onChange={(e) => setTargetFolder(e.target.value)}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              Choose file
            </Button>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!quickLinkUrl.trim()) return;
            const resolved = resolveLinkEmbed(quickLinkUrl);
            if (!resolved) {
              toast.error("Enter a valid https:// video or audio URL.");
              return;
            }
            const effectiveMode: "video" | "music" =
              resolved.kind === "audio" ? "music" : quickLinkMode;
            voiceCtx.playMediaByLink(
              quickLinkUrl,
              effectiveMode,
              quickLinkTitle.trim() || deriveLinkTitle(quickLinkUrl),
            );
          }}
          className="space-y-2.5 rounded-2xl border bg-card/70 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label
              htmlFor="quick-media-link"
              className="flex items-center gap-1.5 text-sm font-semibold"
            >
              <Link2 className="size-4 text-primary" /> Play or Save Video / Audio by Link
            </Label>
            <div className="flex items-center gap-1">
              {(["video", "music"] as const).map((m) => (
                <Button
                  key={m}
                  type="button"
                  size="sm"
                  variant={quickLinkMode === m ? "default" : "outline"}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setQuickLinkMode(m)}
                >
                  {m === "video" ? "Video" : "Audio"}
                </Button>
              ))}
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-[1.5fr_1fr_auto_auto]">
            <Input
              id="quick-media-link"
              type="url"
              placeholder="Paste YouTube, Vimeo, Drive, MP4, or MP3 link…"
              value={quickLinkUrl}
              onChange={(e) => setQuickLinkUrl(e.target.value)}
            />
            <Input
              aria-label="Custom link title"
              placeholder="Optional title"
              value={quickLinkTitle}
              onChange={(e) => setQuickLinkTitle(e.target.value)}
            />
            <Button type="submit" disabled={!quickLinkUrl.trim()}>
              <Play className="size-4" /> Play
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy || !quickLinkUrl.trim()}
              onClick={async () => {
                const resolved = resolveLinkEmbed(quickLinkUrl);
                if (!resolved) {
                  toast.error("Enter a valid https:// video or audio URL.");
                  return;
                }
                setBusy(true);
                try {
                  const effectiveKind: "video" | "music" =
                    resolved.kind === "audio" ? "music" : quickLinkMode;
                  await save({
                    data: {
                      title: quickLinkTitle.trim() || deriveLinkTitle(quickLinkUrl),
                      folder: targetFolder.trim() || "Media",
                      kind: effectiveKind,
                      content: "",
                      url: quickLinkUrl.trim(),
                    },
                  });
                  await qc.invalidateQueries({ queryKey: ["library"] });
                  await qc.invalidateQueries({ queryKey: ["folders"] });
                  setQuickLinkUrl("");
                  setQuickLinkTitle("");
                  toast.success("Media link saved to library!");
                } catch {
                  toast.error("Could not save media link.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Save
            </Button>
          </div>
        </form>

        {showAdd && (
          <form
            className="space-y-3 rounded-2xl border bg-card/80 p-5"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                const dbKind = kind === "pdf" ? "link" : kind;
                const finalTitle =
                  kind === "pdf" && !title.toLowerCase().endsWith(".pdf")
                    ? `${title.trim()}.pdf`
                    : title;
                await save({
                  data: {
                    title: finalTitle,
                    folder: targetFolder.trim() || "Notes",
                    kind: dbKind,
                    content: kind === "pdf" ? "PDF document link" : content,
                    url,
                  },
                });
                await qc.invalidateQueries({ queryKey: ["library"] });
                await qc.invalidateQueries({ queryKey: ["folders"] });
                setShowAdd(false);
                setTitle("");
                setContent("");
                setUrl("");
                toast.success("Item saved to folder!");
              } catch {
                toast.error("Could not save item.");
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <Input
                aria-label="Item title"
                placeholder="Title"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <Input
                aria-label="Item folder"
                placeholder="Folder"
                required
                value={targetFolder}
                onChange={(e) => setTargetFolder(e.target.value)}
              />
              <select
                aria-label="Item type"
                value={kind}
                onChange={(e) => {
                  const v = e.target.value;
                  if (
                    v === "note" ||
                    v === "video" ||
                    v === "music" ||
                    v === "link" ||
                    v === "pdf"
                  ) {
                    setKind(v);
                  }
                }}
                className="h-9 rounded-md border bg-background px-2.5 text-sm"
              >
                <option value="note">Note</option>
                <option value="music">Audio / Music</option>
                <option value="video">Video</option>
                <option value="pdf">PDF Link</option>
                <option value="link">Link</option>
              </select>
            </div>
            {kind === "note" ? (
              <Textarea
                rows={4}
                placeholder="Write note contents…"
                required
                value={content}
                onChange={(e) => setContent(e.target.value)}
              />
            ) : (
              <Input
                type="url"
                placeholder={kind === "pdf" ? "https://…/document.pdf" : "https://…"}
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            )}
            <Button type="submit" disabled={busy}>
              Save to folder
            </Button>
          </form>
        )}

        <section className="space-y-3">
          <button
            type="button"
            aria-expanded={foldersOpen}
            onClick={() => setFoldersOpen((prev) => !prev)}
            className="flex w-full items-center justify-between rounded-xl border bg-card/60 px-3.5 py-2.5 text-left transition-colors hover:bg-accent/50"
          >
            <span className="flex items-center gap-2 font-display text-base font-semibold">
              {foldersOpen ? (
                <ChevronDown className="size-4 text-primary" />
              ) : (
                <ChevronRight className="size-4 text-primary" />
              )}
              Folders
              <span className="text-xs font-normal text-muted-foreground">
                ({folders.data?.length ?? 0})
              </span>
            </span>
            <span className="text-xs text-muted-foreground">
              {foldersOpen ? "Hide" : "Show folders"}
            </span>
          </button>
          {foldersOpen && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {folders.data?.map((folder) => {
                const count = allItems.filter((i) => i.folder_id === folder.id).length;
                return (
                  <Link
                    key={folder.id}
                    to="/files/$folderId"
                    params={{ folderId: folder.id }}
                    className="group flex items-center justify-between gap-3 rounded-2xl border bg-card/70 p-4 transition-all hover:border-primary/45 hover:bg-accent/60"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                        <Folder className="size-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-semibold group-hover:text-primary">
                          {folder.name}
                        </p>
                        <p className="text-xs text-muted-foreground">{count} item(s)</p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-primary">Open →</span>
                  </Link>
                );
              })}
              {folders.data?.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No folders yet. Create one above or upload a file!
                </p>
              )}
            </div>
          )}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <LibraryCategoryTabs active={category} counts={counts} onChange={setCategory} />
            <Input
              className="max-w-xs"
              placeholder="Search items…"
              aria-label="Search library items"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {visibleItems.map((i) => (
              <LibraryItemCard
                key={i.id}
                item={i}
                large={settings.playerSize === "large"}
                onDelete={async (id) => {
                  const r = await supabase.from("library_items").delete().eq("id", id);
                  if (r.error) toast.error("Could not delete item.");
                  else void qc.invalidateQueries({ queryKey: ["library"] });
                }}
              />
            ))}
            {visibleItems.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No {category === "all" ? "" : `${category} `}items found yet.
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
