import React, { useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  Image,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { I18nText as Text } from "@/src/i18n";
import { usePlayback } from "@/src/components/playback/PlaybackProvider";

// Altura compacta fija: una línea por texto y fila de acciones al pie.
const CARD_WIDTH = 560;
const CARD_HEIGHT = 90;
const VIDEO_THUMBNAIL_WIDTH = 160;
const YOUTUBE_VIDEO_THUMBNAIL =
  /^https:\/\/(?:(?:[\w-]+\.)?ytimg\.com|img\.youtube\.com)\/vi(?:_webp)?\//i;

const COVER_FIT_MODES = [
  { id: "original", label: "Imagen completa" },
  { id: "fill", label: "Rellenar recuadro" },
  { id: "square", label: "Carátula cuadrada" },
];

function normalizeCoverFit(value) {
  return COVER_FIT_MODES.some((mode) => mode.id === value) ? value : "square";
}
function coverFitPreferenceKey(playlist) {
  const id = playlist?.id || playlist?._id;
  if (!id) return null;
  const owner = playlist?.localOwnerId || "local";
  return `shopp:playlist-cover-fit:v1:${encodeURIComponent(String(owner))}:${encodeURIComponent(String(id))}`;
}

// La portada siempre mantiene su proporción; cuadrada recorta el centro
// de las miniaturas horizontales sin modificar el archivo original.
function getCoverFitSettings(mode, defaultResizeMode, side) {
  const fit = normalizeCoverFit(mode);
  if (fit === "square") {
    return {
      resizeMode: "cover",
      layout: { width: side, height: side, flexShrink: 0 },
    };
  }
  return {
    resizeMode: fit === "fill" ? "cover" : defaultResizeMode,
    layout: null,
  };
}

function splitAuthorAndSingle(value) {
  const text = String(value || "").trim();
  if (!text) return { author: "", single: "" };
  const match = text.match(/^(.+?)\s+(?:-|–|—)\s+(.+)$/);
  return match
    ? { author: match[1].trim(), single: match[2].trim() }
    : { author: "", single: text };
}

export default function CustomYouTubePlaylistCard({
  playlist,
  userName,
  dateLabel,
  canDelete,
  canEdit,
  deleting,
  onDelete,
  onEdit,
  onExport,
  onCreateCard,
  shareable = false,
  onToggleShareable,
  showShareControl = false,
  shareDescription,
  isTutorial = false,
  isNews = false,
  isClassical = false,
  onOpenCatalog,
  worksCount = 0,
  squareArtwork = false,
  showItemCount = false,
  exportLabel = "Exportar JSON",
  referenceLayout = false,
  compactCollection = false,
  style,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [coverFitMenuOpen, setCoverFitMenuOpen] = useState(false);
  const fitKey =
    referenceLayout && !isTutorial && !isNews
      ? coverFitPreferenceKey(playlist)
      : null;
  const [coverFitPreference, setCoverFitPreference] = useState({
    key: null,
    mode: "original",
    touched: false,
  });

  const coverFit = fitKey
    ? coverFitPreference.key === fitKey
      ? normalizeCoverFit(coverFitPreference.mode)
      : "square"
    : "original";

  useEffect(() => {
    let current = true;
    if (fitKey) {
      AsyncStorage.getItem(fitKey).then(
        (saved) => {
          if (!current) return;
          setCoverFitPreference((previous) =>
            previous.key === fitKey && previous.touched
              ? previous
              : { key: fitKey, mode: normalizeCoverFit(saved), touched: false },
          );
        },
        (error) =>
          console.warn(
            "[PlaylistCard] No se pudo recuperar el ajuste de carátula",
            error,
          ),
      );
    }
    return () => {
      current = false;
    };
  }, [fitKey]);
  const chooseCoverFit = (mode) => {
    if (!fitKey) return;
    const value = normalizeCoverFit(mode);
    setCoverFitPreference({ key: fitKey, mode: value, touched: true });
    setCoverFitMenuOpen(false);
    setMenuOpen(false);
    AsyncStorage.setItem(fitKey, value).catch((error) =>
      console.warn(
        "[PlaylistCard] No se pudo guardar el ajuste de carátula",
        error,
      ),
    );
  };
  const { width: viewportWidth } = useWindowDimensions();
  const compactCard = viewportWidth < 520;
  const coverWidth = viewportWidth < 375 ? 112 : 136;
  const playback = usePlayback();
  const displayName =
    String(playlist?.title || "").trim() || userName || "Mi playlist";
  const showShareCheckbox = showShareControl || Boolean(onToggleShareable);
  const shareDisabled = deleting || !onToggleShareable;
  const tracks = Array.isArray(playlist?.tracks) ? playlist.tracks : [];
  const activeTrack = tracks[0];
  const parsedTrack = splitAuthorAndSingle(activeTrack?.title || "");
  const parsedPlaylist = splitAuthorAndSingle(playlist?.title || "");
  const author = String(
    playlist?.author ||
      playlist?.artist ||
      playlist?.composer ||
      activeTrack?.author ||
      activeTrack?.artist ||
      parsedTrack.author ||
      parsedPlaylist.author ||
      "",
  );
  const single = String(
    playlist?.single ||
      activeTrack?.single ||
      parsedTrack.single ||
      parsedPlaylist.single ||
      activeTrack?.title ||
      playlist?.title ||
      "",
  );
  const composer = String(playlist?.composer || "").trim();
  const performer = [
    playlist?.performer,
    playlist?.conductor,
    playlist?.orchestra,
  ]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index)
    .join(" · ");
  const rawClassicalTitle = String(playlist?.title || "").trim();
  const composerNames = [
    composer,
    composer.split(/\s+/).filter(Boolean).slice(-1)[0],
  ].filter(Boolean);
  const titlePrefix = composerNames.find(
    (name) =>
      rawClassicalTitle
        .toLocaleLowerCase()
        .startsWith(`${name.toLocaleLowerCase()} —`) ||
      rawClassicalTitle
        .toLocaleLowerCase()
        .startsWith(`${name.toLocaleLowerCase()} -`) ||
      rawClassicalTitle
        .toLocaleLowerCase()
        .startsWith(`${name.toLocaleLowerCase()} –`),
  );
  const classicalTitle = titlePrefix
    ? rawClassicalTitle
        .slice(titlePrefix.length)
        .replace(/^\s*[-–—:]\s*/, "")
        .trim()
    : rawClassicalTitle;
  if (!activeTrack) return null;
  const artworkUri = isClassical
    ? playlist?.artworkUrl ||
      playlist?.coverImage ||
      playlist?.imageUrl ||
      activeTrack.artworkUrl
    : activeTrack.artworkUrl;
  const thumbnailUri = activeTrack.videoId
    ? `https://i.ytimg.com/vi/${activeTrack.videoId}/mqdefault.jpg`
    : "";
  const coverUri =
    /^(https:\/\/[^\s]+|data:image\/(?:jpeg|png|webp);base64,)/i.test(
      artworkUri || "",
    )
      ? artworkUri
      : thumbnailUri;
  const wideThumbnail = squareArtwork && YOUTUBE_VIDEO_THUMBNAIL.test(coverUri);
  const coverSide = isClassical ? 128 : compactCard ? 100 : CARD_HEIGHT;
  const referenceHeight = isClassical ? 128 : compactCard ? 104 : 90;
  const referenceCover = {
    width: isClassical ? 150 : 160,
    maxWidth: compactCard ? "34%" : "42%",
    height: referenceHeight,
    flexShrink: 0,
  };
  const coverLayout = compactCollection
    ? styles.collectionCover
    : referenceLayout
      ? referenceCover
      : squareArtwork
        ? [
            { width: coverSide, height: coverSide, flexShrink: 0 },
            wideThumbnail && {
              width: Math.round((coverSide * 16) / 9),
              maxWidth: "42%",
            },
          ]
        : [
            compactCard && styles.coverPhone,
            compactCard && { width: coverWidth },
            isClassical && styles.classicalCover,
          ];
  const defaultResizeMode =
    squareArtwork && !wideThumbnail && !referenceLayout ? "cover" : "contain";
  const fitSettings = getCoverFitSettings(
    coverFit,
    defaultResizeMode,
    compactCollection ? 80 : referenceHeight,
  );
  return (
    <View
      style={[
        styles.card,
        isNews && styles.newsCard,
        isClassical && styles.classicalCard,
        style,
      ]}
    >
      <Pressable
        onPress={() => playback.open(playlist, { isTutorial })}
        style={[
          styles.summary,
          compactCard && styles.summaryPhone,
          isClassical && styles.classicalSummary,
          referenceLayout && { height: referenceHeight },
          compactCollection && styles.collectionSummary,
        ]}
      >
        {coverUri ? (
          <Image
            source={{ uri: coverUri }}
            style={[styles.cover, coverLayout, fitSettings.layout]}
            resizeMode={fitSettings.resizeMode}
          />
        ) : (
          <View style={[styles.coverFallback, coverLayout]}>
            <Ionicons name="albums" size={36} color="#fff" />
          </View>
        )}
        <View
          style={[
            styles.summaryText,
            compactCard && styles.summaryTextPhone,
            isClassical && styles.classicalText,
            referenceLayout && { height: referenceHeight },
            compactCollection && styles.collectionText,
          ]}
        >
          <View style={styles.metaRow}>
            <Text style={styles.user} numberOfLines={1} ellipsizeMode="tail">
              {isClassical
                ? composer || "Compositor no especificado"
                : displayName}
            </Text>
            {canEdit ||
            canDelete ||
            onExport ||
            onCreateCard ||
            onOpenCatalog ||
            (fitKey && coverUri) ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Opciones de ${playlist.title}`}
                accessibilityState={{ expanded: menuOpen }}
                onPress={(event) => {
                  event.stopPropagation();
                  setCoverFitMenuOpen(false);
                  setMenuOpen((open) => !open);
                }}
                disabled={deleting}
                style={styles.menuButton}
                hitSlop={7}
              >
                <Ionicons name="ellipsis-vertical" size={19} color="#475569" />
              </Pressable>
            ) : null}
          </View>
          {isClassical ? (
            <>
              <Text
                style={styles.classicalWork}
                numberOfLines={2}
                ellipsizeMode="tail"
              >
                {classicalTitle}
              </Text>
              <Text
                style={styles.classicalPerformer}
                numberOfLines={showItemCount ? 1 : 2}
                ellipsizeMode="tail"
              >
                {performer || "Intérprete no especificado"}
              </Text>
            </>
          ) : (
            <>
              {author ? (
                <Text
                  style={styles.author}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {author}
                </Text>
              ) : null}
              <Text
                style={styles.title}
                numberOfLines={compactCollection ? 2 : 1}
                ellipsizeMode="tail"
              >
                {single}
              </Text>
            </>
          )}
          {showShareCheckbox ? (
            <View
              style={[
                styles.shareRow,
                compactCollection && styles.collectionShareRow,
              ]}
            >
              <Text style={styles.itemCount}>
                {tracks.length}{" "}
                {isClassical
                  ? tracks.length === 1
                    ? "movimiento"
                    : "movimientos"
                  : tracks.length === 1
                    ? "item"
                    : "items"}
              </Text>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel={`Compartir ${displayName}`}
                accessibilityHint={shareDescription}
                accessibilityState={{
                  checked: shareable,
                  disabled: shareDisabled,
                }}
                disabled={shareDisabled}
                onPress={(event) => {
                  event.stopPropagation();
                  onToggleShareable?.(!shareable);
                }}
                style={[
                  styles.shareControl,
                  compactCollection && styles.collectionShareControl,
                  shareDisabled && styles.shareControlDisabled,
                ]}
                hitSlop={6}
              >
                <Ionicons
                  name={shareable ? "checkbox" : "square-outline"}
                  size={19}
                  color={shareable ? "#2563eb" : "#64748b"}
                />
                <Text style={styles.shareLabel}>Compartir</Text>
                {!onToggleShareable ? (
                  <Ionicons
                    name="lock-closed-outline"
                    size={13}
                    color="#64748b"
                  />
                ) : null}
              </Pressable>
            </View>
          ) : null}
          {showItemCount && !showShareCheckbox ? (
            <Text style={[styles.itemCount, styles.standaloneItemCount]}>
              {tracks.length === 1
                ? "1 elemento"
                : `${tracks.length} elementos`}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {menuOpen ? (
        <View style={styles.menu}>
          {canEdit ? (
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.menuItem,
                pressed && styles.menuItemPressed,
              ]}
              onPress={() => {
                setMenuOpen(false);
                onEdit?.();
              }}
            >
              <Ionicons name="create-outline" size={18} color="#1d4ed8" />
              <Text style={styles.menuText}>
                {isNews
                  ? "Editar"
                  : isTutorial
                    ? "Editar tutorial"
                    : "Editar lista"}
              </Text>
            </Pressable>
          ) : null}
          {isClassical && onOpenCatalog ? (
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.menuItem,
                pressed && styles.menuItemPressed,
              ]}
              onPress={() => {
                setMenuOpen(false);
                onOpenCatalog();
              }}
            >
              <Ionicons name="library-outline" size={18} color="#1d4ed8" />
              <Text style={styles.menuText}>
                Gestionar catálogo ({worksCount})
              </Text>
            </Pressable>
          ) : null}
          {onExport ? (
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.menuItem,
                pressed && styles.menuItemPressed,
              ]}
              onPress={() => {
                setMenuOpen(false);
                onExport();
              }}
            >
              <Ionicons name="share-outline" size={18} color="#1d4ed8" />
              <Text style={styles.menuText}>{exportLabel}</Text>
            </Pressable>
          ) : null}
          {onCreateCard ? (
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.menuItem,
                pressed && styles.menuItemPressed,
              ]}
              onPress={() => {
                setMenuOpen(false);
                onCreateCard();
              }}
            >
              <Ionicons name="print-outline" size={18} color="#1d4ed8" />
              <Text style={styles.menuText}>Crear tarjeta</Text>
            </Pressable>
          ) : null}
          {fitKey && coverUri ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: coverFitMenuOpen }}
              style={({ pressed }) => [
                styles.menuItem,
                pressed && styles.menuItemPressed,
              ]}
              onPress={() => setCoverFitMenuOpen((open) => !open)}
            >
              <Ionicons name="image-outline" size={18} color="#1d4ed8" />
              <Text style={styles.menuText}>Ajustar carátula</Text>
              <Ionicons
                name={coverFitMenuOpen ? "chevron-up" : "chevron-down"}
                size={15}
                color="#1d4ed8"
              />
            </Pressable>
          ) : null}
          {fitKey && coverUri && coverFitMenuOpen ? (
            <View style={styles.fitOptions}>
              {COVER_FIT_MODES.map((option) => (
                <Pressable
                  key={option.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: coverFit === option.id }}
                  onPress={() => chooseCoverFit(option.id)}
                  style={[
                    styles.menuItem,
                    coverFit === option.id && styles.fitOptionSelected,
                  ]}
                >
                  <Ionicons
                    name={
                      coverFit === option.id
                        ? "radio-button-on"
                        : "radio-button-off"
                    }
                    size={17}
                    color="#2563eb"
                  />
                  <Text style={styles.menuText}>{option.label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {canDelete ? (
            <Pressable
              accessibilityRole="button"
              disabled={deleting}
              style={({ pressed }) => [
                styles.menuItem,
                styles.deleteItem,
                pressed && styles.deleteItemPressed,
                deleting && styles.menuItemDisabled,
              ]}
              onPress={() => {
                setMenuOpen(false);
                onDelete?.();
              }}
            >
              <Ionicons name="trash-outline" size={18} color="#b91c1c" />
              <Text style={[styles.menuText, styles.deleteText]}>Borrar</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: 440,
    maxWidth: "100%",
    borderWidth: 1,
    borderColor: "#d1d5db",
    backgroundColor: "#fff",
  },
  newsCard: { width: CARD_WIDTH },
  classicalCard: { width: 560 },
  collectionSummary: { height: "auto", minHeight: 80, alignItems: "center" },
  collectionCover: {
    width: 80,
    height: 80,
    alignSelf: "center",
    flexShrink: 0,
  },
  collectionText: {
    height: "auto",
    alignSelf: "stretch",
    paddingTop: 4,
    paddingBottom: 0,
  },
  collectionShareRow: {
    height: "auto",
    minHeight: 44,
    flexWrap: "wrap",
    columnGap: 8,
    rowGap: 0,
  },
  collectionShareControl: { minHeight: 44 },
  classicalSummary: { height: 128, overflow: "hidden" },
  classicalCover: { height: 128, width: 150 },
  classicalText: {
    height: 128,
    paddingVertical: 6,
    justifyContent: "flex-start",
  },
  classicalWork: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "700",
    color: "#2563eb",
    flexShrink: 1,
  },
  classicalPerformer: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "600",
    color: "#334155",
    flexShrink: 1,
  },
  summaryPhone: { height: 100 },
  coverPhone: { height: 100 },
  summaryTextPhone: { height: 100, paddingHorizontal: 8, paddingVertical: 3 },
  summary: {
    height: CARD_HEIGHT,
    overflow: "hidden",
    flexDirection: "row",
    alignItems: "stretch",
  },
  cover: {
    width: VIDEO_THUMBNAIL_WIDTH,
    height: CARD_HEIGHT,
    alignSelf: "stretch",
    backgroundColor: "#111827",
  },
  coverFallback: {
    width: VIDEO_THUMBNAIL_WIDTH,
    height: CARD_HEIGHT,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#dc2626",
  },
  summaryText: {
    flex: 1,
    minWidth: 0,
    height: CARD_HEIGHT,
    overflow: "hidden",
    paddingHorizontal: 9,
    paddingTop: 1,
    paddingBottom: 2,
  },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 4, height: 27 },
  user: {
    flex: 1,
    minWidth: 0,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: "800",
    color: "#2563eb",
  },
  shareRow: {
    marginTop: "auto",
    paddingTop: 0,
    width: "100%",
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 10,
    height: 24,
    flexShrink: 0,
  },
  itemCount: {
    fontSize: 12,
    lineHeight: 16,
    color: "#64748b",
    fontWeight: "600",
  },
  standaloneItemCount: { marginTop: "auto", marginBottom: 3 },
  shareControl: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 5,
    minHeight: 24,
  },
  shareControlDisabled: { opacity: 0.65 },
  shareLabel: { fontSize: 12, color: "#334155", fontWeight: "600" },
  menuButton: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  menu: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-start",
    gap: 8,
    padding: 10,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
  },
  menuItem: {
    minHeight: 32,
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: "#bfdbfe",
    borderRadius: 0,
    backgroundColor: "#eff6ff",
  },
  fitOptions: {
    width: "100%",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
    paddingTop: 1,
  },
  fitOptionSelected: { borderColor: "#2563eb", backgroundColor: "#dbeafe" },
  menuItemPressed: { backgroundColor: "#dbeafe", borderColor: "#93c5fd" },
  deleteItem: { backgroundColor: "#fef2f2", borderColor: "#fca5a5" },
  deleteItemPressed: { backgroundColor: "#fee2e2", borderColor: "#f87171" },
  deleteText: { color: "#b91c1c" },
  menuItemDisabled: { opacity: 0.55 },
  menuText: {
    flexShrink: 1,
    fontSize: 13,
    color: "#1d4ed8",
    fontWeight: "700",
  },
  author: {
    marginTop: 0,
    flexShrink: 1,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: "700",
    color: "#334155",
  },
  title: {
    marginTop: 0,
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: "400",
    color: "#111827",
  },
});
