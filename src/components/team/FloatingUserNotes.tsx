import { useEffect, useRef, useState } from "react";
import { StickyNote, X, Check, Save, GripVertical } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface FloatingUserNotesProps {
  userId?: string;
  userName: string;
  requestUuid?: string;
  requestId: string;
  currentTags?: string[];
  onTagsUpdated?: (newTags: string[]) => void;
}

const POS_STORAGE_KEY = "formbhro:notes_bubble_pos";
const NOTE_TAG_PREFIX = "user_note:";

function getNoteStorageKey(userId?: string, requestId?: string) {
  return `formbhro:user_note:${userId || requestId || "default"}`;
}

function extractNoteFromTags(tags?: string[]): string {
  const tag = (tags || []).find((t) => t.startsWith(NOTE_TAG_PREFIX));
  if (!tag) return "";
  try {
    return decodeURIComponent(tag.slice(NOTE_TAG_PREFIX.length));
  } catch {
    return tag.slice(NOTE_TAG_PREFIX.length);
  }
}

export function FloatingUserNotes({
  userId,
  userName,
  requestUuid,
  requestId,
  currentTags = [],
  onTagsUpdated,
}: FloatingUserNotesProps) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedJustNow, setSavedJustNow] = useState(false);

  // Bubble position in viewport coordinates (top-left of the 48x48 button)
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === "undefined") return { x: 24, y: 120 };
    try {
      const raw = localStorage.getItem(POS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.x === "number" && typeof parsed?.y === "number") {
          return {
            x: Math.min(Math.max(12, parsed.x), Math.max(12, window.innerWidth - 60)),
            y: Math.min(Math.max(64, parsed.y), Math.max(64, window.innerHeight - 120)),
          };
        }
      }
    } catch (_) {}
    return {
      x: Math.max(12, window.innerWidth - 68),
      y: Math.max(80, Math.round(window.innerHeight * 0.45)),
    };
  });

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0, moved: false });

  // Load saved note whenever the active user/request changes
  useEffect(() => {
    const tagNote = extractNoteFromTags(currentTags);
    let localNote = "";
    try {
      localNote = localStorage.getItem(getNoteStorageKey(userId, requestId)) || "";
    } catch (_) {}
    setNote(tagNote || localNote);
    setSavedJustNow(false);
  }, [userId, requestId, currentTags]);

  // Keep bubble inside viewport on window resize
  useEffect(() => {
    const onResize = () => {
      setPos((prev) => ({
        x: Math.min(Math.max(12, prev.x), Math.max(12, window.innerWidth - 60)),
        y: Math.min(Math.max(64, prev.y), Math.max(64, window.innerHeight - 96)),
      }));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
      dragRef.current.moved = true;
    }
    if (dragRef.current.moved) {
      const nextX = Math.min(Math.max(12, dragRef.current.origX + dx), window.innerWidth - 60);
      const nextY = Math.min(Math.max(60, dragRef.current.origY + dy), window.innerHeight - 76);
      setPos({ x: nextX, y: nextY });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (_) {}
    if (dragRef.current.moved) {
      try {
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(pos));
      } catch (_) {}
    } else {
      setOpen((prev) => !prev);
    }
  };

  const handleSave = async () => {
    const trimmed = note.trim();
    setSaving(true);
    try {
      try {
        localStorage.setItem(getNoteStorageKey(userId, requestId), trimmed);
      } catch (_) {}

      const targetId = requestUuid || requestId;
      if (targetId && /^[0-9a-f-]{36}$/i.test(targetId)) {
        const cleanedTags = (currentTags || []).filter((t) => !t.startsWith(NOTE_TAG_PREFIX));
        const nextTags = trimmed
          ? [...cleanedTags, `${NOTE_TAG_PREFIX}${encodeURIComponent(trimmed)}`]
          : cleanedTags;

        const { error } = await (supabase.from("requests") as any)
          .update({ tags: nextTags })
          .eq("id", targetId);

        if (error) throw error;
        onTagsUpdated?.(nextTags);
      }

      setSavedJustNow(true);
      toast.success(`Notes saved for ${userName}`);
      setTimeout(() => setSavedJustNow(false), 2000);
    } catch (err: any) {
      console.error("[FloatingUserNotes] Save failed:", err);
      toast.error(err?.message || "Saved locally, but could not sync to server");
    } finally {
      setSaving(false);
    }
  };

  const hasNote = note.trim().length > 0;

  // Compute smart box placement so it stays inside the viewport
  const boxWidth = typeof window !== "undefined" ? Math.min(300, window.innerWidth - 24) : 288;
  const openLeft = typeof window !== "undefined" ? pos.x > window.innerWidth / 2 : true;
  const boxLeft =
    typeof window !== "undefined"
      ? Math.min(
          Math.max(12, openLeft ? pos.x - boxWidth + 48 : pos.x),
          window.innerWidth - boxWidth - 12,
        )
      : 12;
  const openAbove = typeof window !== "undefined" ? pos.y > window.innerHeight * 0.55 : false;
  const boxTop =
    typeof window !== "undefined"
      ? openAbove
        ? Math.max(64, pos.y - 248)
        : Math.min(pos.y + 56, window.innerHeight - 256)
      : 100;

  return (
    <>
      <button
        type="button"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        title={`User Notes (${userName}) — drag to move`}
        aria-label={`Open floating notes for ${userName}`}
        style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
        className={cn(
          "fixed z-[65] flex h-12 w-12 touch-none select-none items-center justify-center rounded-full border shadow-2xl transition-shadow active:scale-95 cursor-grab active:cursor-grabbing",
          open
            ? "border-brand bg-brand text-white shadow-brand/30"
            : "border-brand/40 bg-surface-1/95 text-brand-light backdrop-blur-md hover:bg-surface-2",
        )}
      >
        <StickyNote className="h-5 w-5" aria-hidden="true" />
        {hasNote && !open && (
          <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-bg bg-emerald-400" />
        )}
      </button>

      {open && (
        <div
          style={{ left: `${boxLeft}px`, top: `${boxTop}px`, width: `${boxWidth}px` }}
          className="fixed z-[66] rounded-2xl border border-border-strong bg-surface-1/95 p-3.5 shadow-2xl backdrop-blur-xl animate-in fade-in zoom-in-95 duration-150"
          role="dialog"
          aria-label={`Notes for ${userName}`}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <GripVertical className="h-3.5 w-3.5 shrink-0 text-text-muted" />
              <StickyNote className="h-3.5 w-3.5 shrink-0 text-brand" />
              <span className="truncate text-xs font-bold text-text">
                Notes — {userName}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close notes"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-lg text-text-muted hover:bg-surface-3 hover:text-text"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={4}
            placeholder={`Write private team notes about ${userName}...`}
            className="w-full resize-none rounded-xl border border-border-subtle bg-bg/90 p-2.5 text-xs text-text placeholder:text-text-muted outline-none focus:border-brand/60"
          />

          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="text-[10px] text-text-muted">
              {savedJustNow ? "Saved" : "Team private note"}
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3 text-[11px] font-semibold text-white transition-colors hover:bg-brand/90 disabled:opacity-50"
            >
              {savedJustNow ? (
                <>
                  <Check className="h-3.5 w-3.5" /> Saved
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" /> {saving ? "Saving..." : "Save"}
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
