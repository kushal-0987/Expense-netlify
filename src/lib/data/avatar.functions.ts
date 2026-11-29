import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const uuidRe = /^[0-9a-f-]{36}$/i;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_BYTES = 3 * 1024 * 1024;

async function ensureAvatarsBucket(sb: Awaited<ReturnType<typeof getAdmin>>) {
  const { data: buckets } = await sb.storage.listBuckets();
  const exists = (buckets ?? []).some((b) => b.id === "avatars");
  if (!exists) {
    await sb.storage.createBucket("avatars", {
      public: true,
      fileSizeLimit: MAX_BYTES,
      allowedMimeTypes: ["image/png", "image/jpeg", "image/webp"],
    });
  }
}

async function getAdmin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

function extractStoragePath(avatarUrl: string | null | undefined): string | null {
  if (!avatarUrl) return null;
  const marker = "/storage/v1/object/public/avatars/";
  const idx = avatarUrl.indexOf(marker);
  if (idx === -1) return null;
  return avatarUrl.slice(idx + marker.length).split("?")[0] || null;
}

/**
 * Allows any household member to upload/update their own profile picture (or an admin for any member).
 * Stored in a public `avatars` bucket and written to `group_members.avatar_url` so all members can see it.
 */
export const uploadMemberAvatar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (d: { groupId: string; memberId: string; fileBase64: string; mimeType: string }) => {
      if (!uuidRe.test(d.groupId)) throw new Error("Invalid household");
      if (!uuidRe.test(d.memberId)) throw new Error("Invalid member");
      if (!ALLOWED_MIME.has(d.mimeType)) throw new Error("Use a PNG, JPG or WebP image");
      if (typeof d.fileBase64 !== "string" || !d.fileBase64.length) throw new Error("No image data provided");
      return d;
    },
  )
  .handler(async ({ data, context }) => {
    const { data: { user: authUser } } = await context.supabase.auth.getUser();
    if (!authUser) throw new Error("Please sign in first");
    const sb = await getAdmin();

    const { data: member, error: memErr } = await sb
      .from("group_members")
      .select("id, group_id, user_id, avatar_url")
      .eq("id", data.memberId)
      .eq("group_id", data.groupId)
      .maybeSingle();

    if (memErr || !member) throw new Error("Member not found");

    const isOwner = member.user_id === authUser.id;
    let isAdmin = false;
    if (!isOwner) {
      const { data: ok } = await context.supabase.rpc("is_group_admin", { _group_id: data.groupId });
      isAdmin = !!ok;
    }
    if (!isOwner && !isAdmin) {
      throw new Error("You can only change your own profile picture");
    }

    const buffer = Buffer.from(data.fileBase64, "base64");
    if (buffer.byteLength > MAX_BYTES) {
      throw new Error("Image must be under 3 MB");
    }

    await ensureAvatarsBucket(sb);

    const ext = data.mimeType === "image/png" ? "png" : data.mimeType === "image/webp" ? "webp" : "jpg";
    const path = `${data.groupId}/${data.memberId}/${Date.now()}.${ext}`;

    const { error: uploadErr } = await sb.storage
      .from("avatars")
      .upload(path, buffer, { contentType: data.mimeType, upsert: false });

    if (uploadErr) {
      throw new Error(uploadErr.message || "Could not upload profile picture");
    }

    const { data: pub } = sb.storage.from("avatars").getPublicUrl(path);
    const avatarUrl = pub.publicUrl;

    const { error: updateErr } = await sb
      .from("group_members")
      .update({ avatar_url: avatarUrl })
      .eq("id", member.id);

    if (updateErr) throw new Error("Could not save profile picture");

    if (member.user_id) {
      await sb.from("profiles").update({ avatar_url: avatarUrl }).eq("id", member.user_id);
    }

    const oldPath = extractStoragePath(member.avatar_url);
    if (oldPath) {
      await sb.storage.from("avatars").remove([oldPath]).catch(() => {});
    }

    return { avatarUrl };
  });

/**
 * Allows a member (or admin) to remove their profile picture.
 */
export const removeMemberAvatar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { groupId: string; memberId: string }) => {
    if (!uuidRe.test(d.groupId)) throw new Error("Invalid household");
    if (!uuidRe.test(d.memberId)) throw new Error("Invalid member");
    return d;
  })
  .handler(async ({ data, context }) => {
    const { data: { user: authUser } } = await context.supabase.auth.getUser();
    if (!authUser) throw new Error("Please sign in first");
    const sb = await getAdmin();

    const { data: member, error: memErr } = await sb
      .from("group_members")
      .select("id, group_id, user_id, avatar_url")
      .eq("id", data.memberId)
      .eq("group_id", data.groupId)
      .maybeSingle();

    if (memErr || !member) throw new Error("Member not found");

    const isOwner = member.user_id === authUser.id;
    let isAdmin = false;
    if (!isOwner) {
      const { data: ok } = await context.supabase.rpc("is_group_admin", { _group_id: data.groupId });
      isAdmin = !!ok;
    }
    if (!isOwner && !isAdmin) {
      throw new Error("You can only remove your own profile picture");
    }

    const { error: updateErr } = await sb
      .from("group_members")
      .update({ avatar_url: null })
      .eq("id", member.id);

    if (updateErr) throw new Error("Could not remove profile picture");

    if (member.user_id) {
      await sb.from("profiles").update({ avatar_url: null }).eq("id", member.user_id);
    }

    const oldPath = extractStoragePath(member.avatar_url);
    if (oldPath) {
      await sb.storage.from("avatars").remove([oldPath]).catch(() => {});
    }

    return { ok: true };
  });
