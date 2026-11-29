import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Camera, Loader2, Trash2 } from "lucide-react";
import { MemberAvatar } from "./MemberAvatar";
import { Button } from "@/components/ui/button";
import { removeMemberAvatar, uploadMemberAvatar } from "@/lib/data/avatar.functions";

const MAX_BYTES = 3 * 1024 * 1024;
const ALLOWED = new Set(["image/png", "image/jpeg", "image/webp"]);

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.readAsDataURL(file);
  });
}

export function AvatarUpload({
  groupId,
  memberId,
  name,
  avatarUrl,
  onChanged,
}: {
  groupId: string;
  memberId: string;
  name: string;
  avatarUrl?: string | null;
  onChanged?: () => Promise<void> | void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadFn = useServerFn(uploadMemberAvatar);
  const removeFn = useServerFn(removeMemberAvatar);
  const [busy, setBusy] = useState(false);

  async function handlePick(file: File | undefined) {
    if (!file) return;
    if (!ALLOWED.has(file.type)) {
      toast.error("Please choose a PNG, JPG, or WebP image");
      return;
    }
    if (file.size > MAX_BYTES) {
      toast.error("Profile picture must be under 3 MB");
      return;
    }
    setBusy(true);
    try {
      const fileBase64 = await fileToBase64(file);
      await uploadFn({
        data: { groupId, memberId, fileBase64, mimeType: file.type },
      });
      await onChanged?.();
      toast.success("Profile picture updated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not upload profile picture");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    setBusy(true);
    try {
      await removeFn({ data: { groupId, memberId } });
      await onChanged?.();
      toast.success("Profile picture removed");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove profile picture");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-muted/30 p-4">
      <div className="relative">
        <MemberAvatar name={name} seed={memberId} src={avatarUrl} size="lg" className="ring-2 ring-background shadow-sm" />
        {busy && (
          <div className="absolute inset-0 flex items-center justify-center rounded-full bg-background/70">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="text-sm font-semibold">Profile picture</div>
        <p className="text-xs text-muted-foreground">Visible to everyone in your household (PNG, JPG or WebP, max 3 MB).</p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            <Camera className="h-3.5 w-3.5" />
            {avatarUrl ? "Change photo" : "Upload photo"}
          </Button>
          {avatarUrl && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={handleRemove}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove
            </Button>
          )}
        </div>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          void handlePick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
