"use client";

/**
 * Store photo components — the buyer's shop photos (Cloudinary dmk-mart/customers/).
 *
 *  StorePhotoPicker — SIGNUP forms: pick up to N photos from the device; files
 *  stay local until the form is submitted (sent as multipart with the register call).
 *
 *  StorePhotoManager — SAVED photos (My Account card / admin Customer editor):
 *  grid of thumbnails + upload + per-photo delete + click-to-enlarge lightbox.
 *  Upload/remove handlers are injected so the same component serves the
 *  customer API (/api/account/store-photos) and the admin API
 *  (/api/admin/customers/[id]/store-photos).
 */
import { useRef, useState } from "react";
import { ImagePlus, Loader2, Trash2, X } from "lucide-react";
import { toast } from "sonner";

export const SIGNUP_MAX_PHOTOS = 6;
export const ACCOUNT_MAX_PHOTOS = 12;

/* ─────────────────────────── SIGNUP PICKER ─────────────────────────── */

export function StorePhotoPicker({ files, onChange, max = SIGNUP_MAX_PHOTOS }: {
  files: File[];
  onChange: (files: File[]) => void;
  max?: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [previews, setPreviews] = useState<string[]>([]);

  const pick = (list: FileList | null) => {
    if (!list) return;
    const incoming = Array.from(list).filter((f) => f.type.startsWith("image/"));
    const tooBig = incoming.find((f) => f.size > 8 * 1024 * 1024);
    if (tooBig) toast.error(`${tooBig.name} is larger than 8 MB`);
    const room = max - files.length;
    const accepted = incoming.filter((f) => f.size <= 8 * 1024 * 1024).slice(0, Math.max(0, room));
    if (incoming.length > accepted.length) {
      toast.error(`You can attach up to ${max} photos`);
    }
    const next = [...files, ...accepted];
    onChange(next);
    setPreviews((old) => [...old.slice(0, files.length), ...accepted.map((f) => URL.createObjectURL(f))].slice(0, max));
    if (inputRef.current) inputRef.current.value = "";
  };

  const removeAt = (i: number) => {
    onChange(files.filter((_, idx) => idx !== i));
    setPreviews((old) => old.filter((_, idx) => idx !== i));
  };

  return (
    <div>
      <div className="mb-1 mt-3 flex items-center gap-1.5">
        <ImagePlus className="h-4 w-4 text-yellow-600" />
        <label className="text-[13px] font-bold text-gray-900">Store photos (optional)</label>
        {files.length > 0 && <span className="rounded-full bg-yellow-100 px-2 py-0.5 text-[10px] font-bold text-yellow-800">{files.length}/{max}</span>}
      </div>
      <p className="mb-2 text-[11px] leading-relaxed text-gray-400">
        Upload a few clear photos of your shop — it helps our team verify your business faster and plan deliveries.
      </p>
      <div className="flex flex-wrap gap-2">
        {files.map((f, i) => (
          <div key={`${f.name}-${i}`} className="group relative h-20 w-20 overflow-hidden rounded-lg border border-gray-200 bg-gray-50">
            <img src={previews[i]} alt={f.name} className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={() => removeAt(i)}
              aria-label="Remove photo"
              className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white hover:bg-red-600"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
        {files.length < max && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-gray-300 bg-white text-gray-400 transition hover:border-yellow-400 hover:text-yellow-600"
          >
            <ImagePlus className="h-5 w-5" />
            <span className="text-[10px] font-bold">Add photos</span>
          </button>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
        multiple
        className="hidden"
        onChange={(e) => pick(e.target.files)}
      />
    </div>
  );
}

/* ─────────────────────────── SAVED-PHOTO MANAGER ─────────────────────────── */

export function StorePhotoManager({ photos, upload, remove, max = ACCOUNT_MAX_PHOTOS, compact = false, emptyHint }: {
  photos: string[];
  /** upload one file → resolves with the saved Cloudinary URL (throws on failure) */
  upload: (file: File) => Promise<string>;
  /** remove one saved photo by URL (throws on failure) */
  remove: (url: string) => Promise<void>;
  max?: number;
  compact?: boolean; // tighter tiles for the admin editor
  emptyHint?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);

  const onPick = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const room = max - photos.length;
    const incoming = Array.from(list).filter((f) => f.type.startsWith("image/") && f.size <= 8 * 1024 * 1024);
    if (incoming.length === 0) { toast.error("Pick JPG/PNG/WEBP images up to 8 MB"); return; }
    if (incoming.length > room) {
      toast.error(`You can store up to ${max} photos — remove some first`);
      incoming.length = Math.max(0, room);
      if (incoming.length === 0) return;
    }
    setBusy(true);
    try {
      for (const f of incoming) await upload(f);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const tile = compact ? "h-16 w-16" : "h-24 w-24";

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {photos.map((url) => (
          <div key={url} className={`group relative ${tile} overflow-hidden rounded-lg border border-gray-200 bg-gray-50`}>
            <img
              src={url}
              alt="Store photo"
              className="h-full w-full cursor-zoom-in object-cover"
              onClick={() => setZoom(url)}
            />
            <button
              type="button"
              onClick={async () => {
                if (!window.confirm("Remove this store photo?")) return;
                try {
                  await remove(url);
                  toast.success("Photo removed");
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : "Remove failed");
                }
              }}
              aria-label="Delete photo"
              className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition hover:bg-red-600 group-hover:opacity-100"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        ))}
        {photos.length < max && (
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className={`flex ${tile} flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-gray-300 bg-white text-gray-400 transition hover:border-yellow-400 hover:text-yellow-600 disabled:opacity-50`}
          >
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
            <span className="text-[10px] font-bold">{busy ? "Uploading…" : "Add photo"}</span>
          </button>
        )}
        {photos.length === 0 && (
          <p className="w-full py-1 text-[11px] leading-snug text-gray-400">
            {emptyHint || "No store photos yet."}
          </p>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
        multiple
        className="hidden"
        onChange={(e) => void onPick(e.target.files)}
      />

      {/* click-to-enlarge lightbox */}
      {zoom && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-6" onClick={() => setZoom(null)}>
            <img src={zoom} alt="Store photo — full size" className="max-h-[85vh] max-w-full rounded-xl bg-white object-contain shadow-2xl" onClick={(e) => e.stopPropagation()} />
          <button
            type="button"
            aria-label="Close"
            className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-gray-700 hover:bg-white"
            onClick={() => setZoom(null)}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}
    </div>
  );
}

/** Read-only thumbnails strip (admin approvals list). */
export function StorePhotoStrip({ photos }: { photos: string[] }) {
  if (photos.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {photos.slice(0, 6).map((url) => (
        <img key={url} src={url} alt="Store photo" className="h-12 w-12 rounded-md border border-gray-200 object-cover" />
      ))}
      {photos.length > 6 && <span className="self-center text-[10px] font-bold text-gray-400">+{photos.length - 6} more</span>}
    </div>
  );
}

/** Parse the storePhotos JSON string from API rows (defensive). */
export function parsePhotos(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === "string");
  if (typeof raw !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}
