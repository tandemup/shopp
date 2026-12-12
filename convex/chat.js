// convex/chat.js
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";

const DEFAULT_ROOM = "compras";
const DEFAULT_USERNAME = "anonymous";
const MAX_MESSAGE_LENGTH = 280;
const MAX_YOUTUBE_MESSAGE_LENGTH = 2048;
const MAX_USERNAME_LENGTH = 40;
const MESSAGE_TTL_MS = 24 * 60 * 60 * 1000;
const ROOM_SUMMARY_MAX_ROOMS = 25;
const ROOM_SUMMARY_MAX_MESSAGES = 200;
const ROOM_DELETE_BATCH_SIZE = 10;

function cleanRoom(value) {
  return (
    String(value || "")
      .trim()
      .toLowerCase()
      .slice(0, 50) || DEFAULT_ROOM
  );
}
function cleanUsername(value) {
  return (
    String(value || "")
      .trim()
      .slice(0, MAX_USERNAME_LENGTH) || DEFAULT_USERNAME
  );
}

const WEB_URL_REGEX = /https?:\/\/[^\s<>"']+/gi;

function normalizeComputerLink(value) {
  try {
    const rawUrl = String(value || "").replace(/[.,!?;:]+$/, "");
    const url = new URL(rawUrl);
    if (!/^https?:$/.test(url.protocol) || !url.hostname) return null;
    url.hash = "";
    return {
      rawUrl,
      normalizedUrl: url.toString(),
      hostname: url.hostname.replace(/^www\./, "").toLowerCase(),
    };
  } catch {
    return null;
  }
}
function cleanText(value) {
  return String(value || "").trim();
}
function cleanClientId(value) {
  const clientId = String(value || "")
    .trim()
    .slice(0, 120);
  return clientId || null;
}

function extractYouTubeVideoId(text) {
  const match = String(text || "").match(
    /(?:youtube\.com\/(?:watch\?(?:[^\s#]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i,
  );
  return match?.[1] || null;
}

function extractYouTubePublishedAt(html) {
  const match = String(html || "").match(
    /["'](?:publishDate|uploadDate)["']\s*:\s*["'](\d{4}-\d{2}-\d{2})(?:T[^"']*)?["']/i,
  );
  if (!match?.[1]) return null;
  const timestamp = Date.parse(`${match[1]}T00:00:00Z`);
  return Number.isFinite(timestamp) ? timestamp : null;
}

async function fetchYouTubePublishedAt(videoId) {
  const response = await fetch(
    `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
    {
      headers: {
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent":
          "Mozilla/5.0 (compatible; Shopp/1.0; +https://shopp-pwa.netlify.app)",
      },
    },
  );
  if (!response.ok) return null;
  return extractYouTubePublishedAt(await response.text());
}

async function getViewer(ctx, clientId) {
  const authUserId = await getAuthUserId(ctx);
  if (authUserId) {
    const user = await ctx.db.get(authUserId);
    return { ownerId: String(authUserId), isAdmin: user?.role === "admin" };
  }
  const cleanId = cleanClientId(clientId);
  return { ownerId: cleanId ? `client:${cleanId}` : null, isAdmin: false };
}

function isOwnedBy(message, ownerId) {
  return Boolean(ownerId && message?.userId && message.userId === ownerId);
}

async function withImageUrls(ctx, message) {
  return {
    ...message,
    files: message.files
      ? await Promise.all(message.files.map(async (file) => ({
          ...file,
          uri: await ctx.storage.getUrl(file.storageId),
        })))
      : undefined,
    images: message.images
      ? await Promise.all(
          message.images.map(async (image) => ({
            ...image,
            uri: await ctx.storage.getUrl(image.storageId),
          })),
        )
      : undefined,
    youtubeAlbum: message.youtubeAlbum
      ? {
          ...message.youtubeAlbum,
          thumbnailUri: message.youtubeAlbum.thumbnailStorageId
            ? await ctx.storage.getUrl(
                message.youtubeAlbum.thumbnailStorageId,
              )
            : undefined,
          lyricsUri: message.youtubeAlbum.lyricsStorageId
            ? await ctx.storage.getUrl(message.youtubeAlbum.lyricsStorageId)
            : undefined,
        }
      : undefined,
    customYouTubePlaylist: message.customYouTubePlaylist
      ? {
          ...message.customYouTubePlaylist,
          tracks: await Promise.all(
            message.customYouTubePlaylist.tracks.map(async (track) => ({
              ...track,
              lyricsUri: track.lyricsStorageId
                ? await ctx.storage.getUrl(track.lyricsStorageId)
                : undefined,
            })),
          ),
        }
      : undefined,
  };
}

export const listMessages = query({
  args: {
    room: v.optional(v.string()),
    limit: v.optional(v.number()),
    clientId: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const room = cleanRoom(args.room);
    const limit = Math.min(Math.max(args.limit ?? 100, 1), 200);
    const now = Date.now();
    const viewer = await getViewer(ctx, args.clientId);

    const messages = await ctx.db
      .query("chatMessages")
      .withIndex("by_room_createdAt", (q) => q.eq("room", room))
      .order("desc")
      .take(limit);

    const visibleMessages = messages
      .filter((message) => {
        if (message.expiresAt && message.expiresAt <= now) return false;
        if (message.status === "blocked") return false;
        if (message.status === "hidden" && !viewer.isAdmin) return false;
        return true;
      })
      .reverse();

    return await Promise.all(
      visibleMessages.map(async (message) => {
        const decorated = await withImageUrls(ctx, message);
        if (room === "musica") {
          const share = await ctx.db.query("chatPlaylistShares").withIndex("by_message",q=>q.eq("messageId", message._id)).first();
          if (share && share.expiresAt > now) decorated.sharedPlaylist = {
            title: share.title, collectionType: share.collectionType, trackCount: share.trackCount,
          };
        }
        const own = isOwnedBy(message, viewer.ownerId);
        const deletedByUser = message.status === "hidden";
        return {
          ...decorated,
          isOwnMessage: own,
          canDelete: viewer.isAdmin || (own && !deletedByUser),
          canEditYouTubeAlbum: viewer.isAdmin || (own && !deletedByUser),
          isAdminViewer: viewer.isAdmin,
          isDeletedByUser: deletedByUser,
        };
      }),
    );
  },
});

export const listRoomSummaries = query({
  args: {
    rooms: v.array(v.object({ id: v.string(), label: v.string() })),
    clientId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.rooms.length > ROOM_SUMMARY_MAX_ROOMS) {
      throw new Error(`Máximo ${ROOM_SUMMARY_MAX_ROOMS} salas por petición.`);
    }
    const viewer = await getViewer(ctx, args.clientId);
    const rooms = await Promise.all(
      args.rooms.map(async ({ id, label }) => {
        const room = cleanRoom(id);
        const control = await ctx.db
          .query("chatRoomControls")
          .withIndex("by_room", (q) => q.eq("room", room))
          .first();
        if (control?.status === "deleted" || (!control?.status && control?.deletedAt)) {
          return { id: room, label, count: 0, hasMore: false, deleted: true, deleting: false };
        }
        const messages = await ctx.db
          .query("chatMessages")
          .withIndex("by_room_createdAt", (q) => q.eq("room", room))
          .order("desc")
          .take(ROOM_SUMMARY_MAX_MESSAGES + 1);
        return {
          id: room,
          label,
          count: Math.min(messages.length, ROOM_SUMMARY_MAX_MESSAGES),
          hasMore: messages.length > ROOM_SUMMARY_MAX_MESSAGES,
          deleted: false,
          deleting: control?.status === "deleting",
        };
      }),
    );
    return { isAdmin: viewer.isAdmin, rooms };
  },
});

export const generateImageUploadUrl = mutation({
  args: {},
  handler: async (ctx) => await ctx.storage.generateUploadUrl(),
});

export const sendMessage = mutation({
  args: {
    room: v.optional(v.string()),
    username: v.optional(v.string()),
    text: v.string(),
    clientId: v.optional(v.string()),
    keepIndefinitely: v.optional(v.boolean()),
    images: v.optional(
      v.array(
        v.object({
          storageId: v.id("_storage"),
          mimeType: v.string(),
          width: v.number(),
          height: v.number(),
          size: v.number(),
        }),
      ),
    ),
    files: v.optional(v.array(v.object({
      storageId: v.id("_storage"),
      name: v.string(),
      mimeType: v.string(),
      size: v.number(),
    }))),
    product: v.optional(
      v.object({
        barcode: v.string(),
        name: v.string(),
        brand: v.optional(v.string()),
        price: v.number(),
        currency: v.string(),
      }),
    ),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const room = cleanRoom(args.room);
    const roomControl = await ctx.db
      .query("chatRoomControls")
      .withIndex("by_room", (q) => q.eq("room", room))
      .first();
    if (
      roomControl?.status === "deleting" ||
      roomControl?.status === "deleted" ||
      (!roomControl?.status && roomControl?.deletedAt)
    ) {
      throw new Error("Esta sala está siendo eliminada o ya fue eliminada por un administrador.");
    }
    const username = cleanUsername(args.username);
    const text = cleanText(args.text);
    const images = Array.isArray(args.images) ? args.images : [];
    const files = Array.isArray(args.files) ? args.files : [];
    if (files.length > 4) throw new Error("Máximo 4 archivos por mensaje.");
    for (const file of files) {
      const extension = file.name?.split(".").pop()?.toLowerCase();
      const expectedMime = extension === "zip" ? "application/zip" : extension === "json" ? "application/json" : null;
      if (!expectedMime || file.mimeType !== expectedMime || !file.name || file.name.length > 160 ||
          !Number.isFinite(file.size) || file.size <= 0 || file.size > 10 * 1024 * 1024) {
        throw new Error("Archivo no válido: solo ZIP y JSON hasta 10 MB.");
      }
      const metadata = await ctx.storage.getMetadata(file.storageId);
      if (!metadata || metadata.size !== file.size || metadata.contentType !== expectedMime) {
        throw new Error("El archivo almacenado no coincide con sus metadatos.");
      }
    }
    if (images.length > 8) throw new Error("Máximo 8 imágenes por mensaje.");
    for (const image of images) {
      if (image.mimeType !== "image/jpeg" || image.size > 10 * 1024 * 1024 || image.size <= 0 ||
          image.width < 1 || image.height < 1 || image.width > 2560 || image.height > 2560) {
        throw new Error("Imagen no válida: solo JPEG, hasta 2560 px y 10 MB.");
      }
      const stored = await ctx.storage.getMetadata(image.storageId);
      if (!stored || stored.size > 10 * 1024 * 1024 || stored.contentType !== "image/jpeg") {
        throw new Error("Archivo de imagen no válido en el almacenamiento.");
      }
    }
    const messageLengthLimit =
      room === "youtube" ? MAX_YOUTUBE_MESSAGE_LENGTH : MAX_MESSAGE_LENGTH;

    if (!text && images.length === 0 && files.length === 0)
      throw new Error("El mensaje no puede estar vacío.");
    if (text.length > messageLengthLimit) {
      throw new Error(
        `El mensaje no puede superar ${messageLengthLimit} caracteres.`,
      );
    }

    const viewer = await getViewer(ctx, args.clientId);
    if (!viewer.ownerId)
      throw new Error("No se pudo identificar este dispositivo.");

    const now = Date.now();
    const messageId = await ctx.db.insert("chatMessages", {
      userId: viewer.ownerId,
      room,
      username,
      text,
      images: images.length > 0 ? images : undefined,
      files: files.length > 0 ? files : undefined,
      product: args.product,
      createdAt: now,
      expiresAt: now + MESSAGE_TTL_MS,
      status: "visible",
      messageStatus: "clean",
    });

    if (room === "informatica") {
      for (const rawUrl of text.match(WEB_URL_REGEX) || []) {
        const link = normalizeComputerLink(rawUrl);
        if (!link) continue;
        const existing = await ctx.db
          .query("computerLinks")
          .withIndex("by_normalizedUrl", (q) =>
            q.eq("normalizedUrl", link.normalizedUrl),
          )
          .first();
        if (!existing) {
          await ctx.db.insert("computerLinks", {
            messageId,
            url: link.rawUrl,
            normalizedUrl: link.normalizedUrl,
            hostname: link.hostname,
            username,
            createdBy: viewer.ownerId,
            favorite: false,
            status: "pending",
            createdAt: now,
            updatedAt: now,
          });
        }
      }
    }

    const youtubeVideoId = room === "noticias" ? extractYouTubeVideoId(text) : null;
    if (youtubeVideoId) {
      await ctx.scheduler.runAfter(
        0,
        internal.chat.enrichYouTubePublishedAt,
        { messageId, videoId: youtubeVideoId },
      );
    }
    return { ok: true, messageId };
  },
});

export const createCustomYouTubePlaylist = mutation({
  args: {
    username: v.optional(v.string()),
    clientId: v.optional(v.string()),
    title: v.string(),
    tracks: v.array(
      v.object({
        kind: v.union(v.literal("single"), v.literal("album")),
        videoId: v.optional(v.string()),
        playlistId: v.optional(v.string()),
        url: v.string(),
        title: v.string(),
        lyrics: v.optional(
          v.object({
            storageId: v.id("_storage"),
            fileName: v.string(),
            mimeType: v.string(),
            size: v.number(),
          }),
        ),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const viewer = await getViewer(ctx, args.clientId);
    if (!viewer.ownerId) {
      throw new Error("No se pudo identificar este dispositivo.");
    }
    const title = cleanText(args.title).slice(0, 120);
    if (!title) throw new Error("Escribe el nombre de la playlist.");
    if (args.tracks.length < 2 || args.tracks.length > 20) {
      throw new Error("La playlist debe contener entre 2 y 20 elementos.");
    }
    const seen = new Set();
    const tracks = args.tracks.map((track, index) => {
      const kind = track.kind === "album" ? "album" : "single";
      const videoId = String(track.videoId || "").trim();
      const playlistId = String(track.playlistId || "").trim();
      const mediaId = kind === "album" ? playlistId : videoId;
      const lyrics = track.lyrics;
      if (
        (kind === "single" && !/^[A-Za-z0-9_-]{11}$/.test(videoId)) ||
        (kind === "album" && !/^[A-Za-z0-9_-]{10,}$/.test(playlistId))
      ) {
        throw new Error(
          `El ${kind === "album" ? "álbum" : "vídeo"} ${index + 1} no es válido.`,
        );
      }
      if (seen.has(`${kind}:${mediaId}`)) {
        throw new Error(`El elemento ${index + 1} está repetido.`);
      }
      seen.add(`${kind}:${mediaId}`);
      if (lyrics) {
        if (!lyrics.fileName.toLowerCase().endsWith(".lrc")) {
          throw new Error(`Las letras del elemento ${index + 1} deben ser .lrc.`);
        }
        if (lyrics.size > 512 * 1024) {
          throw new Error(`El archivo LRC del elemento ${index + 1} supera 512 KB.`);
        }
      }
      return {
        kind,
        videoId: videoId || undefined,
        playlistId: playlistId || undefined,
        url:
          kind === "album"
            ? `https://www.youtube.com/playlist?list=${playlistId}`
            : `https://www.youtube.com/watch?v=${videoId}`,
        title:
          cleanText(track.title).slice(0, 120) ||
          `${kind === "album" ? "Álbum" : "Single"} ${index + 1}`,
        lyricsStorageId: lyrics?.storageId,
        lyricsFileName: lyrics?.fileName.slice(0, 160),
        lyricsMimeType: lyrics?.mimeType,
        lyricsSize: lyrics?.size,
      };
    });
    const now = Date.now();
    const active = await ctx.db.query("chatPlaylistShares")
      .withIndex("by_sender", q => q.eq("senderId", userId))
      .filter(q => q.gt(q.field("expiresAt"), now))
      .take(MAX_ACTIVE_PLAYLIST_SHARES);
    if (active.length >= MAX_ACTIVE_PLAYLIST_SHARES)
      throw new Error(`Máximo ${MAX_ACTIVE_PLAYLIST_SHARES} playlists compartidas activas. Espera a que caduquen.`);
    const messageId = await ctx.db.insert("chatMessages", {
      userId: viewer.ownerId,
      room: "youtube",
      username: cleanUsername(args.username),
      text: title,
      customYouTubePlaylist: { title, tracks },
      createdAt: now,
      expiresAt: now + MESSAGE_TTL_MS,
      status: "visible",
      messageStatus: "clean",
    });
    return { ok: true, messageId };
  },
});

export const updateCustomYouTubePlaylist = mutation({
  args: {
    messageId: v.id("chatMessages"),
    clientId: v.optional(v.string()),
    title: v.string(),
    tracks: v.array(
      v.object({
        kind: v.union(v.literal("single"), v.literal("album")),
        videoId: v.optional(v.string()),
        playlistId: v.optional(v.string()),
        url: v.string(),
        title: v.string(),
        lyricsStorageId: v.optional(v.id("_storage")),
        lyricsFileName: v.optional(v.string()),
        lyricsMimeType: v.optional(v.string()),
        lyricsSize: v.optional(v.number()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const viewer = await getViewer(ctx, args.clientId);
    const message = await ctx.db.get(args.messageId);
    if (!message?.customYouTubePlaylist) throw new Error("La playlist no existe.");
    const own = Boolean(viewer.ownerId && message.userId === viewer.ownerId);
    if (!viewer.isAdmin && !own) {
      throw new Error("Solo el autor o un administrador puede editar la playlist.");
    }
    if (message.status === "hidden") throw new Error("No se puede editar una publicación oculta.");
    const title = cleanText(args.title).slice(0, 120);
    if (!title) throw new Error("Escribe el nombre de la playlist.");
    if (args.tracks.length < 2 || args.tracks.length > 20) {
      throw new Error("La playlist debe contener entre 2 y 20 elementos.");
    }
    const previousIds = new Set(
      message.customYouTubePlaylist.tracks.map((track) => track.lyricsStorageId).filter(Boolean),
    );
    const seen = new Set();
    const tracks = args.tracks.map((track, index) => {
      const kind = track.kind === "album" ? "album" : "single";
      const videoId = String(track.videoId || "").trim();
      const playlistId = String(track.playlistId || "").trim();
      const mediaId = kind === "album" ? playlistId : videoId;
      if ((kind === "single" && !/^[A-Za-z0-9_-]{11}$/.test(videoId)) ||
          (kind === "album" && !/^[A-Za-z0-9_-]{10,}$/.test(playlistId))) {
        throw new Error(`El ${kind === "album" ? "álbum" : "vídeo"} ${index + 1} no es válido.`);
      }
      if (seen.has(`${kind}:${mediaId}`)) throw new Error(`El elemento ${index + 1} está repetido.`);
      seen.add(`${kind}:${mediaId}`);
      if (track.lyricsFileName && !track.lyricsFileName.toLowerCase().endsWith(".lrc")) {
        throw new Error(`Las letras del elemento ${index + 1} deben ser .lrc.`);
      }
      if ((track.lyricsSize || 0) > 512 * 1024) {
        throw new Error(`El archivo LRC del elemento ${index + 1} supera 512 KB.`);
      }
      return {
        kind,
        videoId: videoId || undefined,
        playlistId: playlistId || undefined,
        url: kind === "album"
          ? `https://www.youtube.com/playlist?list=${playlistId}`
          : `https://www.youtube.com/watch?v=${videoId}`,
        title: cleanText(track.title).slice(0, 120) || `${kind === "album" ? "Álbum" : "Single"} ${index + 1}`,
        lyricsStorageId: track.lyricsStorageId,
        lyricsFileName: track.lyricsFileName?.slice(0, 160),
        lyricsMimeType: track.lyricsMimeType,
        lyricsSize: track.lyricsSize,
      };
    });
    await ctx.db.patch(args.messageId, {
      text: title,
      customYouTubePlaylist: { title, tracks },
    });
    const retainedIds = new Set(tracks.map((track) => track.lyricsStorageId).filter(Boolean));
    for (const storageId of previousIds) {
      if (!retainedIds.has(storageId)) {
        try { await ctx.storage.delete(storageId); } catch (error) {
          console.warn("[chat.updateCustomYouTubePlaylist] old lyrics delete failed", error);
        }
      }
    }
    return { ok: true };
  },
});

export const enrichYouTubePublishedAt = internalAction({
  args: {
    messageId: v.id("chatMessages"),
    videoId: v.string(),
  },
  handler: async (ctx, args) => {
    try {
      const publishedAt = await fetchYouTubePublishedAt(args.videoId);
      if (!publishedAt) return;

      await ctx.runMutation(internal.chat.setYouTubePublishedAt, {
        messageId: args.messageId,
        videoId: args.videoId,
        publishedAt,
      });
    } catch (error) {
      console.warn("[chat.enrichYouTubePublishedAt] metadata fetch failed", error);
    }
  },
});

export const getNewsMessagesMissingYouTubeDate = internalQuery({
  args: {},
  handler: async (ctx) => {
    const messages = await ctx.db
      .query("chatMessages")
      .withIndex("by_room_createdAt", (q) => q.eq("room", "noticias"))
      .order("desc")
      .take(100);

    return messages
      .filter((message) => !message.youtubePublishedAt)
      .map((message) => ({
        messageId: message._id,
        videoId: extractYouTubeVideoId(message.text),
      }))
      .filter((message) => Boolean(message.videoId))
      .slice(0, 20);
  },
});

export const refreshNewsYouTubePublishedDates = action({
  args: {},
  handler: async (ctx) => {
    const messages = await ctx.runQuery(
      internal.chat.getNewsMessagesMissingYouTubeDate,
      {},
    );

    await Promise.all(
      messages.map(async ({ messageId, videoId }) => {
        try {
          const publishedAt = await fetchYouTubePublishedAt(videoId);
          if (!publishedAt) return;
          await ctx.runMutation(internal.chat.setYouTubePublishedAt, {
            messageId,
            videoId,
            publishedAt,
          });
        } catch (error) {
          console.warn(
            "[chat.refreshNewsYouTubePublishedDates] metadata fetch failed",
            error,
          );
        }
      }),
    );

    return { ok: true, checked: messages.length };
  },
});

export const setYouTubePublishedAt = internalMutation({
  args: {
    messageId: v.id("chatMessages"),
    videoId: v.string(),
    publishedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message || message.room !== "noticias") return;
    await ctx.db.patch(args.messageId, {
      youtubeVideoId: args.videoId,
      youtubePublishedAt: args.publishedAt,
    });
  },
});

export const updateYouTubeAlbum = mutation({
  args: {
    messageId: v.id("chatMessages"),
    clientId: v.optional(v.string()),
    title: v.string(),
    thumbnail: v.optional(
      v.object({
        storageId: v.id("_storage"),
        mimeType: v.string(),
        width: v.number(),
        height: v.number(),
        size: v.number(),
      }),
    ),
    lyrics: v.optional(
      v.object({
        storageId: v.id("_storage"),
        fileName: v.string(),
        mimeType: v.string(),
        size: v.number(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message) throw new Error("La publicación ya no existe.");

    const viewer = await getViewer(ctx, args.clientId);
    const ownMessage = isOwnedBy(message, viewer.ownerId);
    if (!ownMessage && !viewer.isAdmin) {
      throw new Error(
        "Solo el autor o un administrador puede editar el álbum.",
      );
    }
    if (message.status === "hidden" || message.status === "blocked") {
      throw new Error("No se puede editar una publicación oculta.");
    }

    const title = String(args.title || "")
      .trim()
      .slice(0, 120);
    if (!title) throw new Error("Escribe el nombre del álbum.");

    const previous = message.youtubeAlbum;
    const thumbnail = args.thumbnail;
    const lyrics = args.lyrics;
    if (lyrics) {
      if (!lyrics.fileName.toLowerCase().endsWith(".lrc")) {
        throw new Error("El fichero de letras debe tener extensión .lrc.");
      }
      if (lyrics.size > 512 * 1024) {
        throw new Error("El fichero LRC no puede superar 512 KB.");
      }
    }
    const nextAlbum = thumbnail
      ? {
          ...previous,
          title,
          thumbnailStorageId: thumbnail.storageId,
          mimeType: thumbnail.mimeType,
          width: thumbnail.width,
          height: thumbnail.height,
          size: thumbnail.size,
        }
      : { ...previous, title };
    if (lyrics) {
      nextAlbum.lyricsStorageId = lyrics.storageId;
      nextAlbum.lyricsFileName = lyrics.fileName.slice(0, 160);
      nextAlbum.lyricsMimeType = lyrics.mimeType;
      nextAlbum.lyricsSize = lyrics.size;
    }
    await ctx.db.patch(args.messageId, { youtubeAlbum: nextAlbum });

    if (
      thumbnail &&
      previous?.thumbnailStorageId &&
      previous.thumbnailStorageId !== thumbnail.storageId
    ) {
      try {
        await ctx.storage.delete(previous.thumbnailStorageId);
      } catch (error) {
        console.warn(
          "[chat.updateYouTubeAlbum] old thumbnail delete failed",
          error,
        );
      }
    }
    if (
      lyrics &&
      previous?.lyricsStorageId &&
      previous.lyricsStorageId !== lyrics.storageId
    ) {
      try {
        await ctx.storage.delete(previous.lyricsStorageId);
      } catch (error) {
        console.warn(
          "[chat.updateYouTubeAlbum] old lyrics delete failed",
          error,
        );
      }
    }
    return { ok: true };
  },
});

async function deleteMessagePermanently(ctx, message) {
  for (const file of message.files || []) {
    try {
      await ctx.storage.delete(file.storageId);
    } catch (error) {
      console.warn("[chat.deleteRoom] attached file cleanup failed", error);
    }
  }
  for (const image of message.images || []) {
    try {
      await ctx.storage.delete(image.storageId);
    } catch (error) {
      console.warn("[chat.deleteRoom] image cleanup failed", error);
    }
  }
  const album = message.youtubeAlbum;
  for (const storageId of [album?.thumbnailStorageId, album?.lyricsStorageId]) {
    if (!storageId) continue;
    try {
      await ctx.storage.delete(storageId);
    } catch (error) {
      console.warn("[chat.deleteRoom] album asset cleanup failed", error);
    }
  }
  for (const track of message.customYouTubePlaylist?.tracks || []) {
    if (!track.lyricsStorageId) continue;
    try {
      await ctx.storage.delete(track.lyricsStorageId);
    } catch (error) {
      console.warn("[chat.deleteRoom] track lyrics cleanup failed", error);
    }
  }
  const shares = await ctx.db
    .query("chatPlaylistShares")
    .withIndex("by_message", (q) => q.eq("messageId", message._id))
    .take(10);
  for (const share of shares) await ctx.db.delete(share._id);
  await ctx.db.delete(message._id);
}

export const deleteRoom = mutation({
  args: {
    room: v.string(),
    removeRoom: v.boolean(),
    clientId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const viewer = await getViewer(ctx, args.clientId);
    if (!viewer.isAdmin) {
      throw new Error("Solo un administrador puede borrar salas y mensajes.");
    }
    const room = cleanRoom(args.room);
    const control = await ctx.db
      .query("chatRoomControls")
      .withIndex("by_room", (q) => q.eq("room", room))
      .first();
    if (control?.status === "deleted" || (!control?.status && control?.deletedAt)) {
      return { ok: true, started: false, deleted: true };
    }
    if (control?.status === "deleting") {
      return { ok: true, started: false, deleting: true };
    }

    const values = {
      room,
      status: "deleting",
      removeRoom: args.removeRoom,
      startedAt: Date.now(),
      deletedBy: viewer.ownerId || "admin",
    };
    if (control) await ctx.db.patch(control._id, values);
    else await ctx.db.insert("chatRoomControls", values);

    await ctx.scheduler.runAfter(0, internal.chat.deleteRoomBatch, {
      room,
      cursor: null,
    });
    return { ok: true, started: true, batchSize: ROOM_DELETE_BATCH_SIZE };
  },
});

export const deleteRoomBatch = internalMutation({
  args: {
    room: v.string(),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    const room = cleanRoom(args.room);
    const control = await ctx.db
      .query("chatRoomControls")
      .withIndex("by_room", (q) => q.eq("room", room))
      .first();
    if (!control || control.status !== "deleting") {
      return { ok: true, done: true, deleted: 0 };
    }

    const page = await ctx.db
      .query("chatMessages")
      .withIndex("by_room_createdAt", (q) => q.eq("room", room))
      .order("asc")
      .paginate({ numItems: ROOM_DELETE_BATCH_SIZE, cursor: args.cursor });
    for (const message of page.page) {
      await deleteMessagePermanently(ctx, message);
    }

    if (page.isDone) {
      if (control.removeRoom) {
        await ctx.db.patch(control._id, {
          status: "deleted",
          deletedAt: Date.now(),
        });
      } else {
        // Built-in rooms remain available after their messages are cleared.
        await ctx.db.delete(control._id);
      }
      return { ok: true, done: true, deleted: page.page.length };
    }

    await ctx.scheduler.runAfter(0, internal.chat.deleteRoomBatch, {
      room,
      cursor: page.continueCursor,
    });
    return { ok: true, done: false, deleted: page.page.length };
  },
});

export const deleteMessage = mutation({
  args: {
    messageId: v.id("chatMessages"),
    clientId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (!message) return { ok: true, hidden: false };

    const viewer = await getViewer(ctx, args.clientId);
    const ownMessage = isOwnedBy(message, viewer.ownerId);
    if (!ownMessage && !viewer.isAdmin) {
      throw new Error("Solo el autor puede borrar esta publicación.");
    }

    if (viewer.isAdmin) {
      // El administrador realiza un borrado definitivo, también de los adjuntos.
      for (const file of message.files || []) {
        try { await ctx.storage.delete(file.storageId); } catch (error) {
          console.warn("[chat] attached file cleanup failed", error);
        }
      }
      if (Array.isArray(message.images)) {
        for (const image of message.images) {
          try {
            await ctx.storage.delete(image.storageId);
          } catch (error) {
            console.warn("[chat.deleteMessage] storage delete failed", error);
          }
        }
      }
      if (message.youtubeAlbum?.thumbnailStorageId) {
        try {
          await ctx.storage.delete(message.youtubeAlbum.thumbnailStorageId);
        } catch (error) {
          console.warn(
            "[chat.deleteMessage] album thumbnail delete failed",
            error,
          );
        }
      }
      if (message.youtubeAlbum?.lyricsStorageId) {
        try {
          await ctx.storage.delete(message.youtubeAlbum.lyricsStorageId);
        } catch (error) {
          console.warn("[chat.deleteMessage] lyrics delete failed", error);
        }
      }
      if (message.customYouTubePlaylist?.tracks) {
        for (const track of message.customYouTubePlaylist.tracks) {
          if (!track.lyricsStorageId) continue;
          try {
            await ctx.storage.delete(track.lyricsStorageId);
          } catch (error) {
            console.warn("[chat.deleteMessage] track lyrics delete failed", error);
          }
        }
      }
      await ctx.db.delete(args.messageId);
      return { ok: true, hidden: false, deleted: true };
    }

    if (message.status !== "hidden") {
      // Borrado lógico: se conserva el registro y las imágenes para el administrador.
      await ctx.db.patch(args.messageId, { status: "hidden" });
    }
    return { ok: true, hidden: true };
  },
});

export const deleteExpiredMessages = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const expired = await ctx.db
      .query("chatMessages")
      .withIndex("by_expiresAt", (q) => q.gte("expiresAt", 0).lte("expiresAt", now))
      .take(ROOM_DELETE_BATCH_SIZE);

    for (const message of expired) {
      await deleteMessagePermanently(ctx, message);
    }
    if (expired.length === ROOM_DELETE_BATCH_SIZE) {
      await ctx.scheduler.runAfter(0, internal.chat.deleteExpiredMessages, {});
    }
    return {
      ok: true,
      deleted: expired.length,
      hasMore: expired.length === ROOM_DELETE_BATCH_SIZE,
    };
  },
});

// Adjuntos temporales: solo usuarios autenticados; no exponer el JSON en listMessages.
const MAX_ACTIVE_PLAYLIST_SHARES = 20;
const MAX_SHARED_PLAYLIST_BYTES = 180 * 1024;
export const shareLocalPlaylist = mutation({
  args: { title: v.string(), username: v.string(), collectionType: v.union(v.literal("playlist"),v.literal("classical")), payload: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Inicia sesión para compartir playlists.");
    const user = await ctx.db.get(userId);
    if (!user || user.status === "blocked") throw new Error("Cuenta no autorizada.");
    if (new TextEncoder().encode(args.payload).length > MAX_SHARED_PLAYLIST_BYTES)
      throw new Error("Playlist demasiado grande para compartir por chat (180 KB). Exporta un ZIP.");
    let item;
    try { item = JSON.parse(args.payload); } catch { throw new Error("JSON inválido."); }
    if (!item || item.collectionType !== args.collectionType || !Array.isArray(item.tracks) ||
        item.tracks.length < 1 || item.tracks.length > 150 ||
        String(item.title || "").trim() !== args.title.trim() || args.title.length > 140 ||
        item.tracks.some(t => !t || typeof t.title !== "string" || t.title.length > 200 ||
          !/^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)[A-Za-z0-9_-]{11}/.test(String(t.url || "")) ||
          (t.lyricsBackup && (typeof t.lyricsBackup.text !== "string" ||
            new TextEncoder().encode(t.lyricsBackup.text).length > 512 * 1024))))
      throw new Error("Playlist no válida o con contenido fuera de los límites.");
    const now = Date.now();
    const active = await ctx.db.query("chatPlaylistShares")
      .withIndex("by_sender", q => q.eq("senderId", userId))
      .filter(q => q.gt(q.field("expiresAt"), now))
      .take(MAX_ACTIVE_PLAYLIST_SHARES);
    if (active.length >= MAX_ACTIVE_PLAYLIST_SHARES)
      throw new Error(`Máximo ${MAX_ACTIVE_PLAYLIST_SHARES} playlists compartidas activas. Espera a que caduquen.`);
    const messageId = await ctx.db.insert("chatMessages", {
      userId: String(userId), room: "musica", username: cleanUsername(args.username),
      text: `Playlist compartida: ${args.title.trim().slice(0, 140)}`,
      createdAt: now, expiresAt: now + MESSAGE_TTL_MS,
      status: "visible", messageStatus: "clean",
    });
    await ctx.db.insert("chatPlaylistShares", { messageId, senderId: userId,
      collectionType: args.collectionType, title: args.title.trim(),
      trackCount: item.tracks.length, payload: args.payload, expiresAt: now + MESSAGE_TTL_MS });
    return messageId;
  },
});

export const getSharedPlaylist = query({
  args: { messageId: v.id("chatMessages") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Inicia sesión para importar playlists.");
    const user = await ctx.db.get(userId);
    if (!user || user.status === "blocked") throw new Error("Cuenta no autorizada.");
    const message = await ctx.db.get(args.messageId);
    if (!message || message.room !== "musica" || message.status !== "visible" ||
        (message.expiresAt && message.expiresAt <= Date.now())) throw new Error("Adjunto no disponible.");
    const share = await ctx.db.query("chatPlaylistShares").withIndex("by_message",q=>q.eq("messageId",args.messageId)).first();
    if (!share || share.expiresAt <= Date.now()) throw new Error("Adjunto caducado.");
    return { payload: share.payload, collectionType: share.collectionType };
  },
});
