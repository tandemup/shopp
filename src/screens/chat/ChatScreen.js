import * as outbox from "@/src/services/chatOutbox";
import { readPlaylistImportAsset } from "@/src/services/playlistArchiveImport";
import { COLORS } from "@/src/constants/colors";
// src/screens/ChatScreen.js
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  FlatList,
  Image,
  Linking,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  Share,
  StyleSheet,
  View,
} from "react-native";
import {
  I18nText as Text,
  I18nTextInput as TextInput,
  useI18n,
} from "@/src/i18n";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import * as DocumentPicker from "expo-document-picker";
import {
  useChatMessages,
  useChatRoomSummaries,
  useChatReadError,
  useChatRetry,
  useChatBasicActions,
  useChatMediaActions,
  useChatExtendedActions,
} from "@/src/hooks/useChatBackend";
import { safeAlert } from "@/src/components/ui/alert/safeAlert";
import YouTubePlaylistPlayer from "@/src/components/chat/YouTubePlaylistPlayer";
import CustomYouTubePlaylistPlayer from "@/src/components/chat/CustomYouTubePlaylistPlayer";
import WebPreviewCard from "@/src/components/chat/WebPreviewCard";
import { extractUrlsFromText, extractYouTubeLinks, parseYouTubeUrl } from "@/src/services/urlSafety";
import { libraryJsonApi } from "@/src/services/libraryJsonApi";
import { storage as deviceStorage } from "@/src/storage/storage";
import { randomUUID as makeDeviceUuid } from "expo-crypto";
import * as playlistRepo from "@/src/storage/playlists/playlistRepository";
import { makePlaylistBackupV2 } from "@/src/services/playlistBackupV2";
import { validatePlaylistBackupV2 } from "@/src/services/playlistImportV2";
import { importPlaylistsLocally } from "@/src/services/playlistLocalImport";

function sharePreviewSources(playlist) {
  const track = playlist.tracks?.[0];
  const artwork = [track?.artworkUrl, playlist.artworkUrl, playlist.coverImage, playlist.imageUrl]
    .find(uri => typeof uri === "string" && /^(https:\/\/[^\s]+$|data:image\/(jpeg|png|webp);base64,)/i.test(uri));
  const id = track?.videoId || parseYouTubeUrl(track?.url || "").videoId;
  const thumbnail = /^[\w-]{11}$/.test(id || "") ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : null;
  return [artwork, thumbnail].filter(Boolean);
}

function SharePreview({ playlist }) {
  const [index, setIndex] = useState(0);
  const uri = sharePreviewSources(playlist)[index];
  return (
    <View style={styles.sharePreview}>
      {uri ? (
        <Image key={uri} source={{ uri }} resizeMode="cover" accessible={false}
          style={styles.sharePreviewImage} onError={() => setIndex(index + 1)} />
      ) : <Ionicons name="musical-notes-outline" size={22} color="#475569" />}
    </View>
  );
}

const shareKey = message => String(message._id) + ':' + String(message.createdAt);
async function downloadDeviceId(owner) {
  const key = '@shopp/chat-download-device/v1/' + owner;
  const existing = await deviceStorage.getString(key);
  if (existing) return existing;
  const id = makeDeviceUuid();
  await deviceStorage.setString(key, id);
  return id;
}

function sharedPlaylistTrackLimit(nodeMode, collectionType) {
  if (!nodeMode) return 150;
  return collectionType === "classical" ? 1000 : 20;
}

function normalizeRoomName(value) {
  return String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
}

function formatRoomHashtag(label, id) {
  return `#${normalizeRoomName(label) || normalizeRoomName(id)}`;
}

const ROOMS = [
  { id: "compras", label: "Compras", icon: "cart-outline" },
  { id: "musica", label: "Música", icon: "musical-notes-outline" },
  { id: "youtube", label: "YouTube", icon: "logo-youtube" },
];
const NORMALIZED_ROOM_NAMES_KEY = "shopp-chat-normalized-room-names";
const CUSTOM_ROOMS_STORAGE_KEY = "shopp-chat-custom-rooms";
const MAX_MESSAGE_LENGTH = 280;
const MAX_YOUTUBE_MESSAGE_LENGTH = 2048;
const MAX_IMAGES = 8;
const MAX_FILES = 4;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FILE_TYPES = { zip: "application/zip", json: "application/json" };
const CHAT_IMAGE_MAX_DIMENSION = 2560;
const CHAT_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const CHAT_CLIENT_ID_KEY = "shopp-chat-client-id";
const ROOM_SUMMARY_PAGE_SIZE = 25;

function createChatClientId() {
  if (typeof globalThis?.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `client-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function getOrCreateChatClientId() {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    try {
      const saved = window.localStorage?.getItem(CHAT_CLIENT_ID_KEY);
      if (saved?.trim()) return saved.trim();
      const next = createChatClientId();
      window.localStorage?.setItem(CHAT_CLIENT_ID_KEY, next);
      return next;
    } catch {}
  }
  return createChatClientId();
}
function createDefaultAlias(initialAlias) {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    const saved = window.localStorage?.getItem("shopp-chat-alias");
    if (saved?.trim()) return saved.trim();
    if (initialAlias?.trim()) return initialAlias.trim();
    const ua = window.navigator?.userAgent || "";
    if (/iPhone/i.test(ua)) return "iPhone";
    if (/iPad/i.test(ua)) return "iPad";
    if (/Android/i.test(ua)) return "Android";
    if (/Safari/i.test(ua) && !/Chrome/i.test(ua)) return "Safari";
    if (/Chrome/i.test(ua)) return "Chrome";
  }
  if (initialAlias?.trim()) return initialAlias.trim();
  return Platform.OS === "ios"
    ? "iPhone"
    : Platform.OS === "android"
      ? "Android"
      : "anonymous";
}

function saveAlias(alias) {
  if (Platform.OS !== "web" || typeof window === "undefined") return;
  try {
    window.localStorage?.setItem("shopp-chat-alias", alias);
  } catch {}
}

function playlistJsonFileName(value) {
  return `${
    String(value || "playlist")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "playlist"
  }.json`;
}

async function exportPlaylistJsonFile(title, tracks) {
  const data = {
    version: 1,
    type: "shopp-youtube-playlist",
    title: title.trim(),
    exportedAt: new Date().toISOString(),
    tracks: tracks.map((track, index) => ({
      kind: track.kind === "album" ? "album" : "single",
      title: track.title.trim() || `Elemento ${index + 1}`,
      url: parseYouTubeUrl(track.url.trim()).playableUrl,
      ...(track.lyrics?.fileName
        ? { lyricsFileName: track.lyrics.fileName }
        : {}),
    })),
  };
  const fileName = playlistJsonFileName(title);
  const json = JSON.stringify(data, null, 2);
  if (Platform.OS === "web" && typeof document !== "undefined") {
    const url = URL.createObjectURL(
      new Blob([json], { type: "application/json" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    return;
  }
  const FileSystem = await import("expo-file-system/legacy");
  const uri = `${FileSystem.cacheDirectory}${fileName}`;
  await FileSystem.writeAsStringAsync(uri, json, {
    encoding: FileSystem.EncodingType.UTF8,
  });
  await Share.share({
    title: fileName,
    url: uri,
    message: Platform.OS === "android" ? json : undefined,
  });
}

function parsePlaylistJsonForEditor(value) {
  if (
    value?.type !== "shopp-youtube-playlist" ||
    !String(value.title || "").trim()
  ) {
    throw new Error("El fichero no es una playlist de Shopp compatible.");
  }
  if (
    !Array.isArray(value.tracks) ||
    value.tracks.length < 2 ||
    value.tracks.length > 20
  ) {
    throw new Error("La playlist debe contener entre 2 y 20 elementos.");
  }
  return {
    title: String(value.title).trim(),
    tracks: value.tracks.map((track, index) => {
      const kind = track.kind === "album" ? "album" : "single";
      const url = String(track.url || "").trim();
      const parsed = parseYouTubeUrl(url);
      if (
        !parsed.isValid ||
        (kind === "album" ? !parsed.playlistId : !parsed.videoId)
      ) {
        throw new Error(
          `El elemento ${index + 1} no contiene un enlace de YouTube válido.`,
        );
      }
      return {
        kind,
        title: String(track.title || "").trim() || `Elemento ${index + 1}`,
        url,
        lyrics: null,
      };
    }),
  };
}

function formatTime(timestamp, language = "es") {
  if (!timestamp) return "";
  try {
    return new Date(timestamp).toLocaleTimeString(
      language === "en" ? "en-GB" : "es-ES",
      {
        hour: "2-digit",
        minute: "2-digit",
      },
    );
  } catch {
    return "";
  }
}

function getDateKey(timestamp) {
  if (!timestamp) return "unknown";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "unknown";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatDateLabel(timestamp, language = "es") {
  if (!timestamp)
    return language === "en" ? "Unknown date" : "Fecha desconocida";

  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return language === "en" ? "Unknown date" : "Fecha desconocida";
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const messageDate = new Date(date);
  messageDate.setHours(0, 0, 0, 0);
  const dayDifference = Math.round(
    (today.getTime() - messageDate.getTime()) / 86400000,
  );

  if (dayDifference === 0) return language === "en" ? "Today" : "Hoy";
  if (dayDifference === 1) return language === "en" ? "Yesterday" : "Ayer";

  return date.toLocaleDateString(language === "en" ? "en-GB" : "es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
}

function formatExpiryCountdown(expiresAt, now) {
  const minutes = Math.max(0, Math.ceil((expiresAt - now) / 60000));
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

function Message({
  item,
  language,
  onDelete,
  onEditAlbum,
  onEditCustomPlaylist,
  onImagePress,
  savedHere,
  onImportSharedPlaylist,
  now,
  deleting,
}) {
  const mine = item.isOwnMessage === true;
  const deletedForUsers = item.isDeletedByUser === true;
  const timestamp = item.createdAt || item._creationTime;
  const content = {
    text: item.text || "",
    images: Array.isArray(item.images)
      ? item.images.map((image) => image?.uri).filter(Boolean)
      : [],
  };
  const attachedFiles = Array.isArray(item.files) ? item.files : [];
  const youtubeLinks = useMemo(() => extractYouTubeLinks(content.text), [content.text]);
  const youtubeMedia = youtubeLinks[0] ?? null;
  const webPreviewUrl = useMemo(() => {
    if (youtubeMedia) return null;
    return extractUrlsFromText(content.text)[0] || null;
  }, [content.text, youtubeMedia]);
  const isYouTubeAlbum =
    youtubeMedia?.playlistId?.startsWith("OLAK5uy_") === true;
  const isYouTubePlaylist = Boolean(youtubeMedia?.playlistId);
  const customPlaylist = item.customYouTubePlaylist;
  const sharedPlaylist = item.sharedPlaylist;
  const shareLabel = sharedPlaylist?.byMe ? 'Compartida por ti' : savedHere ? 'Ya guardada en este dispositivo' : '';
  const sharedTrackCount = sharedPlaylist?.trackCount;
  const messageIsOnlyYouTubeLink = youtubeMedia && /^\S+$/.test(content.text.trim()) &&
    parseYouTubeUrl(content.text.trim()).isValid;
  const showMessageText = content.text && !customPlaylist && !messageIsOnlyYouTubeLink &&
    (!sharedPlaylist || content.text !== `Playlist compartida: ${sharedPlaylist.title}`);
  return (
    <View style={[styles.messageRow, mine && styles.messageRowMine]}>
      <View
        style={[
          styles.bubble,
          mine && styles.bubbleMine,
          sharedPlaylist && styles.sharedPlaylistBubble,
          customPlaylist && styles.bubbleYouTube,
          youtubeMedia && styles.youtubePost,
          deletedForUsers && styles.bubbleDeletedAdmin,
        ]}
      >
        {!youtubeMedia && !customPlaylist ? (
          <View style={styles.messageHeader}>
            <Text style={styles.username} numberOfLines={1}>
              {item.username || "anonymous"}
            </Text>

            <View style={styles.messageHeaderActions}>
              <Text style={styles.time}>{formatTime(timestamp, language)}</Text>

              {item.canDelete === true ? (
                <Pressable
                  onPress={() => onDelete?.(item)}
                  disabled={deleting}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.deleteMessageButton,
                    pressed && styles.deleteMessageButtonPressed,
                    deleting && styles.deleteMessageButtonDisabled,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={
                    language === "en" ? "Delete post" : "Borrar publicación"
                  }
                >
                  <Ionicons name="trash-outline" size={15} color="#dc2626" />
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}
        {item.expiresAt ? (
          <Text style={styles.expiryCountdown}>
            {language === "en" ? "Deletes in" : "Se borra en"} {formatExpiryCountdown(item.expiresAt, now)}
          </Text>
        ) : null}
        {deletedForUsers ? (
          <View style={styles.deletedAdminNotice}>
            <Ionicons name="eye-outline" size={13} color="#92400e" />
            <Text style={styles.deletedAdminNoticeText}>
              {language === "en"
                ? "Deleted by the author · visible only to administrators"
                : "Borrado por el autor · visible solo para administradores"}
            </Text>
          </View>
        ) : null}
        {content.images.length ? (
          <View style={styles.messageImagesPanel}>
            {content.images.map((uri, index) => (
              <Pressable
                key={`${item._id || item.id}-image-${index}`}
                onPress={() => onImagePress?.(uri)}
                style={
                  content.images.length === 1
                    ? styles.messageImageSingle
                    : styles.messageImage
                }
                accessibilityRole="button"
                accessibilityLabel={
                  language === "en" ? "Enlarge image" : "Ampliar imagen"
                }
              >
                <Image
                  source={{ uri }}
                  style={styles.messageImageFill}
                  resizeMode="cover"
                />
              </Pressable>
            ))}
          </View>
        ) : null}
        {attachedFiles.length > 0 ? (
          <View style={{ gap: 7, marginTop: 8 }}>
            {attachedFiles.map((file, index) => (
              <Pressable
                key={`${item._id}-file-${index}`}
                onPress={() =>
                  file.uri &&
                  Linking.openURL(file.uri).catch(() =>
                    safeAlert("Archivo", "No se pudo abrir el archivo."),
                  )
                }
                disabled={!file.uri}
                accessibilityRole="link"
                accessibilityLabel={`${language === "en" ? "Download" : "Descargar"} ${file.name}`}
                style={{
                  flexDirection: "row",
                  gap: 10,
                  alignItems: "center",
                  padding: 12,
                  borderWidth: 1,
                  borderColor: "#bfdbfe",
                  backgroundColor: "#eff6ff",
                  borderRadius: 12,
                }}
              >
                <Ionicons
                  name="document-attach-outline"
                  size={23}
                  color="#2563eb"
                />
                <View style={{ flex: 1 }}>
                  <Text
                    numberOfLines={2}
                    style={{ fontWeight: "700", color: "#1e40af" }}
                  >
                    {file.name}
                  </Text>
                  <Text style={{ color: "#64748b", fontSize: 12 }}>
                    {(file.size / 1048576).toFixed(2)} MB ·{" "}
                    {language === "en"
                      ? "Open / download"
                      : "Abrir / descargar"}
                  </Text>
                </View>
                <Ionicons name="download-outline" size={21} color="#2563eb" />
              </Pressable>
            ))}
          </View>
        ) : null}
        {showMessageText ? (
          <Text
            style={[
              styles.messageText,
              content.images.length > 0 && styles.messageTextAfterImage,
            ]}
          >
            {content.text}
          </Text>
        ) : null}
        {sharedPlaylist ? (
          <View style={styles.sharedPlaylistCard}>
            <View style={styles.sharedPlaylistSummary}>
              <View style={styles.sharedPlaylistIcon}>
                <Ionicons name="musical-notes-outline" size={22} color="#1d4ed8" />
              </View>
              <View style={styles.sharedPlaylistCopy}>
                <Text style={styles.sharedPlaylistTitle}>{sharedPlaylist.title}</Text>
                <Text style={styles.sharedPlaylistDetails}>
                  {sharedPlaylist.collectionType === "classical" ? "Música clásica" : "Música"}
                  {` · ${sharedTrackCount} ${sharedTrackCount === 1 ? "pista" : "pistas"}`}
                  {Number.isInteger(sharedPlaylist.downloads) && ` · ${sharedPlaylist.downloads} ${sharedPlaylist.downloads === 1 ? 'descarga' : 'descargas'}`}
                </Text>
              </View>
            </View>
            {shareLabel ? (
              <View style={[styles.sharedPlaylistImport, {backgroundColor: '#dcfce7'}]}>
                <Ionicons name="checkmark-circle-outline" size={18} color="#166534" />
                <Text style={[styles.sharedPlaylistActionText, {color: '#166534'}]}>{shareLabel}</Text>
              </View>
            ) : <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Guardar playlist: ${sharedPlaylist.title}`}
              onPress={() => onImportSharedPlaylist?.(item)}
              style={({ pressed }) => [styles.sharedPlaylistImport, pressed && styles.sharedPlaylistPressed]}
            >
              <Ionicons name="download-outline" size={18} color="#1d4ed8" />
              <Text style={styles.sharedPlaylistActionText}>Guardar en este dispositivo</Text>
            </Pressable>}
          </View>
        ) : null}
        {webPreviewUrl ? <WebPreviewCard url={webPreviewUrl} compact /> : null}
        {customPlaylist ? (
          <CustomYouTubePlaylistPlayer
            playlist={customPlaylist}
            userName={item.username || "anonymous"}
            dateLabel={formatTime(timestamp, language)}
            canDelete={item.canDelete === true}
            canEdit={item.canEditYouTubeAlbum === true}
            deleting={deleting}
            onDelete={() => onDelete?.(item)}
            onEdit={() => onEditCustomPlaylist?.(item)}
          />
        ) : null}
        {youtubeMedia ? (
          <YouTubePlaylistPlayer
            playlistId={youtubeMedia.playlistId}
            videoId={youtubeMedia.videoId}
            sourceUrl={youtubeMedia.playableUrl}
            playlistTitle={item.youtubeAlbum?.title}
            thumbnailUrl={item.youtubeAlbum?.thumbnailUri}
            lyricsUrl={item.youtubeAlbum?.lyricsUri}
            userName={item.username || "anonymous"}
            dateLabel={formatTime(timestamp, language)}
            canDelete={item.canDelete === true}
            deleting={deleting}
            onDelete={() => onDelete?.(item)}
            deleteLabel={
              language === "en" ? "Delete post" : "Borrar publicación"
            }
            canEditAlbum={
              isYouTubePlaylist && item.canEditYouTubeAlbum === true
            }
            onEditAlbum={() => onEditAlbum?.(item, youtubeMedia)}
            editAlbumLabel={
              isYouTubeAlbum
                ? language === "en"
                  ? "Edit album"
                  : "Editar álbum"
                : language === "en"
                  ? "Edit playlist"
                  : "Editar playlist"
            }
          />
        ) : null}
        {youtubeLinks.length ? (
          <View style={styles.youtubeLinkActions}>
            {youtubeLinks.map(({ playableUrl, playlistId }, index) => {
              const label = language === "en"
                ? playlistId ? "Open playlist on YouTube" : "Open video on YouTube"
                : playlistId ? "Abrir playlist en YouTube" : "Abrir vídeo en YouTube";
              return (
                <Pressable
                  key={playableUrl}
                  accessibilityRole="link"
                  style={({ pressed }) => [styles.youtubeLinkAction, pressed && styles.sharedPlaylistPressed]}
                  onPress={() => Linking.openURL(playableUrl).catch(() =>
                    safeAlert("YouTube", language === "en"
                      ? "Could not open the YouTube link."
                      : "No se pudo abrir el enlace de YouTube."),
                  )}
                >
                  <Ionicons name="open-outline" size={16} color="#1d4ed8" />
                  <Text style={styles.youtubeMessageLink}>
                    {label}{youtubeLinks.length > 1 ? ` (${index + 1})` : ""}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>
    </View>
  );
}

function ComputerLinkLibrary({ clientId, language }) {
  const [search, setSearch] = useState("");
  const [folderFilter, setFolderFilter] = useState("all");
  const [movingLink, setMovingLink] = useState(null);
  const [folders, setFolders] = useState([]);
  const [libraryResult, setLibraryResult] = useState(undefined);
  const [localRevision, setLocalRevision] = useState(0);
  const folderId =
    folderFilter !== "all" &&
    folderFilter !== "favorites" &&
    folderFilter !== "unclassified"
      ? folderFilter
      : undefined;
  useEffect(
    () =>
      libraryJsonApi.subscribe(() => setLocalRevision((value) => value + 1)),
    [],
  );
  useEffect(() => {
    libraryJsonApi.listFolders().then(setFolders).catch(console.warn);
  }, [localRevision]);
  useEffect(() => {
    let cancelled = false;
    libraryJsonApi
      .list({
        search: search.trim() || undefined,
        folderId,
        onlyFavorites: folderFilter === "favorites" || undefined,
        onlyUnclassified: folderFilter === "unclassified" || undefined,
      })
      .then((result) => {
        if (!cancelled) setLibraryResult(result);
      })
      .catch(console.warn);
    return () => {
      cancelled = true;
    };
  }, [search, folderId, folderFilter, localRevision]);
  const links = libraryResult?.items;
  const toggleFavorite = useCallback(
    (args) => libraryJsonApi.toggleFavorite(args),
    [],
  );
  const moveToFolder = useCallback(
    (args) => libraryJsonApi.moveToFolder(args),
    [],
  );
  const removeLink = useCallback((args) => libraryJsonApi.remove(args), []);

  const folderById = useMemo(
    () => new Map(folders.map((folder) => [String(folder._id), folder])),
    [folders],
  );

  const handleMove = useCallback(
    async (folder) => {
      if (!movingLink?._id) return;
      try {
        await moveToFolder({
          linkId: movingLink._id,
          folderId: folder?._id,
        });
        setMovingLink(null);
      } catch (error) {
        safeAlert("Error", error?.message || "No se pudo mover el enlace.");
      }
    },
    [moveToFolder, movingLink],
  );

  return (
    <View style={styles.libraryRoot}>
      <View style={styles.librarySearchRow}>
        <Ionicons name="search-outline" size={19} color="#64748b" />
        <TextInput
          placeholderTextColor={COLORS.textSoft}
          value={search}
          onChangeText={setSearch}
          placeholder={language === "en" ? "Search links…" : "Buscar enlaces…"}
          style={styles.librarySearchInput}
          autoCorrect={false}
          autoCapitalize="none"
        />
        {search ? (
          <Pressable onPress={() => setSearch("")} style={styles.searchClear}>
            <Ionicons name="close-circle" size={19} color="#94a3b8" />
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.libraryFolders}
      >
        {[
          { _id: "all", name: "Todos", icon: "apps-outline" },
          { _id: "favorites", name: "Favoritos", icon: "star-outline" },
          {
            _id: "unclassified",
            name: "Sin clasificar",
            icon: "file-tray-outline",
          },
          ...folders,
        ].map((folder) => {
          const id = String(folder._id);
          const active = folderFilter === id;
          return (
            <Pressable
              key={id}
              onPress={() => setFolderFilter(id)}
              style={[
                styles.libraryFolderChip,
                active && styles.libraryFolderChipActive,
              ]}
            >
              <Ionicons
                name={folder.icon || "folder-outline"}
                size={14}
                color={active ? "#fff" : folder.color || "#475569"}
              />
              <Text
                style={[
                  styles.libraryFolderText,
                  active && styles.libraryFolderTextActive,
                ]}
              >
                {folder.name}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <FlatList
        data={links || []}
        keyExtractor={(item) => String(item._id)}
        style={styles.libraryList}
        contentContainerStyle={[
          styles.libraryListContent,
          links?.length === 0 && styles.libraryListEmpty,
        ]}
        renderItem={({ item }) => {
          const folder = item.folderId
            ? folderById.get(String(item.folderId))
            : null;
          return (
            <View style={styles.libraryLinkCard}>
              <WebPreviewCard url={item.normalizedUrl} compact />
              <View style={styles.libraryLinkMeta}>
                <View style={styles.libraryLinkFolderLabel}>
                  <Ionicons
                    name={folder?.icon || "file-tray-outline"}
                    size={13}
                    color={folder?.color || "#64748b"}
                  />
                  <Text style={styles.libraryLinkFolderText} numberOfLines={1}>
                    {folder?.name || "Sin clasificar"}
                  </Text>
                </View>
                <Text style={styles.libraryLinkAuthor} numberOfLines={1}>
                  {item.username}
                </Text>
                <Pressable
                  onPress={() => toggleFavorite({ linkId: item._id })}
                  style={styles.libraryActionButton}
                  accessibilityLabel="Favorito"
                >
                  <Ionicons
                    name={item.favorite ? "star" : "star-outline"}
                    size={18}
                    color={item.favorite ? "#eab308" : "#64748b"}
                  />
                </Pressable>
                <Pressable
                  onPress={() => setMovingLink(item)}
                  style={styles.libraryActionButton}
                  accessibilityLabel="Mover a carpeta"
                >
                  <Ionicons
                    name="folder-open-outline"
                    size={18}
                    color="#2563eb"
                  />
                </Pressable>
                <Pressable
                  onPress={() => removeLink({ linkId: item._id })}
                  style={styles.libraryActionButton}
                  accessibilityLabel="Quitar de la biblioteca"
                >
                  <Ionicons name="trash-outline" size={18} color="#dc2626" />
                </Pressable>
              </View>
            </View>
          );
        }}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="folder-open-outline" size={38} color="#94a3b8" />
            <Text style={styles.emptyTitle}>
              {links === undefined
                ? "Cargando biblioteca…"
                : "No hay enlaces en esta selección"}
            </Text>
            <Text style={styles.emptyText}>
              Publica una URL en el chat de Informática para guardarla
              automáticamente.
            </Text>
          </View>
        }
      />

      <Modal
        visible={Boolean(movingLink)}
        transparent
        animationType="fade"
        onRequestClose={() => setMovingLink(null)}
      >
        <Pressable
          style={styles.folderModalBackdrop}
          onPress={() => setMovingLink(null)}
        >
          <Pressable style={styles.folderModalCard} onPress={() => {}}>
            <Text style={styles.folderModalTitle}>Mover a carpeta</Text>
            <ScrollView style={styles.folderModalList}>
              <Pressable
                onPress={() => handleMove(null)}
                style={styles.folderModalItem}
              >
                <Ionicons name="file-tray-outline" size={20} color="#64748b" />
                <Text style={styles.folderModalItemText}>Sin clasificar</Text>
              </Pressable>
              {folders.map((folder) => (
                <Pressable
                  key={String(folder._id)}
                  onPress={() => handleMove(folder)}
                  style={styles.folderModalItem}
                >
                  <Ionicons
                    name={folder.icon || "folder-outline"}
                    size={20}
                    color={folder.color || "#475569"}
                  />
                  <Text style={styles.folderModalItemText}>{folder.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

export default function ChatScreen({ onBack, initialAlias, playlistOwnerId, unreadRooms } = {}) {
  const listRef = useRef(null);
  const refreshedNewsDatesRef = useRef(false);
  const scrollPosition = useRef({ room: null, nearEnd: true });
  const { language } = useI18n();
  const { shareLocalPlaylist, getSharedPlaylist, syncChatQueue,
    createRoom, deleteRoomMutation, createCustomYouTubePlaylist,
    updateCustomYouTubePlaylist, refreshNewsYouTubePublishedDates,
  } = useChatExtendedActions();
  const { sendMessage, deleteMessage } = useChatBasicActions();
  const { updateYouTubeAlbum, generateImageUploadUrl } = useChatMediaActions();
  const [sharePickerOpen, setSharePickerOpen] = useState(false);
  const [localShareChoices, setLocalShareChoices] = useState([]);
  const [shareBusy, setShareBusy] = useState(false);
  const [alias, setAlias] = useState(() => createDefaultAlias(initialAlias));
  const historyError = useChatReadError();
  const retryHistory = useChatRetry();
  const nodeMode = Boolean(createRoom);
  const canShareLocalPlaylist = useCallback((playlist) => playlist.shareable === true &&
    (!nodeMode || (Boolean(playlistOwnerId) && playlist.localOwnerId === playlistOwnerId)), [nodeMode, playlistOwnerId]);
  const openSharePicker = useCallback(async () => {
    try {
      const [music, classical] = await Promise.all([
        playlistRepo.list("playlist"),
        playlistRepo.list("classical"),
      ]);
      setLocalShareChoices([...music, ...classical].filter(canShareLocalPlaylist));
      setSharePickerOpen(true);
    } catch (e) {
      safeAlert("No se pudieron leer las playlists", e.message);
    }
  }, [canShareLocalPlaylist]);
  const [jobs, setJobs] = useState([]);
  useEffect(() => {
    if (!nodeMode || !playlistOwnerId) return;
    let active = true;
    const update = () => outbox.pending(playlistOwnerId).then(rows => {
      if (active) setJobs(rows);
    }).catch(() => { if (active) setJobs([]); });
    const stop = outbox.watchQueue(update);
    update();
    const timer = setInterval(update, 30000);
    return () => { active = false; stop(); clearInterval(timer); };
  }, [nodeMode, playlistOwnerId]);

  const publishPlaylist = useCallback(
    async (playlist) => {
      const shareTrackLimit = sharedPlaylistTrackLimit(nodeMode, playlist.collectionType);
      if (shareBusy || !canShareLocalPlaylist(playlist) ||
          !playlist.tracks?.length || playlist.tracks.length > shareTrackLimit) return;
      setShareBusy(true);
      try {
        const backup = await makePlaylistBackupV2(
          [playlist],
          playlist.collectionType === "classical"
            ? "shopp-youtube-classical-playlists"
            : "shopp-youtube-playlists",
        );
        if (nodeMode) {
          for (const track of backup.playlists[0].tracks) {
            if (track.kind !== "album" && track.videoId) {
              track.url = `https://www.youtube.com/watch?v=${track.videoId}`;
            }
          }
        }
        const clean = validatePlaylistBackupV2(backup, backup.type, {
          maximumTracks: shareTrackLimit,
          preserveArtwork: nodeMode,
        })[0];
        // Los datos se validan de nuevo en el servidor; aquí conservamos el respaldo portable con LRC.
        const publication = {
          title: clean.title,
          collectionType: clean.collectionType,
          username: alias,
          payload: JSON.stringify(nodeMode ? clean : backup.playlists[0]),
        };
        if (nodeMode) {
          const id = await outbox.enqueue(playlistOwnerId, 'share', publication, playlist);
          setSharePickerOpen(false);
          await syncChatQueue();
          const job = (await outbox.pending(playlistOwnerId)).find(item => item.id === id);
          if (job) {
            safeAlert(job.error ? "Envío detenido" : "Pendiente de sincronización",
              job.error || "Se enviará desde esta cuenta al recuperar la conexión con Shopp abierta. Puedes cancelar el envío pendiente en Música.");
            return;
          }
        } else await shareLocalPlaylist(publication);
        setSharePickerOpen(false);
        safeAlert(
          "Compartida",
          "Playlist publicada en #musica durante 24 horas.",
        );
      } catch (e) {
        safeAlert("No se pudo compartir", e.message);
      } finally {
        setShareBusy(false);
      }
    },
    [alias, canShareLocalPlaylist, nodeMode, shareBusy, shareLocalPlaylist, playlistOwnerId, syncChatQueue],
  );
  const [savedShares, setSavedShares] = useState(() => new Set());
  const importSharedPlaylist = useCallback(
    (message) => {
      if (message.sharedPlaylist?.byMe || savedShares.has(shareKey(message))) return;
      safeAlert(
        "Importar playlist",
        `¿Importar «${message.sharedPlaylist?.title}» en este dispositivo?`,
        [
          { text: "Cancelar", style: "cancel" },
          {
            text: "Importar",
            onPress: async () => {
              try {
                const shared = await getSharedPlaylist(message._id);
                const playlist = JSON.parse(shared.payload);
                const type =
                  shared.collectionType === "classical"
                    ? "shopp-youtube-classical-playlists"
                    : "shopp-youtube-playlists";
                const validated = validatePlaylistBackupV2(
                  {
                    app: "Shopp",
                    version: 2,
                    type,
                    backupStatus: "complete",
                    playlists: [playlist],
                    lyricsEntries: playlist.tracks.filter((t) => t.lyricsBackup)
                      .length,
                  },
                  type,
                  { maximumTracks: sharedPlaylistTrackLimit(nodeMode, shared.collectionType), preserveArtwork: nodeMode },
                );
                const result = await importPlaylistsLocally({
                  playlists: validated,
                  collection: shared.collectionType,
                  ownerId: nodeMode ? playlistOwnerId : undefined,
                  chatSource: nodeMode ? shareKey(message) : undefined,
                });
                if (nodeMode && (result.added || result.skipped)) {
                  setSavedShares(previous => new Set(previous).add(shareKey(message)));
                  if (result.added) {
                    try {
                      await outbox.enqueue(playlistOwnerId, 'download', {
                        messageId: message._id, deviceId: await downloadDeviceId(playlistOwnerId),
                      });
                      await syncChatQueue();
                    } catch {
                      safeAlert("Playlist guardada", "La copia local está disponible, pero no se pudo confirmar la descarga al servidor.");
                      return;
                    }
                  }
                }
                safeAlert(
                  "Importación finalizada",
                  `${result.added || 0} añadida(s), ${result.skipped || 0} duplicada(s).`,
                );
              } catch (e) {
                safeAlert("No se pudo importar", e.message);
              }
            },
          },
        ],
      );
    },
    [getSharedPlaylist, nodeMode, playlistOwnerId, savedShares, syncChatQueue],
  );
  const [room, setRoom] = useState("compras");
  const [customRooms, setCustomRooms] = useState([]);
  const allRooms = useMemo(() => {
    const rooms = [...ROOMS, ...customRooms];
    if (room && !rooms.some((item) => item.id === room)) {
      rooms.push({
        id: room,
        label: room.replace(/^custom-/, "").replace(/-/g, " "),
        icon: "chatbubble-ellipses-outline",
      });
    }
    return rooms;
  }, [customRooms, room]);
  const [roomsPickerVisible, setRoomsPickerVisible] = useState(false);
  const [roomListPage, setRoomListPage] = useState(0);
  const [deletingRoomId, setDeletingRoomId] = useState(null);
  const [profileEditorVisible, setProfileEditorVisible] = useState(false);
  const [profileField, setProfileField] = useState(null);
  const [profileDraft, setProfileDraft] = useState("");
  useEffect(() => {
    if (nodeMode) return;
    let mounted = true;
    AsyncStorage.getItem(CUSTOM_ROOMS_STORAGE_KEY)
      .then((raw) => {
        if (!mounted || !raw) return;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return;
        const seen = new Set(ROOMS.map((item) => item.id));
        const restored = parsed
          .filter((item) => item && typeof item.label === "string")
          .map((item) => ({
            id: String(item.id || ""),
            label: item.label.trim().slice(0, 32),
            icon: "chatbubble-ellipses-outline",
          }))
          .filter((item) => {
            if (
              !item.id.startsWith("custom-") ||
              !item.label ||
              seen.has(item.id)
            )
              return false;
            seen.add(item.id);
            return true;
          });
        setCustomRooms(restored);
      })
      .catch((error) =>
        console.warn("[Chat] No se pudieron cargar las salas:", error),
      );
    return () => {
      mounted = false;
    };
  }, [nodeMode]);
  const [normalizedRoomNames, setNormalizedRoomNames] = useState(null);
  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(NORMALIZED_ROOM_NAMES_KEY).then(
      (value) => { if (mounted) setNormalizedRoomNames(value === "1"); },
      () => { if (mounted) setNormalizedRoomNames(false); },
    );
    return () => { mounted = false; };
  }, []);

  const toggleNormalizedRoomNames = async () => {
    const next = !normalizedRoomNames;
    try {
      await AsyncStorage.setItem(NORMALIZED_ROOM_NAMES_KEY, next ? "1" : "0");
      setNormalizedRoomNames(next);
    } catch (error) {
      safeAlert("Salas de chat", error?.message || "No se pudo guardar la preferencia.");
    }
  };

  const displayRoomLabel = (label) =>
    normalizedRoomNames ? normalizeRoomName(label) || label : label;
  const selectedRoomLabel = displayRoomLabel(
    allRooms.find((item) => item.id === room)?.label || room,
  );
  const customRoomsForList = useMemo(
    () =>
      allRooms.filter(
        (item) => !ROOMS.some((builtin) => builtin.id === item.id),
      ),
    [allRooms],
  );
  const roomsOnPage = useMemo(
    () =>
      customRoomsForList.slice(
        roomListPage * ROOM_SUMMARY_PAGE_SIZE,
        (roomListPage + 1) * ROOM_SUMMARY_PAGE_SIZE,
      ),
    [customRoomsForList, roomListPage],
  );
  const totalRoomPages = Math.max(
    1,
    Math.ceil(customRoomsForList.length / ROOM_SUMMARY_PAGE_SIZE),
  );
  const [chatClientId] = useState(getOrCreateChatClientId);
  const roomSummaryArgs = useMemo(
    () => ({
      rooms: [...ROOMS, ...roomsOnPage].map(({ id, label }) => ({ id, label })),
      clientId: chatClientId,
    }),
    [roomsOnPage, chatClientId],
  );
  const [input, setInput] = useState("");
  const [selectedImages, setSelectedImages] = useState([]);
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [sending, setSending] = useState(false);
  const [sendPipeline, setSendPipeline] = useState({ stage: "idle", completed: 0, total: 0 });
  const [deletingMessageId, setDeletingMessageId] = useState(null);
  const [expandedImageUri, setExpandedImageUri] = useState(null);
  const [editingAlbum, setEditingAlbum] = useState(null);
  const [albumTitle, setAlbumTitle] = useState("");
  const [albumCover, setAlbumCover] = useState(null);
  const [albumLyrics, setAlbumLyrics] = useState(null);
  const [savingAlbum, setSavingAlbum] = useState(false);
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);
  const [editingPlaylistMessageId, setEditingPlaylistMessageId] =
    useState(null);
  const [playlistTitle, setPlaylistTitle] = useState("");
  const [playlistTracks, setPlaylistTracks] = useState([
    { kind: "single", title: "I. Allegro", url: "" },
    { kind: "single", title: "II. Andante", url: "" },
  ]);
  const [savingPlaylist, setSavingPlaylist] = useState(false);
  const [computerMode, setComputerMode] = useState("chat");
  const editingIsYouTubeAlbum =
    editingAlbum?.youtubeMedia?.playlistId?.startsWith("OLAK5uy_") === true;

  // Al mostrar la Biblioteca integrada no necesitamos mantener también la
  // suscripción reactiva al chat de esa sala.
  const [awayFromEnd, setAwayFromEnd] = useState(null);
  useEffect(() => { setAwayFromEnd(null); }, [room]);
  const messages = useChatMessages(
    room === "informatica" && computerMode === "library"
      ? "skip"
      : {
          room,
          ...(nodeMode ? {atEnd: awayFromEnd !== room} : {}),
          clientId: chatClientId,
        },
  );
  useEffect(() => {
    if (!nodeMode || room !== "musica" || !playlistOwnerId) return;
    let active = true;
    const sync = async () => {
      try {
        const rows = await Promise.all(['playlist','classical'].map(type => playlistRepo.list(type)));
        if (active) setSavedShares(new Set(rows.flat().filter(p =>
          p.localOwnerId === playlistOwnerId && p.chatSource).map(p => p.chatSource)));
      } catch { /* The import transaction still checks for duplicates. */ }
    };
    sync();
    if (typeof window !== 'undefined') window.addEventListener?.('focus', sync);
    return () => {
      active = false;
      if (typeof window !== 'undefined') window.removeEventListener?.('focus', sync);
    };
  }, [nodeMode, room, playlistOwnerId]);
  const roomSummaries = useChatRoomSummaries(roomSummaryArgs);
  const roomSummaryById = useMemo(
    () => new Map((roomSummaries?.rooms || []).map((item) => [item.id, item])),
    [roomSummaries],
  );
  const selectableRooms = useMemo(
    () => [...ROOMS, ...roomsOnPage].filter((item) => !roomSummaryById.get(item.id)?.deleted),
    [roomsOnPage, roomSummaryById],
  );
  const isAdmin = roomSummaries?.isAdmin === true;

  useEffect(() => {
    if (!nodeMode || !roomSummaries) return;
    const items = roomSummaries.rooms;
    setCustomRooms(items.filter(item => !ROOMS.some(builtin => builtin.id === item.id)));
    setRoom(current => items.some(item => item.id === current) ? current : "compras");
  }, [nodeMode, roomSummaries]);

  useEffect(() => {
    if (nodeMode) return;
    const selectedSummary = roomSummaryById.get(room);
    if (selectedSummary?.deleted || selectedSummary?.deleting) {
      setRoom("compras");
    }
    const deletedIds = new Set(
      [...roomSummaryById.values()]
        .filter((item) => item.deleted)
        .map((item) => item.id),
    );
    if (!deletedIds.size) return;
    const next = customRooms.filter((item) => !deletedIds.has(item.id));
    if (next.length !== customRooms.length) {
      setCustomRooms(next);
      AsyncStorage.setItem(
        CUSTOM_ROOMS_STORAGE_KEY,
        JSON.stringify(next),
      ).catch((error) =>
        console.warn("[Chat] No se pudieron actualizar las salas:", error),
      );
    }
  }, [customRooms, nodeMode, room, roomSummaryById]);

  useEffect(() => {
    if (roomListPage >= totalRoomPages) {
      setRoomListPage(Math.max(0, totalRoomPages - 1));
    }
  }, [roomListPage, totalRoomPages]);

  useEffect(() => {
    if (
      room !== "noticias" ||
      messages === undefined ||
      refreshedNewsDatesRef.current
    ) {
      return;
    }

    refreshedNewsDatesRef.current = true;
    refreshNewsYouTubePublishedDates().catch((error) => {
      refreshedNewsDatesRef.current = false;
      console.warn(
        "[Chat] No se pudieron actualizar las fechas de YouTube:",
        error,
      );
    });
  }, [messages, refreshNewsYouTubePublishedDates, room]);

  const [expiryClock, setExpiryClock] = useState(Date.now);
  useEffect(() => {
    const now = Date.now();
    const next = (messages || []).reduce((delay, item) =>
      item.expiresAt > now ? Math.min(delay, item.expiresAt - now) : delay,
    60000);
    const timer = setTimeout(() => setExpiryClock(Date.now()), next);
    return () => clearTimeout(timer);
  }, [messages, expiryClock]);

  const visibleMessages = useMemo(() => {
    if (!Array.isArray(messages)) return [];
    return messages.filter((item) => !item.expiresAt || item.expiresAt > expiryClock).sort(
      (a, b) =>
        (a.createdAt || a._creationTime || 0) -
        (b.createdAt || b._creationTime || 0),
    );
  }, [messages, expiryClock]);

  const listItems = useMemo(() => {
    if (room !== "noticias") return visibleMessages;

    const newsMessages = [...visibleMessages].sort((a, b) => {
      const aPublishedAt = a.youtubePublishedAt;
      const bPublishedAt = b.youtubePublishedAt;
      if (aPublishedAt && bPublishedAt) return bPublishedAt - aPublishedAt;
      if (aPublishedAt) return -1;
      if (bPublishedAt) return 1;
      return (
        (b.createdAt || b._creationTime || 0) -
        (a.createdAt || a._creationTime || 0)
      );
    });
    const groupedItems = [];
    let previousDateKey = null;

    newsMessages.forEach((message) => {
      const timestamp =
        message.youtubePublishedAt ||
        message.createdAt ||
        message._creationTime;
      const dateKey = getDateKey(timestamp);

      if (dateKey !== previousDateKey) {
        groupedItems.push({
          _listType: "dateSeparator",
          _listKey: `date-${dateKey}`,
          timestamp,
          isYouTubePublishedDate: Boolean(message.youtubePublishedAt),
        });
        previousDateKey = dateKey;
      }

      groupedItems.push(message);
    });

    return groupedItems;
  }, [room, visibleMessages]);

  const cleanAlias = alias.trim() || "anonymous";
  const cleanInput = input.trim();
  const messageLengthLimit =
    room === "youtube" ? MAX_YOUTUBE_MESSAGE_LENGTH : MAX_MESSAGE_LENGTH;
  const canSend =
    Boolean(cleanInput || selectedImages.length || selectedFiles.length) &&
    cleanInput.length <= messageLengthLimit &&
    !sending;
  const playlistCanSave =
    Boolean(playlistTitle.trim()) &&
    playlistTracks.length >= 2 &&
    playlistTracks.every((track) => {
      const parsed = parseYouTubeUrl(track.url.trim());
      return (
        parsed.isValid &&
        (track.kind === "album"
          ? Boolean(parsed.playlistId)
          : Boolean(parsed.videoId))
      );
    }) &&
    !savingPlaylist;

  const handleAliasChange = useCallback((value) => {
    const next = value.slice(0, 40);
    setAlias(next);
    saveAlias(next);
  }, []);

  const openProfileEditor = useCallback(
    (field) => {
      setProfileField(field);
      setProfileDraft(field === "alias" ? alias : selectedRoomLabel);
      setProfileEditorVisible(true);
    },
    [alias, selectedRoomLabel],
  );

  const [savingRoom, setSavingRoom] = useState(false);
  const handleSaveProfileField = useCallback(async () => {
    if (savingRoom) return;
    const isAlias = profileField === "alias";
    const label = profileDraft
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, isAlias ? 40 : 32);
    if (!label) {
      safeAlert(
        isAlias ? "Alias" : "Nombre de sala",
        "Escribe un valor antes de guardar.",
      );
      return;
    }

    if (isAlias) {
      handleAliasChange(label);
    } else {
      const slug = normalizeRoomName(profileDraft).slice(0, 32);
      const roomLabel = slug;
      const findCustomRoom = () => customRooms.find((item) =>
        item.id === slug || item.id === `custom-${slug}` ||
        normalizeRoomName(item.label) === slug ||
        normalizeRoomName(item.id.replace(/^custom-/, "")) === slug,
      );
      if (!slug) {
        safeAlert("Nombre de sala", "Escribe un nombre válido, por ejemplo #noticias.");
        return;
      }
      const builtin = ROOMS.find(
        (item) => item.id === slug || normalizeRoomName(item.label) === slug,
      );
      if (createRoom) {
        const known = builtin || findCustomRoom();
        if (known) {
          setRoom(known.id);
        } else {
          setSavingRoom(true);
          try {
            const { room: created } = await createRoom(roomLabel);
            setCustomRooms(items => items.some(item => item.id === created.id) ? items : [...items, created]);
            setRoom(created.id);
          } catch (error) {
            safeAlert("Chat", error?.message || "No se pudo abrir la sala.");
            return;
          } finally {
            setSavingRoom(false);
          }
        }
        setRoomsPickerVisible(false);
      } else if (profileField === "newRoom") {
        if (builtin) {
          setRoom(builtin.id);
        } else {
          const id = `custom-${slug}`;
          const existing = findCustomRoom();
          if (existing) {
            setRoom(existing.id);
          } else {
            const next = [...customRooms, { id, label: roomLabel, icon: "chatbubble-ellipses-outline" }];
            setCustomRooms(next);
            setRoom(id);
            AsyncStorage.setItem(CUSTOM_ROOMS_STORAGE_KEY, JSON.stringify(next)).catch((error) =>
              console.warn("[Chat] No se pudieron guardar las salas:", error),
            );
          }
        }
        setRoomsPickerVisible(false);
      } else if (builtin || slug === "noticias") {
        setRoom(builtin?.id || slug);
      } else if (slug) {
        const id = `custom-${slug}`;
        const existing = findCustomRoom();
        const next = existing
          ? customRooms.map((item) =>
              item.id === existing.id ? { ...item, label: roomLabel } : item,
            )
          : [
              ...customRooms,
              { id, label: roomLabel, icon: "chatbubble-ellipses-outline" },
            ];
        setCustomRooms(next);
        setRoom(existing?.id || id);
        AsyncStorage.setItem(CUSTOM_ROOMS_STORAGE_KEY, JSON.stringify(next)).catch((error) =>
          console.warn("[Chat] No se pudieron guardar las salas:", error),
        );
      }
    }
    setProfileEditorVisible(false);
    setProfileField(null);
  }, [createRoom, customRooms, handleAliasChange, profileDraft, profileField, savingRoom]);

  const handlePickImages = useCallback(async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: false,
        allowsMultipleSelection: true,
        selectionLimit: MAX_IMAGES,
        quality: 1,
      });
      if (result.canceled || !result.assets?.length) return;

      // Las miniaturas se muestran por CSS; el fichero enviado mantiene hasta
      // 2560 px en su lado mayor. Reconversión JPEG elimina EXIF (incluido GPS).
      const preparedImages = await Promise.all(
        result.assets.slice(0, MAX_IMAGES).map(async (asset) => {
          if (!asset.uri) return null;
          const longest = Math.max(asset.width || 0, asset.height || 0);
          const actions =
            longest > CHAT_IMAGE_MAX_DIMENSION
              ? [
                  {
                    resize:
                      asset.width >= asset.height
                        ? { width: CHAT_IMAGE_MAX_DIMENSION }
                        : { height: CHAT_IMAGE_MAX_DIMENSION },
                  },
                ]
              : [];
          const prepared = await ImageManipulator.manipulateAsync(
            asset.uri,
            actions,
            { compress: 0.9, format: ImageManipulator.SaveFormat.JPEG },
          );
          if (!prepared.uri) return null;
          const blob = await (await fetch(prepared.uri)).blob();
          if (blob.size > CHAT_IMAGE_MAX_BYTES) {
            throw new Error(
              `Una imagen supera el límite de 10 MB (${Math.ceil(blob.size / 1048576)} MB).`,
            );
          }
          return {
            uri: prepared.uri,
            width: prepared.width || asset.width || 1,
            height: prepared.height || asset.height || 1,
            mimeType: "image/jpeg",
            size: blob.size,
          };
        }),
      );

      setSelectedImages((current) =>
        [...current, ...preparedImages.filter(Boolean)].slice(0, MAX_IMAGES),
      );
    } catch (error) {
      console.error("[Chat] No se pudieron seleccionar las imágenes:", error);
      safeAlert(
        "Imágenes",
        error?.message || "No se pudieron preparar las imágenes.",
      );
    }
  }, []);

  const handlePickFiles = useCallback(async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          "application/zip",
          "application/x-zip-compressed",
          "application/json",
          "text/json",
          "application/octet-stream",
          "*/*",
        ],
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.length) return;
      const prepared = [];
      for (const asset of result.assets) {
        const name = String(asset.name || "")
          .split(/[\\/]/)
          .pop();
        const ext = name?.split(".").pop()?.toLowerCase();
        if (!FILE_TYPES[ext])
          throw new Error("Solo se permiten archivos ZIP y JSON.");
        if (!asset.uri)
          throw new Error("No se pudo leer el archivo seleccionado.");
        const size = asset.size ?? (await (await fetch(asset.uri)).blob()).size;
        if (!size || size > MAX_FILE_BYTES)
          throw new Error(
            `El archivo ${name} supera el límite de 10 MB o está vacío.`,
          );
        prepared.push({
          uri: asset.uri,
          name: name.slice(0, 160),
          mimeType: FILE_TYPES[ext],
          size,
        });
      }
      if (selectedFiles.length + prepared.length > MAX_FILES)
        throw new Error("Máximo 4 archivos por mensaje.");
      setSelectedFiles((current) =>
        [...current, ...prepared].slice(0, MAX_FILES),
      );
    } catch (error) {
      safeAlert(
        "Adjuntos",
        error?.message || "No se pudo seleccionar el archivo.",
      );
    }
  }, [selectedFiles.length]);

  const handleRemoveImage = useCallback((indexToRemove) => {
    setSelectedImages((current) =>
      current.filter((_, index) => index !== indexToRemove),
    );
  }, []);

  const updatePlaylistTrack = useCallback((index, field, value) => {
    setPlaylistTracks((current) =>
      current.map((track, trackIndex) =>
        trackIndex === index ? { ...track, [field]: value } : track,
      ),
    );
  }, []);

  const handlePickPlaylistLyrics = useCallback(
    async (index) => {
      try {
        const result = await DocumentPicker.getDocumentAsync({
          type: ["text/plain", "application/octet-stream"],
          copyToCacheDirectory: true,
          multiple: false,
        });
        const asset = result.assets?.[0];
        if (result.canceled || !asset?.uri) return;
        const fileName = asset.name || "lyrics.lrc";
        if (!fileName.toLowerCase().endsWith(".lrc")) {
          safeAlert(
            "Formato no válido",
            "Selecciona un fichero con extensión .lrc.",
          );
          return;
        }
        if ((asset.size || 0) > 512 * 1024) {
          safeAlert(
            "Fichero demasiado grande",
            "El fichero LRC no puede superar 512 KB.",
          );
          return;
        }
        updatePlaylistTrack(index, "lyrics", {
          uri: asset.uri,
          fileName,
          mimeType: "text/plain",
          size: asset.size || 0,
        });
      } catch (error) {
        console.error("[Chat] No se pudieron seleccionar las letras:", error);
      }
    },
    [updatePlaylistTrack],
  );

  const handleImportPlaylistJson = useCallback(async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "text/json", "text/plain"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      const asset = result.assets?.[0];
      if (result.canceled || !asset?.uri) return;
      const imported = parsePlaylistJsonForEditor(await readPlaylistImportAsset(asset));
      setEditingPlaylistMessageId(null);
      setPlaylistTitle(imported.title);
      setPlaylistTracks(imported.tracks);
    } catch (error) {
      safeAlert(
        "No se pudo importar",
        error instanceof SyntaxError
          ? "El fichero no contiene un JSON válido."
          : error?.message || "Revisa el fichero seleccionado.",
      );
    }
  }, []);

  const handleExportPlaylistJson = useCallback(async () => {
    if (!playlistCanSave) return;
    try {
      await exportPlaylistJsonFile(playlistTitle, playlistTracks);
    } catch (error) {
      safeAlert("No se pudo exportar", error?.message || "Inténtalo de nuevo.");
    }
  }, [playlistCanSave, playlistTitle, playlistTracks]);

  const addPlaylistTrack = useCallback(() => {
    setPlaylistTracks((current) =>
      current.length >= 20
        ? current
        : [
            ...current,
            {
              kind: "single",
              title: `Single ${current.length + 1}`,
              url: "",
            },
          ],
    );
  }, []);

  const removePlaylistTrack = useCallback((index) => {
    setPlaylistTracks((current) =>
      current.length <= 2
        ? current
        : current.filter((_, trackIndex) => trackIndex !== index),
    );
  }, []);

  const closePlaylistCreator = useCallback(() => {
    if (savingPlaylist) return;
    setCreatingPlaylist(false);
    setEditingPlaylistMessageId(null);
  }, [savingPlaylist]);

  const openCustomPlaylistEditor = useCallback((item) => {
    const playlist = item?.customYouTubePlaylist;
    if (!playlist) return;
    setEditingPlaylistMessageId(item._id);
    setPlaylistTitle(playlist.title || "");
    setPlaylistTracks(
      playlist.tracks.map((track, index) => ({
        kind: track.kind === "album" ? "album" : "single",
        title: track.title || `Elemento ${index + 1}`,
        url:
          track.url ||
          (track.playlistId
            ? `https://www.youtube.com/playlist?list=${track.playlistId}`
            : `https://www.youtube.com/watch?v=${track.videoId || ""}`),
        lyrics: track.lyricsStorageId
          ? {
              existing: true,
              storageId: track.lyricsStorageId,
              fileName: track.lyricsFileName || "lyrics.lrc",
              mimeType: track.lyricsMimeType || "text/plain",
              size: track.lyricsSize || 0,
            }
          : null,
      })),
    );
    setCreatingPlaylist(true);
  }, []);

  const handleCreatePlaylist = useCallback(async () => {
    const title = playlistTitle.trim();
    if (!title || savingPlaylist) return;
    setSavingPlaylist(true);
    try {
      const tracks = [];
      for (let index = 0; index < playlistTracks.length; index += 1) {
        const track = playlistTracks[index];
        const parsed = parseYouTubeUrl(track.url.trim());
        const isAlbum = track.kind === "album";
        if (
          !parsed.isValid ||
          (isAlbum ? !parsed.playlistId : !parsed.videoId)
        ) {
          throw new Error(
            `Revisa el enlace del ${isAlbum ? "álbum" : "single"} ${index + 1}.`,
          );
        }
        let lyrics;
        if (track.lyrics?.existing) {
          lyrics = {
            storageId: track.lyrics.storageId,
            fileName: track.lyrics.fileName,
            mimeType: track.lyrics.mimeType || "text/plain",
            size: track.lyrics.size || 0,
          };
        } else if (track.lyrics) {
          const uploadUrl = await generateImageUploadUrl();
          const lyricsResponse = await fetch(track.lyrics.uri);
          const blob = await lyricsResponse.blob();
          const uploadResponse = await fetch(uploadUrl, {
            method: "POST",
            headers: { "Content-Type": track.lyrics.mimeType || "text/plain" },
            body: blob,
          });
          if (!uploadResponse.ok) {
            throw new Error(
              `No se pudieron subir las letras del elemento ${index + 1}.`,
            );
          }
          const { storageId } = await uploadResponse.json();
          lyrics = {
            storageId,
            fileName: track.lyrics.fileName,
            mimeType: track.lyrics.mimeType || "text/plain",
            size: blob.size,
          };
        }
        tracks.push({
          kind: isAlbum ? "album" : "single",
          videoId: parsed.videoId || undefined,
          playlistId: parsed.playlistId || undefined,
          url: track.url.trim(),
          title:
            track.title.trim() ||
            `${isAlbum ? "Álbum" : "Single"} ${index + 1}`,
          lyrics,
        });
      }
      if (editingPlaylistMessageId) {
        await updateCustomYouTubePlaylist({
          messageId: editingPlaylistMessageId,
          clientId: chatClientId,
          title,
          tracks: tracks.map(({ lyrics, ...track }) => ({
            ...track,
            lyricsStorageId: lyrics?.storageId,
            lyricsFileName: lyrics?.fileName,
            lyricsMimeType: lyrics?.mimeType,
            lyricsSize: lyrics?.size,
          })),
        });
      } else {
        await createCustomYouTubePlaylist({
          username: cleanAlias,
          clientId: chatClientId,
          title,
          tracks,
        });
      }
      setCreatingPlaylist(false);
      setEditingPlaylistMessageId(null);
      setPlaylistTitle("");
      setPlaylistTracks([
        { kind: "single", title: "I. Allegro", url: "" },
        { kind: "single", title: "II. Andante", url: "" },
      ]);
    } catch (error) {
      safeAlert(
        editingPlaylistMessageId
          ? "No se pudo guardar la playlist"
          : "No se pudo crear la playlist",
        error?.message || "Revisa los enlaces de YouTube.",
      );
    } finally {
      setSavingPlaylist(false);
    }
  }, [
    chatClientId,
    cleanAlias,
    createCustomYouTubePlaylist,
    editingPlaylistMessageId,
    generateImageUploadUrl,
    playlistTitle,
    playlistTracks,
    savingPlaylist,
    updateCustomYouTubePlaylist,
  ]);

  const handleSend = useCallback(async () => {
    if (!canSend) return;

    setSending(true);
    const attachmentCount = selectedImages.length + selectedFiles.length;
    let completedAttachments = 0;
    setSendPipeline({
      stage: attachmentCount ? "uploading" : "publishing",
      completed: 0,
      total: attachmentCount,
    });

    try {
      const uploadedImages = [];

      for (const image of selectedImages) {
        const uploadUrl = await generateImageUploadUrl();

        const imageResponse = await fetch(image.uri);
        const blob = await imageResponse.blob();

        if (blob.size > CHAT_IMAGE_MAX_BYTES) {
          throw new Error("La imagen supera los 10 MB permitidos.");
        }

        const uploadResponse = await fetch(uploadUrl, {
          method: "POST",
          headers: {
            "Content-Type": image.mimeType || "image/jpeg",
          },
          body: blob,
        });

        if (!uploadResponse.ok) {
          throw new Error(
            `No se pudo subir una imagen (${uploadResponse.status}).`,
          );
        }

        const { storageId } = await uploadResponse.json();

        uploadedImages.push({
          storageId,
          mimeType: image.mimeType || "image/jpeg",
          width: image.width || 256,
          height: image.height || 256,
          size: blob.size,
        });
        completedAttachments += 1;
        setSendPipeline({ stage: "uploading", completed: completedAttachments, total: attachmentCount });
      }

      const uploadedFiles = [];
      for (const file of selectedFiles) {
        const blob = await (await fetch(file.uri)).blob();
        if (!blob.size || blob.size > MAX_FILE_BYTES)
          throw new Error(`Archivo no válido: ${file.name}`);
        const uploadUrl = await generateImageUploadUrl();
        const response = await fetch(uploadUrl, {
          method: "POST",
          headers: { "Content-Type": file.mimeType },
          body: blob,
        });
        if (!response.ok)
          throw new Error(`Error subiendo ${file.name} (${response.status}).`);
        const { storageId } = await response.json();
        uploadedFiles.push({
          storageId,
          name: file.name,
          mimeType: file.mimeType,
          size: blob.size,
        });
        completedAttachments += 1;
        setSendPipeline({ stage: "uploading", completed: completedAttachments, total: attachmentCount });
      }

      setSendPipeline({ stage: "publishing", completed: attachmentCount, total: attachmentCount });
      await sendMessage({
        room,
        username: cleanAlias,
        text: cleanInput,
        clientId: chatClientId,
        images: uploadedImages.length ? uploadedImages : undefined,
        files: uploadedFiles.length ? uploadedFiles : undefined,
      });

      setInput("");
      setSelectedImages([]);
      setSelectedFiles([]);
      setSendPipeline({ stage: "idle", completed: 0, total: 0 });

      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() =>
          listRef.current?.scrollToEnd?.({ animated: true }),
        );
      }
    } catch (error) {
      console.error("[Chat] No se pudo enviar el mensaje:", error);
      setSendPipeline({ stage: "error", completed: completedAttachments, total: attachmentCount });
      safeAlert("Chat", error?.message || "No se pudo enviar el mensaje.");
    } finally {
      setSending(false);
    }
  }, [
    canSend,
    cleanAlias,
    cleanInput,
    room,
    chatClientId,
    selectedImages,
    selectedFiles,
    sendMessage,
    generateImageUploadUrl,
  ]);

  const deletePost = useCallback(
    async (item) => {
      const messageId = item?._id;
      if (!messageId || deletingMessageId) return;

      setDeletingMessageId(messageId);

      try {
        await deleteMessage({ messageId, clientId: chatClientId });
      } catch (error) {
        console.error("[Chat] No se pudo borrar el post:", error);

        const message =
          error?.message ||
          (language === "en"
            ? "The post could not be deleted."
            : "No se pudo borrar la publicación.");

        safeAlert(language === "en" ? "Error" : "Error", message);
      } finally {
        setDeletingMessageId(null);
      }
    },
    [deleteMessage, deletingMessageId, language, chatClientId],
  );

  const handleDeletePost = useCallback(
    (item) => {
      if (!item?._id || deletingMessageId) return;

      const title = language === "en" ? "Delete post" : "Borrar publicación";
      const message = item.isDeletedByUser
        ? language === "en"
          ? "Permanently delete this post and its images? This action cannot be undone."
          : "¿Quieres eliminar definitivamente esta publicación y sus imágenes? Esta acción no se puede deshacer."
        : language === "en"
          ? "Delete this post? Authors hide their own posts; administrators delete them permanently."
          : "¿Quieres borrar esta publicación? Los autores ocultan sus propios posts; los administradores los eliminan definitivamente.";

      safeAlert(title, message, [
        {
          key: "cancel",
          text: language === "en" ? "Cancel" : "Cancelar",
          style: "cancel",
        },
        {
          key: "delete",
          text: language === "en" ? "Delete" : "Borrar",
          style: "destructive",
          onPress: () => void deletePost(item),
        },
      ]);
    },
    [deletePost, deletingMessageId, language],
  );

  const deleteRoomAndMessages = useCallback(
    async (item) => {
      if (!isAdmin || !item?.id || deletingRoomId) return;
      const removeRoom = !item.builtin && !ROOMS.some((builtin) => builtin.id === item.id);
      setDeletingRoomId(item.id);
      try {
        await deleteRoomMutation({
          room: item.id,
          removeRoom,
          clientId: chatClientId,
        });
        if (removeRoom && nodeMode) {
          setCustomRooms(items => items.filter(roomItem => roomItem.id !== item.id));
          if (room === item.id) setRoom("compras");
        } else if (removeRoom) {
          const next = customRooms.filter((roomItem) => roomItem.id !== item.id);
          setCustomRooms(next);
          AsyncStorage.setItem(
            CUSTOM_ROOMS_STORAGE_KEY,
            JSON.stringify(next),
          ).catch((error) =>
            console.warn("[Chat] No se pudieron guardar las salas:", error),
          );
          if (room === item.id) setRoom("compras");
        }
      } catch (error) {
        safeAlert(
          "Chat",
          error?.message || "No se pudieron borrar los mensajes de la sala.",
        );
      } finally {
        setDeletingRoomId(null);
      }
    },
    [
      chatClientId,
      customRooms,
      deleteRoomMutation,
      deletingRoomId,
      isAdmin,
      nodeMode,
      room,
    ],
  );

  const handleDeleteRoom = useCallback(
    (item) => {
      if (!isAdmin || !item?.id || deletingRoomId) return;
      const removeRoom = !item.builtin && !ROOMS.some((builtin) => builtin.id === item.id);
      const roomName = removeRoom
        ? formatRoomHashtag(item.label, item.id)
        : item.label;
      const title = removeRoom ? "Borrar sala" : "Borrar mensajes";
      const message = removeRoom
        ? `¿Quieres borrar todos los mensajes y eliminar ${roomName} para todos los dispositivos? Esta acción no se puede deshacer.`
        : `¿Quieres borrar todos los mensajes de ${roomName}? La sala integrada seguirá disponible.`;
      safeAlert(title, message, [
        { key: "cancel", text: "Cancelar", style: "cancel" },
        {
          key: "delete",
          text: "Borrar",
          style: "destructive",
          onPress: () => void deleteRoomAndMessages(item),
        },
      ]);
    },
    [deleteRoomAndMessages, deletingRoomId, isAdmin],
  );

  const openAlbumEditor = useCallback((item, youtubeMedia) => {
    setEditingAlbum({ item, youtubeMedia });
    setAlbumTitle(item?.youtubeAlbum?.title || "");
    setAlbumCover(null);
    setAlbumLyrics(null);
  }, []);

  const closeAlbumEditor = useCallback(() => {
    if (savingAlbum) return;
    setEditingAlbum(null);
    setAlbumTitle("");
    setAlbumCover(null);
    setAlbumLyrics(null);
  }, [savingAlbum]);

  const handlePickAlbumCover = useCallback(async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 1,
      });
      const asset = result.assets?.[0];
      if (result.canceled || !asset?.uri) return;

      const width = asset.width || 256;
      const height = asset.height || 256;
      const side = Math.min(width, height);
      const actions = [
        {
          crop: {
            originX: Math.max(0, Math.floor((width - side) / 2)),
            originY: Math.max(0, Math.floor((height - side) / 2)),
            width: side,
            height: side,
          },
        },
        { resize: { width: 256, height: 256 } },
      ];
      const resized = await ImageManipulator.manipulateAsync(
        asset.uri,
        actions,
        {
          compress: 0.78,
          format: ImageManipulator.SaveFormat.JPEG,
          base64: true,
        },
      );
      const approximateSize = resized.base64?.length
        ? Math.ceil((resized.base64.length * 3) / 4)
        : 0;
      setAlbumCover({
        uri: resized.uri,
        width: resized.width || 256,
        height: resized.height || 256,
        mimeType: "image/jpeg",
        size: approximateSize,
      });
    } catch (error) {
      console.error("[Chat] No se pudo seleccionar la portada:", error);
    }
  }, []);

  const handlePickAlbumLyrics = useCallback(async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["text/plain", "application/octet-stream"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      const asset = result.assets?.[0];
      if (result.canceled || !asset?.uri) return;
      const fileName = asset.name || "lyrics.lrc";
      if (!fileName.toLowerCase().endsWith(".lrc")) {
        safeAlert(
          "Formato no válido",
          "Selecciona un fichero con extensión .lrc.",
        );
        return;
      }
      if ((asset.size || 0) > 512 * 1024) {
        safeAlert(
          "Fichero demasiado grande",
          "El fichero LRC no puede superar 512 KB.",
        );
        return;
      }
      setAlbumLyrics({
        uri: asset.uri,
        fileName,
        mimeType: "text/plain",
        size: asset.size || 0,
      });
    } catch (error) {
      console.error("[Chat] No se pudo seleccionar el fichero LRC:", error);
    }
  }, []);

  const handleSaveAlbum = useCallback(async () => {
    const title = albumTitle.trim();
    const messageId = editingAlbum?.item?._id;
    if (!messageId || !title || savingAlbum) return;
    setSavingAlbum(true);
    try {
      let thumbnail;
      if (albumCover) {
        const uploadUrl = await generateImageUploadUrl();
        const imageResponse = await fetch(albumCover.uri);
        const blob = await imageResponse.blob();
        const uploadResponse = await fetch(uploadUrl, {
          method: "POST",
          headers: { "Content-Type": albumCover.mimeType },
          body: blob,
        });
        if (!uploadResponse.ok) {
          throw new Error(
            `No se pudo subir la portada (${uploadResponse.status}).`,
          );
        }
        const { storageId } = await uploadResponse.json();
        thumbnail = {
          storageId,
          mimeType: albumCover.mimeType,
          width: albumCover.width,
          height: albumCover.height,
          size: blob.size,
        };
      }

      let lyrics;
      if (albumLyrics && editingIsYouTubeAlbum) {
        const uploadUrl = await generateImageUploadUrl();
        const lyricsResponse = await fetch(albumLyrics.uri);
        const blob = await lyricsResponse.blob();
        if (blob.size > 512 * 1024)
          throw new Error("El fichero LRC supera 512 KB.");
        const uploadResponse = await fetch(uploadUrl, {
          method: "POST",
          headers: { "Content-Type": albumLyrics.mimeType || "text/plain" },
          body: blob,
        });
        if (!uploadResponse.ok) {
          throw new Error(
            `No se pudo subir el fichero LRC (${uploadResponse.status}).`,
          );
        }
        const { storageId } = await uploadResponse.json();
        lyrics = {
          storageId,
          fileName: albumLyrics.fileName,
          mimeType: albumLyrics.mimeType || "text/plain",
          size: blob.size,
        };
      }

      await updateYouTubeAlbum({
        messageId,
        clientId: chatClientId,
        title,
        thumbnail,
        lyrics,
      });
      setEditingAlbum(null);
      setAlbumTitle("");
      setAlbumCover(null);
      setAlbumLyrics(null);
    } catch (error) {
      console.error("[Chat] No se pudo guardar YouTube:", error);
      safeAlert(
        "Error",
        error?.message ||
          (editingIsYouTubeAlbum
            ? "No se pudo guardar el álbum."
            : "No se pudo guardar la playlist."),
      );
    } finally {
      setSavingAlbum(false);
    }
  }, [
    albumCover,
    albumLyrics,
    albumTitle,
    chatClientId,
    editingAlbum,
    editingIsYouTubeAlbum,
    generateImageUploadUrl,
    savingAlbum,
    updateYouTubeAlbum,
  ]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.screen}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={styles.header}>
          <View style={styles.titleRow}>
            {onBack ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Volver al inicio" onPress={onBack} style={styles.iconBox}>
                <Ionicons name="arrow-back" size={21} color="#FFFFFF" />
              </Pressable>
            ) : (
              <View style={styles.iconBox}>
                <Ionicons name="chatbubbles-outline" size={21} color="#FFFFFF" />
              </View>
            )}
            <View style={styles.titleBlock}>
              <Text style={styles.title}>{room === "compras" ? "Chat de compras" : room === "musica" ? "Chat de música" : room === "youtube" ? "Chat de YouTube" : "Chat"}</Text>
              <View style={styles.profileBadges}>
                <Pressable
                  onPress={() => openProfileEditor("alias")}
                  style={styles.profileBadge}
                  accessibilityRole="button"
                  accessibilityLabel={`Editar alias: ${alias || "anonymous"}`}
                >
                  <Ionicons name="person-outline" size={13} color="#2563eb" />
                  <Text style={styles.profileBadgeText} numberOfLines={1}>
                    {alias.trim() || "anonymous"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => openProfileEditor("room")}
                  style={styles.profileBadge}
                  accessibilityRole="button"
                  accessibilityLabel={`Editar sala: ${selectedRoomLabel}`}
                >
                  <Ionicons
                    name="chatbubble-ellipses-outline"
                    size={13}
                    color="#2563eb"
                  />
                  <Text style={styles.profileBadgeText} numberOfLines={1}>
                    {formatRoomHashtag(selectedRoomLabel, room)}
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.roomsBar}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.roomsContent}
          >
            {ROOMS.map((item) => {
              const active = room === item.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setRoom(item.id)}
                  disabled={sending}
                  style={[
                    styles.roomButton,
                    active && styles.roomButtonActive,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`Sala ${displayRoomLabel(item.label)}`}
                >
                  <Ionicons
                    name={item.icon}
                    size={15}
                    color={active ? "#ffffff" : "#475569"}
                  />
                  <Text
                    style={[styles.roomText, active && styles.roomTextActive]}
                  >
                    {displayRoomLabel(item.label)}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => setRoomsPickerVisible(true)}
              style={styles.roomButton}
              accessibilityRole="button"
              accessibilityLabel="Mostrar salas de chat"
            >
              <Ionicons name="list-outline" size={15} color="#475569" />
              <Text style={styles.roomText}>Salas</Text>
            </Pressable>
          </ScrollView>
        </View>

        <Modal
          visible={roomsPickerVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setRoomsPickerVisible(false)}
        >
          <Pressable
            style={styles.profileModalBackdrop}
            onPress={() => setRoomsPickerVisible(false)}
          >
            <Pressable style={styles.roomsPickerCard} onPress={() => {}}>
              <Text style={styles.profileModalTitle}>Salas de chat</Text>
              <ScrollView style={styles.roomsPickerList}>
                {selectableRooms.map((item) => {
                  const active = room === item.id;
                  const summary = roomSummaryById.get(item.id);
                  const count = summary
                    ? summary.hasMore
                      ? `${summary.count}+`
                      : summary.count
                    : "…";
                  const deleting =
                    deletingRoomId === item.id || summary?.deleting === true;
                  return (
                    <View key={item.id} style={styles.roomsPickerRow}>
                      <Pressable
                        onPress={() => {
                          setRoom(item.id);
                          setRoomsPickerVisible(false);
                        }}
                        disabled={sending}
                        style={[
                          styles.roomsPickerSelect,
                          active && styles.roomsPickerItemActive,
                        ]}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        accessibilityLabel={`Abrir sala ${formatRoomHashtag(item.label, item.id)}, ${count} mensajes`}
                      >
                        <Ionicons
                          name={item.icon || "chatbubble-ellipses-outline"}
                          size={17}
                          color={active ? "#1679a6" : "#64748b"}
                        />
                        <Text
                          style={[
                            styles.roomsPickerLabel,
                            active && styles.roomsPickerLabelActive,
                          ]}
                          numberOfLines={1}
                        >
                          {formatRoomHashtag(item.label, item.id)}
                        </Text>
                        {!!unreadRooms?.get(item.id) && (
                          <View style={[styles.roomCountBadge, {backgroundColor:'#dc2626'}]}>
                            <Text style={[styles.roomCountText,{color:'#fff'}]}>{unreadRooms.get(item.id)} sin leer</Text>
                          </View>
                        )}
                        <View style={styles.roomCountBadge}>
                          <Text style={styles.roomCountText}>{count}</Text>
                        </View>
                        {active ? (
                          <Ionicons
                            name="checkmark"
                            size={18}
                            color="#1679a6"
                          />
                        ) : null}
                      </Pressable>
                      {isAdmin ? (
                        <Pressable
                          onPress={() => handleDeleteRoom(item)}
                          disabled={deleting}
                          style={styles.roomDeleteButton}
                          accessibilityRole="button"
                          accessibilityLabel={`Borrar mensajes y sala ${item.label}`}
                        >
                          <Ionicons
                            name="trash-outline"
                            size={17}
                            color={deleting ? "#94a3b8" : "#dc2626"}
                          />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
                {selectableRooms.length === 0 ? (
                  <Text style={styles.roomsPickerEmpty}>
                    {customRoomsForList.length === 0
                      ? "No hay salas personalizadas."
                      : "No hay salas en esta página."}
                  </Text>
                ) : null}
              </ScrollView>
              <Pressable
                onPress={() => {
                  setRoomsPickerVisible(false);
                  setProfileField("newRoom");
                  setProfileDraft("");
                  setProfileEditorVisible(true);
                }}
                style={styles.createRoomButton}
                accessibilityRole="button"
              >
                <Ionicons name="add-circle-outline" size={18} color="#1679a6" />
                <Text style={styles.createRoomButtonText}>Nueva sala</Text>
              </Pressable>
              {totalRoomPages > 1 ? (
                <View style={styles.roomsPagination}>
                  <Pressable
                    disabled={roomListPage === 0}
                    onPress={() =>
                      setRoomListPage((page) => Math.max(0, page - 1))
                    }
                    style={[
                      styles.roomsPaginationButton,
                      roomListPage === 0 && styles.roomsPaginationDisabled,
                    ]}
                  >
                    <Text style={styles.roomsPaginationText}>Anterior</Text>
                  </Pressable>
                  <Text style={styles.roomsPaginationStatus}>
                    {roomListPage + 1}/{totalRoomPages}
                  </Text>
                  <Pressable
                    disabled={roomListPage + 1 >= totalRoomPages}
                    onPress={() =>
                      setRoomListPage((page) =>
                        Math.min(totalRoomPages - 1, page + 1),
                      )
                    }
                    style={[
                      styles.roomsPaginationButton,
                      roomListPage + 1 >= totalRoomPages &&
                        styles.roomsPaginationDisabled,
                    ]}
                  >
                    <Text style={styles.roomsPaginationText}>Siguiente</Text>
                  </Pressable>
                </View>
              ) : null}
              <Pressable
                accessibilityRole="button"
                disabled={normalizedRoomNames === null}
                onPress={toggleNormalizedRoomNames}
                style={styles.createRoomButton}
              >
                <Text style={styles.createRoomButtonText}>
                  {normalizedRoomNames ? "Mostrar nombres originales" : "Normalizar nombres"}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => setRoomsPickerVisible(false)}
                style={styles.roomsPickerCancel}
              >
                <Text style={styles.profileModalCancelText}>Cancelar</Text>
              </Pressable>
            </Pressable>
          </Pressable>
        </Modal>

        <Modal
          visible={profileEditorVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setProfileEditorVisible(false)}
        >
          <Pressable
            style={styles.profileModalBackdrop}
            onPress={() => setProfileEditorVisible(false)}
          >
            <Pressable style={styles.profileModalCard} onPress={() => {}}>
              <Text style={styles.profileModalTitle}>
                {profileField === "alias"
                  ? "Cambiar alias"
                  : profileField === "newRoom"
                    ? "Crear sala"
                    : "Cambiar sala"}
              </Text>
              <TextInput
                placeholderTextColor={COLORS.textSoft}
                value={profileDraft}
                onChangeText={(value) =>
                  setProfileDraft(
                    value.slice(0, profileField === "alias" ? 40 : 32),
                  )
                }
                onSubmitEditing={handleSaveProfileField}
                placeholder={
                  profileField === "alias"
                    ? "Tu alias"
                    : profileField === "newRoom"
                      ? "Nombre de la sala"
                      : "#noticias"
                }
                maxLength={profileField === "alias" ? 40 : 32}
                autoCapitalize={profileField === "alias" ? "none" : "words"}
                autoCorrect={false}
                returnKeyType="done"
                style={styles.profileModalInput}
                accessibilityLabel={
                  profileField === "alias" ? "Alias" : "Nombre de sala"
                }
              />
              <View style={styles.profileModalActions}>
                <Pressable
                  onPress={() => setProfileEditorVisible(false)}
                  style={styles.profileModalCancel}
                >
                  <Text style={styles.profileModalCancelText}>Cancelar</Text>
                </Pressable>
                <Pressable
                  disabled={savingRoom}
                  onPress={handleSaveProfileField}
                  disabled={!profileDraft.trim()}
                  style={[
                    styles.profileModalSave,
                    !profileDraft.trim() && styles.profileModalSaveDisabled,
                  ]}
                >
                  <Text style={styles.profileModalSaveText}>Guardar</Text>
                </Pressable>
              </View>
            </Pressable>
          </Pressable>
        </Modal>

        {room === "musica" ? (
          <View style={styles.mediaRoomActions}>
            <Pressable
              onPress={openSharePicker}
              accessibilityRole="button"
              accessibilityState={{ expanded: sharePickerOpen }}
              style={({ pressed }) => [styles.musicRoomShare, pressed && styles.sharedPlaylistPressed]}
            >
              <Ionicons name="share-social-outline" size={18} color="#1d4ed8" />
              <Text style={styles.sharedPlaylistActionText}>Compartir playlist local</Text>
            </Pressable>
            {jobs.length > 0 && (
              <ScrollView style={{maxHeight: 124}} nestedScrollEnabled>
                {jobs.map(job => (
                  <View key={job.id} style={{flexDirection:'row', alignItems:'center', gap:10}}>
                    <Text style={{flex:1, color:job.error ? '#991b1b' : '#92400e'}}>
                      {job.error || 'Pendiente de sincronización'} · {job.body.title || 'Confirmar descarga'}
                    </Text>
                    <Pressable accessibilityRole="button" style={{padding:10}} onPress={() =>
                      outbox.discard(playlistOwnerId, job.id).catch(e => safeAlert('No se pudo descartar',e.message))}>
                      <Text style={{color:'#b91c1c'}}>{job.error ? 'Descartar' : 'Cancelar'}</Text>
                    </Pressable>
                  </View>
                ))}
                <Pressable accessibilityRole="button" style={{paddingVertical:8}}
                  onPress={() => syncChatQueue().catch(e => safeAlert('Sincronización pendiente',e.message))}>
                  <Text style={styles.sharedPlaylistActionText}>Sincronizar ahora</Text>
                </Pressable>
              </ScrollView>
            )}
          </View>
        ) : null}
        <Modal visible={room === "musica" && sharePickerOpen} transparent animationType="fade"
          onRequestClose={() => !shareBusy && setSharePickerOpen(false)}>
          <View style={styles.sharePickerBackdrop}>
            <View style={styles.sharePickerPanel} accessibilityViewIsModal>
              <Text accessibilityRole="header" style={styles.sharePickerTitle}>Compartir playlist local</Text>
              {localShareChoices.length ? (
                <ScrollView style={styles.sharePickerList} keyboardShouldPersistTaps="handled">
                  {localShareChoices.map((playlist) => {
                    const trackCount = playlist.tracks?.length ?? 0;
                    const shareTrackLimit = sharedPlaylistTrackLimit(nodeMode, playlist.collectionType);
                    const reason = !trackCount ? "Sin pistas"
                      : trackCount > shareTrackLimit ? `Máximo ${shareTrackLimit} pistas por playlist en el chat` : "";
                    const disabled = shareBusy || Boolean(reason);
                    return (
                      <Pressable key={`${playlist.collectionType}:${playlist.id || playlist._id}`}
                        accessibilityRole="button" disabled={disabled}
                        accessibilityState={{ disabled }}
                        onPress={() => publishPlaylist(playlist)}
                        style={styles.sharePickerRow}>
                        <SharePreview playlist={playlist} />
                        <View style={styles.sharePickerCopy}>
                          <Text style={styles.sharePickerName}>{playlist.title}</Text>
                          <Text style={styles.sharePickerDetails}>
                            {playlist.collectionType === "classical" ? "Clásica" : "Música"} · {trackCount} {trackCount === 1 ? "pista" : "pistas"}
                          </Text>
                          {reason ? <Text style={styles.sharePickerDetails}>{reason}</Text> : null}
                        </View>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : (
                <Text style={styles.sharePickerDetails}>
                  Marca «Compartir» en una lista de Música o Música clásica para verla aquí.
                </Text>
              )}
              {shareBusy ? <Text accessibilityLiveRegion="polite">Compartiendo…</Text> : null}
              <Pressable accessibilityRole="button" disabled={shareBusy}
                onPress={() => setSharePickerOpen(false)} style={styles.sharePickerClose}>
                <Text style={styles.sharePickerCloseText}>Cancelar</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
        {room === "youtube" ? (
          <View style={styles.mediaRoomActions}>
            <Pressable
              onPress={() => {
                setEditingPlaylistMessageId(null);
                setPlaylistTitle("");
                setPlaylistTracks([
                  { kind: "single", title: "I. Allegro", url: "" },
                  { kind: "single", title: "II. Andante", url: "" },
                ]);
                setCreatingPlaylist(true);
              }}
              style={styles.createPlaylistButton}
            >
              <Ionicons name="add-circle-outline" size={18} color="#fff" />
              <Text style={styles.createPlaylistButtonText}>
                Nueva playlist
              </Text>
            </Pressable>
          </View>
        ) : null}

        {room === "informatica" ? (
          <View style={styles.computerModeBar}>
            <Pressable
              onPress={() => setComputerMode("chat")}
              style={[
                styles.computerModeButton,
                computerMode === "chat" && styles.computerModeButtonActive,
              ]}
            >
              <Ionicons
                name="chatbubbles-outline"
                size={16}
                color={computerMode === "chat" ? "#fff" : "#475569"}
              />
              <Text
                style={[
                  styles.computerModeText,
                  computerMode === "chat" && styles.computerModeTextActive,
                ]}
              >
                Chat
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setComputerMode("library")}
              style={[
                styles.computerModeButton,
                computerMode === "library" && styles.computerModeButtonActive,
              ]}
            >
              <Ionicons
                name="folder-open-outline"
                size={16}
                color={computerMode === "library" ? "#fff" : "#475569"}
              />
              <Text
                style={[
                  styles.computerModeText,
                  computerMode === "library" && styles.computerModeTextActive,
                ]}
              >
                Biblioteca
              </Text>
            </Pressable>
          </View>
        ) : null}

        {historyError && retryHistory ? (
          <View style={styles.historyError} accessibilityLiveRegion="polite">
            <Text style={styles.historyErrorText}>{historyError}</Text>
            <Pressable accessibilityRole="button" onPress={retryHistory} hitSlop={8}>
              <Text style={styles.historyRetry}>Reintentar</Text>
            </Pressable>
          </View>
        ) : null}

        {room === "informatica" && computerMode === "library" ? (
          <ComputerLinkLibrary clientId={chatClientId} language={language} />
        ) : (
          <FlatList
            key={room}
            ref={listRef}
            data={listItems}
            keyExtractor={(item) =>
              String(item._listKey || item._id || item.id)
            }
            renderItem={({ item }) =>
              item._listType === "dateSeparator" ? (
                <View style={styles.dateSeparatorRow}>
                  <View style={styles.dateSeparatorLine} />
                  <Text style={styles.dateSeparatorText}>
                    {formatDateLabel(item.timestamp, language)}
                  </Text>
                  <View style={styles.dateSeparatorLine} />
                </View>
              ) : (
                <Message
                  item={item}
                  myAlias={cleanAlias}
                  language={language}
                  now={expiryClock}
                  onDelete={handleDeletePost}
                  onEditAlbum={openAlbumEditor}
                  onEditCustomPlaylist={openCustomPlaylistEditor}
                  onImagePress={setExpandedImageUri}
                  savedHere={savedShares.has(shareKey(item))}
                  onImportSharedPlaylist={importSharedPlaylist}
                  deleting={deletingMessageId === item._id}
                />
              )
            }
            style={styles.list}
            contentContainerStyle={[
              styles.listContent,
              (room === "musica" || room === "youtube") && styles.mediaRoomMessages,
              visibleMessages.length === 0 && styles.listEmpty,
            ]}
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={32}
            onScroll={({ nativeEvent }) => {
              const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
              const remaining = contentSize.height - layoutMeasurement.height - contentOffset.y;
              scrollPosition.current = { room, nearEnd: remaining <= 80 };
              if (nodeMode) setAwayFromEnd(remaining > 80 ? room : null);
            }}
            onContentSizeChange={() => {
              const position = scrollPosition.current;
              if (position.room !== room || position.nearEnd) {
                scrollPosition.current = { room, nearEnd: true };
                listRef.current?.scrollToEnd?.({ animated: false });
              }
            }}
            ListEmptyComponent={historyError ? null : (
              <View style={styles.empty}>
                <Ionicons
                  name={
                    room === "youtube"
                      ? "logo-youtube"
                      : "chatbubble-ellipses-outline"
                  }
                  size={34}
                  color={room === "youtube" ? "#dc2626" : "#94a3b8"}
                />
                <Text style={styles.emptyTitle}>
                  {messages === undefined
                    ? "Cargando mensajes…"
                    : room === "youtube"
                      ? "Comparte el primer vídeo o playlist"
                      : "Todavía no hay mensajes"}
                </Text>
                <Text style={styles.emptyText}>
                  {room === "youtube"
                    ? "Pega un enlace de vídeo o playlist de YouTube y pulsa enviar. Podrás reproducirlo dentro del chat; las playlists conservarán su selector de vídeos."
                    : "Abre Shopp en otro dispositivo y usa un alias diferente para probar la conversación en tiempo real."}
                </Text>
              </View>
            )}
          />
        )}

        {selectedImages.length ? (
          <View style={styles.imagePreviewPanel}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.imagePreviewContent}
            >
              {selectedImages.map((image, index) => (
                <View
                  key={`selected-image-${index}`}
                  style={styles.imagePreviewItem}
                >
                  <Image
                    source={{ uri: image.uri }}
                    style={styles.imagePreview}
                    resizeMode="cover"
                  />
                  <Pressable
                    onPress={() => handleRemoveImage(index)}
                    disabled={sending}
                    style={styles.removeImageButton}
                    accessibilityLabel={`Quitar imagen ${index + 1}`}
                  >
                    <Ionicons name="close" size={16} color="#ffffff" />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
            <Text style={styles.imagesCounter}>
              {selectedImages.length}/{MAX_IMAGES}
            </Text>
          </View>
        ) : null}

        {selectedFiles.length > 0 ? (
          <View style={{ paddingHorizontal: 14, paddingVertical: 8, gap: 6 }}>
            {selectedFiles.map((file, index) => (
              <View
                key={`${file.name}-${index}`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 9,
                  padding: 8,
                  borderRadius: 9,
                  backgroundColor: "#eff6ff",
                }}
              >
                <Ionicons name="document-outline" size={19} color="#2563eb" />
                <Text numberOfLines={1} style={{ flex: 1, color: "#1e40af" }}>
                  {file.name}
                </Text>
                <Pressable
                  onPress={() =>
                    setSelectedFiles((current) =>
                      current.filter((_, i) => i !== index),
                    )
                  }
                  disabled={sending}
                  accessibilityLabel="Quitar archivo"
                >
                  <Ionicons name="close-circle" size={22} color="#64748b" />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}

        <View style={styles.composerFrame}>
        <View style={styles.composer}>
          <Pressable
            onPress={handlePickImages}
            disabled={sending || selectedImages.length >= MAX_IMAGES}
            style={({ pressed }) => [
              styles.imageButton,
              (sending || selectedImages.length >= MAX_IMAGES) &&
                styles.attachmentDisabled,
              pressed && styles.attachmentPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Seleccionar imágenes"
          >
            <Ionicons name="images-outline" size={26} color="#168AC0" />
          </Pressable>

          <View style={styles.composerInputShell}>
            <TextInput
              value={input}
              onChangeText={(value) =>
                setInput(value.slice(0, messageLengthLimit))
              }
              placeholder={
                room === "youtube"
                  ? "Pega un vídeo o playlist de YouTube…"
                  : "Escribe un mensaje…"
              }
              placeholderTextColor={COLORS.textSoft}
              style={styles.messageInput}
              editable={!sending}
              multiline
              maxLength={messageLengthLimit}
              accessibilityLabel="Texto del mensaje"
            />
            <View style={styles.composerTools}>
              <Pressable
                onPress={() =>
                  setInput((current) =>
                    (current + " 😊").slice(0, messageLengthLimit),
                  )
                }
                disabled={sending || input.length >= messageLengthLimit - 2}
                style={styles.composerToolButton}
                accessibilityRole="button"
                accessibilityLabel="Insertar emoticono"
              >
                <Ionicons name="happy-outline" size={22} color="#64748b" />
              </Pressable>
              <View style={styles.composerToolDivider} />
              <Pressable
                onPress={handlePickFiles}
                disabled={sending || selectedFiles.length >= MAX_FILES}
                style={styles.composerToolButton}
                accessibilityRole="button"
                accessibilityLabel="Adjuntar ZIP o JSON"
              >
                <Ionicons name="attach-outline" size={23} color="#64748b" />
              </Pressable>
            </View>
          </View>
          <Pressable
            onPress={handleSend}
            disabled={!canSend}
            accessibilityRole="button"
            accessibilityLabel="Enviar mensaje"
            style={({ pressed }) => [
              styles.sendButton,
              !canSend && styles.sendButtonDisabled,
              pressed && canSend && styles.sendButtonPressed,
            ]}
          >
            <Ionicons
              name="send"
              size={24}
              color={canSend ? "#168AC0" : "#9ecfe0"}
            />
          </Pressable>
        </View>

        <View style={styles.footer}>
          <Text style={styles.counter}>
            {input.length}/{messageLengthLimit}
          </Text>
          <Text style={styles.footerText} accessibilityLiveRegion="polite">
            {sendPipeline.stage === "uploading"
              ? `Subiendo adjuntos ${sendPipeline.completed}/${sendPipeline.total} · envío bloqueado`
              : sendPipeline.stage === "publishing"
                ? "Publicando mensaje · envío bloqueado"
                : sendPipeline.stage === "error"
                  ? `Error al enviar · ${selectedImages.length + selectedFiles.length} adjunto(s) pendiente(s)`
                  : selectedImages.length + selectedFiles.length > 0
                    ? `Cola lista · ${selectedImages.length + selectedFiles.length} adjunto(s) pendiente(s)`
                    : "Pruebas abiertas · sin login obligatorio"}
          </Text>
        </View>
        </View>

        <Modal
          visible={creatingPlaylist}
          transparent
          animationType="fade"
          onRequestClose={closePlaylistCreator}
        >
          <View style={styles.playlistCreatorBackdrop}>
            <View style={styles.playlistCreatorCard}>
              <View style={styles.playlistCreatorHeader}>
                <View style={styles.playlistCreatorTitleBlock}>
                  <Text style={styles.playlistCreatorTitle}>
                    {editingPlaylistMessageId
                      ? "Editar playlist de Shopp"
                      : "Nueva playlist de Shopp"}
                  </Text>
                  <Text style={styles.playlistCreatorSubtitle}>
                    Añade singles o álbumes mediante sus enlaces de YouTube.
                  </Text>
                </View>
                <Pressable
                  onPress={closePlaylistCreator}
                  style={styles.playlistCreatorClose}
                >
                  <Ionicons name="close" size={23} color="#475569" />
                </Pressable>
              </View>
              <Text style={styles.playlistFieldLabel}>
                Nombre del concierto o playlist
              </Text>
              <TextInput
                placeholderTextColor={COLORS.textSoft}
                value={playlistTitle}
                onChangeText={setPlaylistTitle}
                placeholder="Mozart · Concierto para piano · Daniel Barenboim"
                style={styles.playlistTitleInput}
                maxLength={120}
              />
              <View style={styles.playlistTransferRow}>
                <Pressable
                  onPress={handleImportPlaylistJson}
                  style={styles.playlistTransferButton}
                >
                  <Ionicons name="download-outline" size={16} color="#2563eb" />
                  <Text style={styles.playlistTransferText}>Importar JSON</Text>
                </Pressable>
                <Pressable
                  onPress={handleExportPlaylistJson}
                  disabled={!playlistCanSave}
                  style={[
                    styles.playlistTransferButton,
                    !playlistCanSave && styles.playlistTransferButtonDisabled,
                  ]}
                >
                  <Ionicons name="share-outline" size={16} color="#2563eb" />
                  <Text style={styles.playlistTransferText}>Exportar JSON</Text>
                </Pressable>
              </View>
              <ScrollView
                style={styles.playlistTracksScroll}
                keyboardShouldPersistTaps="handled"
              >
                {playlistTracks.map((track, index) => (
                  <View
                    key={`playlist-track-${index}`}
                    style={styles.playlistTrackEditor}
                  >
                    <View style={styles.playlistTrackHeader}>
                      <Text style={styles.playlistTrackNumber}>
                        Elemento {index + 1}
                      </Text>
                      {playlistTracks.length > 2 ? (
                        <Pressable
                          onPress={() => removePlaylistTrack(index)}
                          style={styles.playlistTrackRemove}
                        >
                          <Ionicons
                            name="trash-outline"
                            size={17}
                            color="#dc2626"
                          />
                        </Pressable>
                      ) : null}
                    </View>
                    <View style={styles.playlistKindRow}>
                      <Pressable
                        onPress={() =>
                          updatePlaylistTrack(index, "kind", "single")
                        }
                        style={[
                          styles.playlistKindButton,
                          track.kind !== "album" &&
                            styles.playlistKindButtonActive,
                        ]}
                      >
                        <Ionicons
                          name="musical-note-outline"
                          size={15}
                          color={track.kind !== "album" ? "#fff" : "#475569"}
                        />
                        <Text
                          style={[
                            styles.playlistKindText,
                            track.kind !== "album" &&
                              styles.playlistKindTextActive,
                          ]}
                        >
                          Single
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() =>
                          updatePlaylistTrack(index, "kind", "album")
                        }
                        style={[
                          styles.playlistKindButton,
                          track.kind === "album" &&
                            styles.playlistKindButtonActive,
                        ]}
                      >
                        <Ionicons
                          name="albums-outline"
                          size={15}
                          color={track.kind === "album" ? "#fff" : "#475569"}
                        />
                        <Text
                          style={[
                            styles.playlistKindText,
                            track.kind === "album" &&
                              styles.playlistKindTextActive,
                          ]}
                        >
                          Álbum
                        </Text>
                      </Pressable>
                    </View>
                    <TextInput
                      placeholderTextColor={COLORS.textSoft}
                      value={track.title}
                      onChangeText={(value) =>
                        updatePlaylistTrack(index, "title", value)
                      }
                      placeholder={
                        track.kind === "album"
                          ? `Nombre del álbum ${index + 1}`
                          : `Nombre del single ${index + 1}`
                      }
                      style={styles.playlistTrackInput}
                      maxLength={120}
                    />
                    <TextInput
                      placeholderTextColor={COLORS.textSoft}
                      value={track.url}
                      onChangeText={(value) =>
                        updatePlaylistTrack(index, "url", value)
                      }
                      placeholder={
                        track.kind === "album"
                          ? "https://youtube.com/playlist?list=..."
                          : "https://youtu.be/..."
                      }
                      style={styles.playlistTrackInput}
                      autoCorrect={false}
                      autoCapitalize="none"
                    />
                    <View style={styles.playlistLyricsRow}>
                      <Pressable
                        onPress={() => handlePickPlaylistLyrics(index)}
                        style={styles.playlistLyricsButton}
                      >
                        <Ionicons
                          name="document-text-outline"
                          size={17}
                          color="#2563eb"
                        />
                        <View style={styles.playlistLyricsTextBlock}>
                          <Text
                            style={styles.playlistLyricsTitle}
                            numberOfLines={1}
                          >
                            {track.lyrics?.fileName || "Añadir letras .lrc"}
                          </Text>
                          <Text style={styles.playlistLyricsHint}>
                            Opcional · máximo 512 KB
                          </Text>
                        </View>
                      </Pressable>
                      {track.lyrics ? (
                        <Pressable
                          onPress={() =>
                            updatePlaylistTrack(index, "lyrics", null)
                          }
                          style={styles.playlistLyricsRemove}
                        >
                          <Ionicons
                            name="close-circle"
                            size={19}
                            color="#dc2626"
                          />
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                ))}
                {playlistTracks.length < 20 ? (
                  <Pressable
                    onPress={addPlaylistTrack}
                    style={styles.addMovementButton}
                  >
                    <Ionicons name="add" size={18} color="#2563eb" />
                    <Text style={styles.addMovementText}>
                      Añadir single o álbum
                    </Text>
                  </Pressable>
                ) : null}
              </ScrollView>
              <View style={styles.playlistCreatorActions}>
                <Pressable
                  onPress={closePlaylistCreator}
                  style={styles.albumCancelButton}
                >
                  <Text style={styles.albumCancelText}>Cancelar</Text>
                </Pressable>
                <Pressable
                  onPress={handleCreatePlaylist}
                  disabled={!playlistCanSave}
                  style={[
                    styles.albumSaveButton,
                    !playlistCanSave && styles.albumSaveButtonDisabled,
                  ]}
                >
                  <Text style={styles.albumSaveText}>
                    {savingPlaylist
                      ? editingPlaylistMessageId
                        ? "Guardando…"
                        : "Creando…"
                      : editingPlaylistMessageId
                        ? "Guardar cambios"
                        : "Crear playlist"}
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>

        <Modal
          visible={Boolean(editingAlbum)}
          transparent
          animationType="fade"
          onRequestClose={closeAlbumEditor}
        >
          <View style={styles.albumEditorBackdrop}>
            <View style={styles.albumEditorCard}>
              <View style={styles.albumEditorHeader}>
                <Text style={styles.albumEditorTitle}>
                  {editingIsYouTubeAlbum
                    ? "Editar álbum de YouTube"
                    : "Editar playlist de YouTube"}
                </Text>
                <Pressable
                  onPress={closeAlbumEditor}
                  disabled={savingAlbum}
                  style={styles.albumEditorClose}
                  accessibilityRole="button"
                  accessibilityLabel="Cerrar"
                >
                  <Ionicons name="close" size={22} color="#374151" />
                </Pressable>
              </View>

              <Pressable
                onPress={handlePickAlbumCover}
                disabled={savingAlbum}
                style={styles.albumCoverButton}
                accessibilityRole="button"
                accessibilityLabel="Seleccionar portada"
              >
                {albumCover?.uri ||
                editingAlbum?.item?.youtubeAlbum?.thumbnailUri ? (
                  <Image
                    source={{
                      uri:
                        albumCover?.uri ||
                        editingAlbum.item.youtubeAlbum.thumbnailUri,
                    }}
                    style={styles.albumCoverPreview}
                    resizeMode="cover"
                  />
                ) : (
                  <View style={styles.albumCoverPlaceholder}>
                    <View style={styles.youtubePlaylistPlaceholderIcon}>
                      <Ionicons name="logo-youtube" size={42} color="#ffffff" />
                    </View>
                    <Text style={styles.albumCoverPlaceholderText}>
                      Carátula opcional
                    </Text>
                  </View>
                )}
              </Pressable>

              <Text style={styles.albumFieldLabel}>
                {editingIsYouTubeAlbum
                  ? "Nombre del álbum"
                  : "Nombre de la playlist"}
              </Text>
              <TextInput
                placeholderTextColor={COLORS.textSoft}
                value={albumTitle}
                onChangeText={(value) => setAlbumTitle(value.slice(0, 120))}
                placeholder={
                  editingIsYouTubeAlbum
                    ? "Nombre del álbum"
                    : "Nombre de la playlist"
                }
                editable={!savingAlbum}
                maxLength={120}
                style={styles.albumTitleInput}
              />

              {editingIsYouTubeAlbum ? (
                <>
                  <Text style={styles.albumFieldLabelLyrics}>
                    Letras sincronizadas
                  </Text>
                  <Pressable
                    onPress={handlePickAlbumLyrics}
                    disabled={savingAlbum}
                    style={styles.lyricsFileButton}
                    accessibilityRole="button"
                    accessibilityLabel="Seleccionar fichero LRC"
                  >
                    <Ionicons
                      name="document-text-outline"
                      size={20}
                      color="#2563eb"
                    />
                    <View style={styles.lyricsFileText}>
                      <Text style={styles.lyricsFileName} numberOfLines={1}>
                        {albumLyrics?.fileName ||
                          editingAlbum?.item?.youtubeAlbum?.lyricsFileName ||
                          "Seleccionar fichero .lrc"}
                      </Text>
                      <Text style={styles.lyricsFileHint}>
                        LRC sincronizado · máximo 512 KB
                      </Text>
                    </View>
                  </Pressable>
                </>
              ) : null}

              <View style={styles.albumEditorActions}>
                <Pressable
                  onPress={closeAlbumEditor}
                  disabled={savingAlbum}
                  style={styles.albumCancelButton}
                >
                  <Text style={styles.albumCancelText}>Cancelar</Text>
                </Pressable>
                <Pressable
                  onPress={handleSaveAlbum}
                  disabled={savingAlbum || !albumTitle.trim()}
                  style={[
                    styles.albumSaveButton,
                    (savingAlbum || !albumTitle.trim()) &&
                      styles.albumSaveButtonDisabled,
                  ]}
                >
                  <Text style={styles.albumSaveText}>
                    {savingAlbum ? "Guardando…" : "Guardar"}
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>

        <Modal
          visible={Boolean(expandedImageUri)}
          transparent
          animationType="fade"
          onRequestClose={() => setExpandedImageUri(null)}
        >
          <View style={styles.imageModalBackdrop}>
            <Pressable
              style={styles.imageModalClose}
              onPress={() => setExpandedImageUri(null)}
              accessibilityRole="button"
              accessibilityLabel={
                language === "en" ? "Close image" : "Cerrar imagen"
              }
            >
              <Ionicons name="close" size={30} color="#ffffff" />
            </Pressable>
            <Pressable
              style={styles.imageModalContent}
              onPress={() => setExpandedImageUri(null)}
            >
              {expandedImageUri ? (
                <Image
                  source={{ uri: expandedImageUri }}
                  style={styles.expandedImage}
                  resizeMode="contain"
                />
              ) : null}
            </Pressable>
          </View>
        </Modal>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#2AABEE" },
  screen: { flex: 1, backgroundColor: "#DCE8F1" },
  header: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 11,
    backgroundColor: "#2AABEE",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(255,255,255,0.24)",
  },
  titleRow: { flexDirection: "row", alignItems: "center" },
  iconBox: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.18)",
    marginRight: 12,
  },
  titleBlock: { flex: 1 },
  title: { fontSize: 21, lineHeight: 26, fontWeight: "800", color: "#FFFFFF" },
  profileBadges: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    marginTop: 5,
  },
  profileBadge: {
    minHeight: 29,
    maxWidth: "48%",
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.48)",
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.88)",
  },
  profileBadgeText: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: "700",
    color: "#1679a6",
  },
  roomsBar: {
    backgroundColor: "#fff",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#d1d5db",
  },
  roomsContent: { paddingHorizontal: 12, paddingVertical: 9, gap: 8 },
  profileModalBackdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
    backgroundColor: "rgba(15,23,42,0.45)",
  },
  profileModalCard: {
    width: 390,
    maxWidth: "100%",
    padding: 18,
    borderRadius: 16,
    backgroundColor: "#fff",
  },
  profileModalTitle: {
    marginBottom: 12,
    fontSize: 18,
    fontWeight: "800",
    color: "#17202a",
  },
  roomsPickerCancel: { alignSelf: "flex-end", padding: 10, marginTop: 6 },
  roomsPickerCard: {
    width: 390,
    maxWidth: "100%",
    maxHeight: "80%",
    padding: 18,
    borderRadius: 16,
    backgroundColor: "#fff",
  },
  roomsPickerList: { flexGrow: 0, maxHeight: 420 },
  createRoomButton: {
    minHeight: 42,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    marginTop: 10,
    borderRadius: 10,
    backgroundColor: "#eaf5fb",
  },
  createRoomButtonText: { fontSize: 14, fontWeight: "800", color: "#1679a6" },
  roomsPickerEmpty: {
    paddingVertical: 22,
    fontSize: 13,
    textAlign: "center",
    color: "#64748b",
  },
  roomsPagination: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#e2e8f0",
  },
  roomsPaginationButton: { paddingVertical: 8, paddingHorizontal: 10 },
  roomsPaginationDisabled: { opacity: 0.4 },
  roomsPaginationText: { fontSize: 12, fontWeight: "700", color: "#1679a6" },
  roomsPaginationStatus: { fontSize: 12, fontWeight: "700", color: "#64748b" },
  roomsPickerRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#e2e8f0",
  },
  roomsPickerSelect: {
    minHeight: 44,
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  roomsPickerItemActive: {
    backgroundColor: "#eaf5fb",
  },
  roomCountBadge: {
    minWidth: 24,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
    borderRadius: 11,
    backgroundColor: "#eef2f7",
  },
  roomCountText: { fontSize: 11, fontWeight: "800", color: "#64748b" },
  roomDeleteButton: {
    width: 36,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
  },
  roomsPickerLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: "700",
    color: "#475569",
  },
  roomsPickerLabelActive: { color: "#1679a6" },
  profileModalInput: {
    height: 42,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    color: "#17202a",
    backgroundColor: "#f8fafc",
  },
  profileModalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 16,
  },
  profileModalCancel: {
    height: 38,
    justifyContent: "center",
    paddingHorizontal: 13,
    borderRadius: 10,
    backgroundColor: "#f1f5f9",
  },
  profileModalCancelText: { fontSize: 13, fontWeight: "700", color: "#475569" },
  profileModalSave: {
    height: 38,
    justifyContent: "center",
    paddingHorizontal: 13,
    borderRadius: 10,
    backgroundColor: "#2563eb",
  },
  profileModalSaveDisabled: { opacity: 0.45 },
  profileModalSaveText: { fontSize: 13, fontWeight: "700", color: "#fff" },
  roomButton: {
    height: 38,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
    borderRadius: 7,
  },
  roomButtonActive: { backgroundColor: "#2AABEE", borderColor: "#2AABEE" },
  roomText: { fontSize: 14, fontWeight: "700", color: "#475569" },
  roomTextActive: { color: "#fff" },
  computerModeBar: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#cbd5e1",
    backgroundColor: "#fff",
  },
  computerModeButton: {
    flex: 1,
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
  },
  computerModeButtonActive: {
    borderColor: "#2563eb",
    backgroundColor: "#2AABEE",
  },
  computerModeText: { fontSize: 12, fontWeight: "800", color: "#475569" },
  computerModeTextActive: { color: "#fff" },
  libraryRoot: { flex: 1, backgroundColor: "#f1f5f9" },
  librarySearchRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 12,
    marginTop: 10,
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#fff",
  },
  librarySearchInput: {
    flex: 1,
    minHeight: 42,
    paddingVertical: 8,
    fontSize: 14,
    color: "#111827",
  },
  searchClear: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
  },
  libraryFolders: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 7,
  },
  libraryFolderChip: {
    minHeight: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#fff",
  },
  libraryFolderChipActive: {
    borderColor: "#2563eb",
    backgroundColor: "#2563eb",
  },
  libraryFolderText: { fontSize: 11, fontWeight: "800", color: "#475569" },
  libraryFolderTextActive: { color: "#fff" },
  libraryList: { flex: 1 },
  libraryListContent: { paddingHorizontal: 12, paddingBottom: 14 },
  libraryListEmpty: { flexGrow: 1, justifyContent: "center" },
  libraryLinkCard: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    marginBottom: 12,
    padding: 8,
    borderWidth: 1,
    borderColor: "#dbe3ef",
    backgroundColor: "#fff",
  },
  libraryLinkMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingTop: 7,
  },
  libraryLinkFolderLabel: {
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 7,
    paddingVertical: 5,
    backgroundColor: "#f1f5f9",
  },
  libraryLinkFolderText: {
    maxWidth: 120,
    fontSize: 10,
    fontWeight: "800",
    color: "#475569",
  },
  libraryLinkAuthor: {
    flex: 1,
    minWidth: 0,
    fontSize: 10,
    color: "#64748b",
  },
  libraryActionButton: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  folderModalBackdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
  },
  folderModalCard: {
    width: 360,
    maxWidth: "100%",
    maxHeight: "78%",
    padding: 14,
    backgroundColor: "#fff",
  },
  folderModalTitle: {
    marginBottom: 10,
    fontSize: 17,
    fontWeight: "900",
    color: "#111827",
  },
  folderModalList: { flexGrow: 0 },
  folderModalItem: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#e2e8f0",
  },
  folderModalItemText: { fontSize: 14, fontWeight: "700", color: "#334155" },
  list: { flex: 1 },
  listContent: { paddingHorizontal: 12, paddingVertical: 12 },
  historyError: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#fff7ed",
  },
  historyErrorText: { flex: 1, color: "#9a3412" },
  historyRetry: { color: "#1d4ed8", fontWeight: "700" },
  listEmpty: { flexGrow: 1, justifyContent: "center" },
  empty: { alignItems: "center", paddingHorizontal: 28 },
  emptyTitle: {
    marginTop: 12,
    fontSize: 19,
    fontWeight: "800",
    color: "#374151",
    textAlign: "center",
  },
  emptyText: {
    marginTop: 6,
    fontSize: 15,
    lineHeight: 22,
    color: "#6b7280",
    textAlign: "center",
  },
  messageRow: { alignItems: "flex-start", marginBottom: 8 },
  messageRowMine: { alignItems: "flex-end" },
  dateSeparatorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 4,
    marginBottom: 12,
  },
  dateSeparatorLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#cbd5e1",
  },
  dateSeparatorText: {
    fontSize: 11,
    fontWeight: "800",
    color: "#64748b",
    textTransform: "capitalize",
  },
  bubble: {
    maxWidth: "86%",
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: "#bfdbfe",
    backgroundColor: "#dbeafe",
  },
  bubbleMine: { backgroundColor: "#fff", borderColor: "#e5e7eb" },
  youtubePost: { borderRadius: 10, padding: 8, backgroundColor: "#fff", borderColor: "#c9daec", gap: 5 },
  youtubeLinkActions: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  youtubeLinkAction: {
    minHeight: 36, maxWidth: "100%", flexDirection: "row", alignItems: "center",
    gap: 6, paddingHorizontal: 9, backgroundColor: "#edf4ff", borderRadius: 6,
  },
  youtubeMessageLink: { color: "#1d4ed8", fontSize: 13, fontWeight: "700", flexShrink: 1 },
  bubbleYouTube: {
    paddingHorizontal: 0,
    paddingVertical: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
  },
  bubbleDeletedAdmin: {
    opacity: 0.72,
    borderStyle: "dashed",
    borderColor: "#d97706",
    backgroundColor: "#fffbeb",
  },
  deletedAdminNotice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginBottom: 6,
  },
  deletedAdminNoticeText: {
    flexShrink: 1,
    fontSize: 10,
    fontWeight: "700",
    color: "#92400e",
  },
  messageHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 4,
  },
  expiryCountdown: { color: "#475569", fontSize: 11, marginBottom: 4 },
  messageHeaderActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  deleteMessageButton: {
    width: 27,
    height: 27,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
  },
  deleteMessageButtonPressed: {
    backgroundColor: "#fee2e2",
  },
  deleteMessageButtonDisabled: {
    opacity: 0.4,
  },
  username: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: "800",
    color: "#2563eb",
  },
  time: { fontSize: 10, color: "#6b7280" },
  messageText: { fontSize: 15, lineHeight: 20, color: "#111827" },
  messageTextAfterImage: { marginTop: 7 },
  messageImagesPanel: {
    width: 220,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
  },
  messageImageSingle: {
    width: 220,
    height: 220,
    backgroundColor: "#e5e7eb",
  },
  messageImage: { width: 108, height: 108, backgroundColor: "#e5e7eb" },
  messageImageFill: { width: "100%", height: "100%" },
  mediaRoomMessages: { width: "100%", maxWidth: 1120, alignSelf: "center" },
  mediaRoomActions: {
    paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "#eaf3f8",
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#c5d8e6",
  },
  musicRoomShare: {
    minHeight: 40, alignSelf: "flex-start", flexDirection: "row", alignItems: "center",
    gap: 8, paddingHorizontal: 12, borderWidth: 1, borderColor: "#bfd5ed", borderRadius: 8, backgroundColor: "#fff",
  },
  sharedPlaylistBubble: { width: 460, borderRadius: 10 },
  sharedPlaylistCard: {
    marginTop: 4, padding: 12, gap: 10, borderWidth: 1,
    borderColor: "#c9daec", backgroundColor: "#f8fbff", borderRadius: 8,
  },
  sharedPlaylistSummary: { flexDirection: "row", alignItems: "center", gap: 10 },
  sharedPlaylistIcon: {
    width: 40, height: 40, borderRadius: 8, backgroundColor: "#e0edff",
    alignItems: "center", justifyContent: "center",
  },
  sharedPlaylistCopy: { flex: 1, minWidth: 0 },
  sharedPlaylistTitle: { color: "#0f172a", fontSize: 15, fontWeight: "700" },
  sharedPlaylistDetails: { color: "#475569", fontSize: 13, marginTop: 3 },
  sharedPlaylistImport: {
    minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingHorizontal: 8, gap: 8, borderRadius: 6, backgroundColor: "#e0edff",
  },
  sharedPlaylistPressed: { opacity: 0.72 },
  sharedPlaylistActionText: { color: "#1d4ed8", fontWeight: "700", flexShrink: 1 },
  sharePickerBackdrop: {
    flex: 1, justifyContent: "center", alignItems: "center", padding: 16, backgroundColor: "#0f172a88",
  },
  sharePickerPanel: {
    width: "100%", maxWidth: 560, maxHeight: "85%", padding: 16, gap: 12, borderRadius: 0, backgroundColor: "#fff",
  },
  sharePickerTitle: { fontSize: 19, fontWeight: "700", color: "#0f172a" },
  sharePickerList: { flexShrink: 1 },
  sharePreview: { width: 56, height: 56, flexShrink: 0, overflow: "hidden", borderRadius: 0, backgroundColor: "#f1f5f9", alignItems: "center", justifyContent: "center" },
  sharePreviewImage: { width: "100%", height: "100%", borderRadius: 0 },
  sharePickerCopy: { flex: 1, minWidth: 0 },
  sharePickerRow: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 0, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#e2e8f0" },
  sharePickerName: { color: "#0f172a", fontWeight: "700" },
  sharePickerDetails: { color: "#475569", marginTop: 3 },
  sharePickerClose: { borderRadius: 0, alignSelf: "flex-end", padding: 10 },
  sharePickerCloseText: { color: "#1d4ed8", fontWeight: "700" },
  createPlaylistButton: {
    minHeight: 40, alignSelf: "flex-start", flexDirection: "row", alignItems: "center",
    gap: 8, paddingHorizontal: 12, borderRadius: 8, backgroundColor: "#b91c1c",
  },
  createPlaylistButtonText: { fontWeight: "700", color: "#fff" },
  playlistCreatorBackdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
    backgroundColor: "rgba(15, 23, 42, 0.58)",
  },
  playlistCreatorCard: {
    width: 560,
    maxWidth: "100%",
    maxHeight: "88%",
    padding: 16,
    borderWidth: 1,
    borderColor: "#d1d5db",
    backgroundColor: "#fff",
  },
  playlistCreatorHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 12,
  },
  playlistCreatorTitleBlock: { flex: 1, minWidth: 0 },
  playlistCreatorTitle: { fontSize: 18, fontWeight: "900", color: "#111827" },
  playlistCreatorSubtitle: {
    marginTop: 3,
    fontSize: 11,
    lineHeight: 15,
    color: "#64748b",
  },
  playlistCreatorClose: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
  },
  playlistFieldLabel: {
    marginBottom: 5,
    fontSize: 12,
    fontWeight: "800",
    color: "#334155",
  },
  playlistTitleInput: {
    minHeight: 42,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#fff",
    fontSize: 13,
    color: "#111827",
  },
  playlistTransferRow: {
    flexDirection: "row",
    gap: 7,
    marginTop: 8,
  },
  playlistTransferButton: {
    minHeight: 34,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: "#bfdbfe",
    backgroundColor: "#eff6ff",
  },
  playlistTransferButtonDisabled: { opacity: 0.4 },
  playlistTransferText: { fontSize: 10, fontWeight: "800", color: "#2563eb" },
  playlistTracksScroll: { flexGrow: 0, marginTop: 10 },
  playlistTrackEditor: {
    marginBottom: 9,
    padding: 9,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    backgroundColor: "#f8fafc",
  },
  playlistTrackHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 6,
  },
  playlistTrackNumber: {
    flex: 1,
    fontSize: 10,
    fontWeight: "900",
    color: "#dc2626",
    textTransform: "uppercase",
  },
  playlistTrackRemove: {
    width: 30,
    height: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  playlistKindRow: { flexDirection: "row", gap: 6, marginBottom: 2 },
  playlistKindButton: {
    minHeight: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#fff",
  },
  playlistKindButtonActive: {
    borderColor: "#dc2626",
    backgroundColor: "#dc2626",
  },
  playlistKindText: { fontSize: 10, fontWeight: "800", color: "#475569" },
  playlistKindTextActive: { color: "#fff" },
  playlistTrackInput: {
    minHeight: 38,
    marginTop: 5,
    paddingHorizontal: 9,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#fff",
    fontSize: 12,
    color: "#111827",
  },
  playlistLyricsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 7,
  },
  playlistLyricsButton: {
    flex: 1,
    minWidth: 0,
    minHeight: 42,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 9,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "#93c5fd",
    backgroundColor: "#eff6ff",
  },
  playlistLyricsTextBlock: { flex: 1, minWidth: 0 },
  playlistLyricsTitle: { fontSize: 11, fontWeight: "800", color: "#1d4ed8" },
  playlistLyricsHint: { marginTop: 1, fontSize: 9, color: "#64748b" },
  playlistLyricsRemove: {
    width: 32,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
  },
  addMovementButton: {
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "#2563eb",
    backgroundColor: "#eff6ff",
  },
  addMovementText: { fontSize: 11, fontWeight: "800", color: "#2563eb" },
  playlistCreatorActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 13,
  },
  albumEditorBackdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 18,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
  },
  albumEditorCard: {
    width: 360,
    maxWidth: "100%",
    padding: 16,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#d1d5db",
  },
  albumEditorHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 14,
  },
  albumEditorTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: "800",
    color: "#111827",
  },
  albumEditorClose: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  albumCoverButton: {
    width: 144,
    height: 144,
    alignSelf: "center",
    marginBottom: 14,
  },
  albumCoverPreview: { width: 144, height: 144, backgroundColor: "#e5e7eb" },
  albumCoverPlaceholder: {
    width: 144,
    height: 144,
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "#94a3b8",
    backgroundColor: "#f8fafc",
  },
  albumCoverPlaceholderText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#64748b",
  },
  youtubePlaylistPlaceholderIcon: {
    width: 70,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: "#ef2027",
  },
  albumFieldLabel: {
    marginBottom: 5,
    fontSize: 12,
    fontWeight: "700",
    color: "#374151",
  },
  albumTitleInput: {
    minHeight: 44,
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#fff",
    fontSize: 14,
    color: "#111827",
  },
  albumFieldLabelLyrics: {
    marginTop: 13,
    marginBottom: 5,
    fontSize: 12,
    fontWeight: "700",
    color: "#374151",
  },
  lyricsFileButton: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
  },
  lyricsFileText: { flex: 1, minWidth: 0 },
  lyricsFileName: { fontSize: 12, fontWeight: "700", color: "#1e40af" },
  lyricsFileHint: { marginTop: 2, fontSize: 10, color: "#64748b" },
  albumEditorActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 16,
  },
  albumCancelButton: {
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: "#cbd5e1",
  },
  albumCancelText: { fontSize: 13, fontWeight: "700", color: "#475569" },
  albumSaveButton: {
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: 16,
    backgroundColor: "#2563eb",
  },
  albumSaveButtonDisabled: { opacity: 0.45 },
  albumSaveText: { fontSize: 13, fontWeight: "800", color: "#fff" },
  imageModalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.94)",
  },
  imageModalContent: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  expandedImage: { width: "100%", height: "100%" },
  imageModalClose: {
    position: "absolute",
    top: Platform.OS === "ios" ? 54 : 18,
    right: 18,
    zIndex: 2,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  imagePreviewPanel: {
    minHeight: 88,
    paddingVertical: 8,
    backgroundColor: "#fff",
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#d1d5db",
  },
  imagePreviewContent: {
    paddingHorizontal: 10,
    paddingRight: 4,
    gap: 9,
  },
  imagePreviewItem: {
    width: 72,
    height: 72,
  },
  imagePreview: { width: 72, height: 72, backgroundColor: "#e5e7eb" },
  removeImageButton: {
    position: "absolute",
    top: -5,
    right: -5,
    width: 23,
    height: 23,
    borderRadius: 12,
    backgroundColor: "#ef4444",
    alignItems: "center",
    justifyContent: "center",
  },
  imagesCounter: {
    paddingHorizontal: 10,
    fontSize: 11,
    color: "#6b7280",
  },
  composer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 48,
    paddingHorizontal: 10,
    paddingVertical: 2,
    backgroundColor: "#dce8f1",
  },
  composerFrame: {
    backgroundColor: "#dce8f1",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(148,163,184,0.42)",
  },
  imageButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  attachmentDisabled: { opacity: 0.45 },
  attachmentPressed: { backgroundColor: "#dbeafe" },
  composerInputShell: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    height: 36,
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(148,163,184,0.55)",
    backgroundColor: "rgba(255,255,255,0.82)",
  },
  messageInput: {
    flex: 1,
    minWidth: 0,
    height: 34,
    lineHeight: 20,
    paddingHorizontal: 13,
    paddingVertical: 6,
    fontSize: 15,
    color: "#17202A",
    textAlignVertical: "center",
    ...Platform.select({ web: { outlineStyle: "none" }, default: {} }),
  },
  composerTools: {
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 6,
    gap: 0,
  },
  composerToolButton: {
    width: 32,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  composerToolDivider: {
    display: "none",
  },
  sendButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  sendButtonDisabled: { opacity: 1 },
  sendButtonPressed: { opacity: 0.8 },
  footer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: 0,
    paddingBottom: 2,
    minHeight: 16,
    backgroundColor: "#dce8f1",
  },
  counter: { fontSize: 12, color: "#8295a7" },
  footerText: { fontSize: 12, color: "#8295a7" },
});
