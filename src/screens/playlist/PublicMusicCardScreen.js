import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

// Reproductor público Shopp /?shoppCard=1: no requiere iniciar sesión.
// Las fichas Convex se leen por la función pública de Netlify; las antiguas
// pueden seguir usando manifiestos JSON de music-cards/.
const VIDEO_RE = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_RE = /^[A-Za-z0-9_-]{10,120}$/;
const LRC_PATH_RE = /^\/music-cards\/lyrics\/(?:shopp-[a-z0-9-]{5,63}\/\d{3}|[A-Za-z0-9_-]{1,110})\.lrc$/;
const PUBLIC_RE = /^[a-z0-9][a-z0-9-]{5,63}$/;
// Solo carátulas públicas HTTPS o rutas absolutas de la propia web.
function safeCoverUrl(raw) {
  const value = String(raw || "").trim();
  if (!value || value.length > 2048 || value.startsWith("//")) return "";
  if (/^\/(?!\/)[a-zA-Z0-9_./%-]+$/.test(value) && !value.split("/").includes("..")) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : "";
  } catch { return ""; }
}


function clean(value, max = 120) {
  return String(value ?? "").trim().slice(0, max);
}

export function parsePublicLrc(source) {
  const lines = [];
  for (const line of String(source || "").split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
    const text = line.replace(/\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g, "").trim();
    if (!text) continue;
    for (const match of stamps) {
      const fraction = match[3] ? Number(`0.${match[3]}`) : 0;
      lines.push({ seconds: Number(match[1]) * 60 + Number(match[2]) + fraction, text });
    }
  }
  return lines.sort((a, b) => a.seconds - b.seconds);
}

function normalizeTrack(track) {
  const videoId = clean(track?.videoId, 120);
  const playlistId = clean(track?.playlistId, 120);
  if (VIDEO_RE.test(videoId)) {
    return {
      videoId,
      title: clean(track?.title || "Vídeo de YouTube"),
      author: clean(track?.author, 100),
      lyricsUrl: LRC_PATH_RE.test(track?.lyricsUrl || "") ? track.lyricsUrl : "",
      lyricsText: typeof track?.lyrics === "string" ? track.lyrics.slice(0, 90000) : "",
      coverUrl: safeCoverUrl(track?.coverUrl),
    };
  }
  if (PLAYLIST_RE.test(playlistId)) {
    return {
      playlistId,
      title: clean(track?.title || "Playlist de YouTube"),
      author: clean(track?.author, 100),
      lyricsUrl: LRC_PATH_RE.test(track?.lyricsUrl || "") ? track.lyricsUrl : "",
      lyricsText: typeof track?.lyrics === "string" ? track.lyrics.slice(0, 90000) : "",
      coverUrl: safeCoverUrl(track?.coverUrl),
    };
  }
  return null;
}

function embeddedUrl(track, autoPlay = false) {
  if (track?.videoId) {
    return `https://www.youtube-nocookie.com/embed/${track.videoId}?playsinline=1&rel=0&enablejsapi=1${autoPlay ? "&autoplay=1" : ""}`;
  }
  if (track?.playlistId) {
    return `https://www.youtube-nocookie.com/embed/videoseries?list=${track.playlistId}&playsinline=1`;
  }
  return "";
}

function formatPlaybackTime(value) {
  if (!Number.isFinite(value) || value < 0) return "--:--";
  const seconds = Math.floor(value);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = String(seconds % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${remainder}` : `${minutes}:${remainder}`;
}

function youtubeUrl(track) {
  if (track?.videoId) return `https://www.youtube.com/watch?v=${track.videoId}`;
  if (track?.playlistId) return `https://www.youtube.com/playlist?list=${track.playlistId}`;
  return "";
}

function getCardQuery() {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search);
}

function isValidPublicManifest(manifest, publicId) {
  return manifest?.schema === "shopp-public-music-card" &&
    manifest?.version === 1 && manifest?.id === publicId &&
    Array.isArray(manifest.tracks);
}

export default function PublicMusicCardScreen() {
  const { width } = useWindowDimensions();
  const isWide = width >= 900;
  const isMobile = width < 620;
  const [status, setStatus] = useState("loading");
  const [data, setData] = useState(null);
  const [index, setIndex] = useState(0);
  // En móviles, mostrar directamente el vídeo de YouTube (sin autoplay forzado).
  // El botón oficial de Play queda disponible y Safari/iOS no bloquea la página.
  const [player, setPlayer] = useState(() =>
    getCardQuery()?.get("player") === "shopp" || (Platform.OS === "web" && width < 620)
      ? "shopp"
      : null
  );
  const [error, setError] = useState("");
  const frameRef = useRef(null);
  const trackIndexRef = useRef(0);
  const tracksRef = useRef([]);
  const [advanceAutomatically, setAdvanceAutomatically] = useState(true);
  const [repeatOne, setRepeatOne] = useState(false);
  const advanceRef = useRef(true);
  const repeatRef = useRef(false);
  const endedHandledRef = useRef(false);
  // La navegación automática debe enviar playVideo cuando el nuevo iframe esté preparado.
  const pendingAutoPlayRef = useRef(false);
  const [requestAutoPlay, setRequestAutoPlay] = useState(false);
  const [playbackState, setPlaybackState] = useState("unstarted"); // YouTube: playing, paused, buffering, ended
  const [positionSeconds, setPositionSeconds] = useState(0);
  const [durationSeconds, setDurationSeconds] = useState(null);
  const [lrcLines, setLrcLines] = useState([]);
  const [lyricsStatus, setLyricsStatus] = useState("none");
  const [lyricsError, setLyricsError] = useState("");
  const [youtubeClockReceived, setYoutubeClockReceived] = useState(false);
  const lyricsDebug = getCardQuery()?.get("debugLrc") === "1";
  // Las tarjetas públicas se abren en una columna sin mostrar el selector.
  // Se respetan los enlaces con ?view=... y las preferencias del navegador.
  const [viewMode, setViewMode] = useState(() => {
    const mode = getCardQuery()?.get("view");
    const valid = ["simple", "complete", "app-one", "app-two"];
    if (valid.includes(mode)) return mode;
    if (Platform.OS === "web" && typeof window !== "undefined") {
      try {
        const saved = window.localStorage.getItem("shopp-public-player-view");
        if (valid.includes(saved)) return saved;
      } catch { /* Almacenamiento no disponible: usar predeterminado. */ }
    }
    return "app-one";
  });
  const [showViewSettings, setShowViewSettings] = useState(false);
  const selectViewMode = (value) => {
    setViewMode(value);
    setShowViewSettings(false);
    if (Platform.OS === "web" && typeof window !== "undefined") {
      try { window.localStorage.setItem("shopp-public-player-view", value); } catch { /* Modo privado. */ }
      // Conservar el cambio en la URL para poder compartir esta vista concreta.
      const url = new URL(window.location.href);
      url.searchParams.set("view", value);
      window.history.replaceState(null, "", url.toString());
    }
  };

  useEffect(() => {
    let active = true;
    const query = getCardQuery();
    if (!query) {
      setError("Esta pantalla se abre desde un navegador web.");
      setStatus("error");
      return undefined;
    }

    const convexCardId = query.get("card") || "";
    const publicId = query.get("p") || "";
    if (convexCardId) {
      if (!/^card-[a-z0-9-]{12,70}$/.test(convexCardId)) {
        setError("El identificador de la ficha Convex no es válido.");
        setStatus("error");
        return undefined;
      }
      fetch(`/.netlify/functions/publicMusicCard?id=${encodeURIComponent(convexCardId)}`, { cache: "no-store" })
        .then(async response => {
          const card = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(card?.error || `No se pudo cargar la ficha (HTTP ${response.status}).`);
          return card;
        })
        .then(card => {
          if (card?.id !== convexCardId || !VIDEO_RE.test(card.videoId || "")) {
            throw new Error("La ficha Convex no contiene una canción válida.");
          }
          const sourceTracks = Array.isArray(card.tracks) && card.tracks.length
            ? card.tracks
            : [{ title: card.title, author: card.author, videoId: card.videoId, coverUrl: card.coverUrl, lyrics: card.lyrics }];
          const tracks = sourceTracks.slice(0, 100).map(normalizeTrack).filter(Boolean);
          if (!tracks.length) throw new Error("La ficha no contiene pistas reproducibles.");
          if (active) {
            setIndex(0);
            setData({ title: clean(card.title || "Playlist Shopp"), author: clean(card.author, 100), tracks });
            setStatus("ready");
          }
        })
        .catch(cause => {
          if (active) {
            setError(cause?.message || "No se pudo cargar la ficha Convex.");
            setStatus("error");
          }
        });
    } else if (publicId) {
      if (!PUBLIC_RE.test(publicId)) {
        setError("El identificador público de la playlist no es válido.");
        setStatus("error");
        return undefined;
      }
      fetch(`/music-cards/${encodeURIComponent(publicId)}.json`, { cache: "no-store" })
        .then((response) => {
          if (!response.ok) throw new Error("Playlist no publicada. Comprueba su ficha JSON en Netlify.");
          const contentType = (response.headers.get("content-type") || "").toLowerCase();
          if (!contentType.includes("json")) throw new Error("Este QR usa el formato antiguo de playlist y su ficha JSON ya no está publicada. En Shopp, abre Music Cards > Fichas publicadas en Convex y pulsa «Preparar QR multipista» para imprimir un QR nuevo.");
          return response.json();
        })
        .then((manifest) => {
          if (!isValidPublicManifest(manifest, publicId)) {
            throw new Error("La ficha pública de la playlist no tiene un formato válido.");
          }
          const tracks = manifest.tracks.slice(0, 100).map(normalizeTrack).filter(Boolean);
          if (!tracks.length) throw new Error("La playlist no contiene vídeos de YouTube válidos.");
          if (active) {
            // ?song=N indica tarjeta de canción individual (N empieza en cero).
            // Reducir el conjunto de pistas para impedir que se muestre o
            // reproduzca la playlist completa y conservar lyricsUrl del JSON.
            const requestedSong = query.get("song");
            const singleSong = requestedSong !== null && /^\d{1,3}$/.test(requestedSong);
            const parsedSong = singleSong ? Number(requestedSong) : 0;
            if (singleSong && parsedSong >= tracks.length) {
              throw new Error("La canción indicada en el QR no existe en la playlist publicada.");
            }
            const visibleTracks = singleSong ? [tracks[parsedSong]] : tracks;
            setIndex(0);
            setData({
              title: singleSong
                ? clean(tracks[parsedSong].title || manifest.title || "Canción Shopp")
                : clean(manifest.title || "Playlist Shopp"),
              author: clean(manifest.author, 100),
              tracks: visibleTracks,
            });
            setStatus("ready");
          }
        })
        .catch((cause) => {
          if (active) {
            setError(cause?.message || "No se pudo cargar la playlist.");
            setStatus("error");
          }
        });
    } else {
      const videoId = query.get("v") || "";
      const playlistId = query.get("ytpl") || "";
      const raw = VIDEO_RE.test(videoId) ? { videoId } :
        PLAYLIST_RE.test(playlistId) ? { playlistId } : null;
      const title = clean(query.get("t") || "Canción compartida");
      const author = clean(query.get("a"), 100);
      const track = normalizeTrack(raw ? { ...raw, title, author } : null);
      if (track) {
        setData({
          title,
          author,
          tracks: [track],
        });
        setStatus("ready");
      } else {
        setError("El enlace QR no contiene un vídeo o una playlist válida.");
        setStatus("error");
      }
    }
    return () => { active = false; };
  }, []);

  const appView = viewMode === "app-one" || viewMode === "app-two";
  const twoColumnApp = viewMode === "app-two" && width >= 740;
  const showTracks = viewMode === "complete" || appView;
  const currentTrack = data?.tracks?.[index];
  // Fijar el modo al iniciar para no recargar el vídeo al girar el móvil.
  const [compact] = useState(() => Platform.OS === "web" && isMobile);
  const [failedCover, setFailedCover] = useState("");
  const [muted, setMuted] = useState(false);
  const muteRef = useRef(false);
  const compactVideo = compact && !!currentTrack?.videoId;
  const preview = compactVideo && !requestAutoPlay;
  const thumb = `https://i.ytimg.com/vi/${currentTrack?.videoId}/hqdefault.jpg`;
  const imageUrl = currentTrack?.coverUrl && failedCover !== currentTrack.coverUrl ? currentTrack.coverUrl : thumb;
  const embedSrc = embeddedUrl(currentTrack, requestAutoPlay) + (compactVideo ? "&controls=0&fs=0" : "");
  function command(func, args = []) {
    frameRef.current?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args }),
      "https://www.youtube-nocookie.com");
  }
  const currentPlaying = playbackState === "playing" || playbackState === "buffering";
  trackIndexRef.current = index;
  tracksRef.current = data?.tracks || [];
  advanceRef.current = advanceAutomatically;
  repeatRef.current = repeatOne;

  useEffect(() => {
    setPlaybackState("unstarted");
    endedHandledRef.current = false;
    setPositionSeconds(0);
    setDurationSeconds(null);
    setYoutubeClockReceived(false);
    setLrcLines([]);
    setLyricsError("");
    const inlineLyrics = currentTrack?.lyricsText || "";
    if (inlineLyrics) {
      const lines = parsePublicLrc(inlineLyrics);
      setLrcLines(lines);
      setLyricsStatus(lines.length ? "ready" : "none");
      return undefined;
    }
    const url = currentTrack?.lyricsUrl;
    if (!url) {
      setLyricsStatus("none");
      return undefined;
    }
    setLyricsStatus("loading");
    const controller = new AbortController();
    fetch(url, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error(`HTTP ${response.status} al descargar ${url}`);
        const contentType = (response.headers.get("content-type") || "").toLowerCase();
        if (contentType.includes("text/html")) throw new Error(`Se recibió HTML en vez de LRC: ${url}`);
        return response.text();
      })
      .then(content => {
        const lines = parsePublicLrc(content);
        if (!lines.length) throw new Error(`No se encontraron marcas temporales en ${url}`);
        if (!controller.signal.aborted) {
          setLrcLines(lines);
          setLyricsStatus("ready");
        }
      })
      .catch(cause => {
        if (controller.signal.aborted) return;
        setLyricsStatus("error");
        setLyricsError(cause?.message || "No se pudo descargar la letra LRC");
      });
    return () => controller.abort();
  }, [currentTrack?.lyricsUrl, currentTrack?.lyricsText]);

  useEffect(() => {
    if (Platform.OS !== "web" || player !== "shopp" || preview) return undefined;
    const send = (func, args = []) => frameRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: "command", func, args }), "https://www.youtube-nocookie.com");
    const handler = event => {
      if (event.source !== frameRef.current?.contentWindow ||
          !["https://www.youtube-nocookie.com", "https://www.youtube.com"].includes(event.origin)) return;
      let message;
      try { message = typeof event.data === "string" ? JSON.parse(event.data) : event.data; }
      catch { return; }
      if (message?.event === "onReady") {
        if (muteRef.current) send("mute");
        send("addEventListener", ["onStateChange"]);
        if (pendingAutoPlayRef.current) send("playVideo");
      }
      if (message?.event === "infoDelivery") {
        if (Number.isFinite(message.info?.currentTime)) {
          setPositionSeconds(Math.max(0, message.info.currentTime));
          setYoutubeClockReceived(true);
        }
        if (Number.isFinite(message.info?.duration) && message.info.duration > 0) {
          setDurationSeconds(message.info.duration);
        }
      }
      const state = message?.event === "onStateChange" ? Number(message.info) : message?.info?.playerState;
      if (Number.isFinite(state)) {
        if (state !== 0) endedHandledRef.current = false;
        const labels = { [-1]: "unstarted", [0]: "ended", [1]: "playing", [2]: "paused", [3]: "buffering", [5]: "cued" };
        if (labels[state]) setPlaybackState(labels[state]);
        // Algunos iframes notifican CUED después de onReady. Reintentar solo
        // mientras existe una petición expresa de reproducción continua.
        if (state === 5 && pendingAutoPlayRef.current) send("playVideo");
        if (state === 1) pendingAutoPlayRef.current = false;
      }
      if (state === 0 && !endedHandledRef.current) {
        endedHandledRef.current = true;
        if (repeatRef.current) {
          // Repetir la misma pista sin recargar el iframe ni perder los LRC.
          send("seekTo", [0, true]);
          send("playVideo");
        } else if (advanceRef.current && tracksRef.current.length > trackIndexRef.current + 1) {
          pendingAutoPlayRef.current = true;
          setRequestAutoPlay(true);
          setIndex(trackIndexRef.current + 1);
        }
      }
    };
    window.addEventListener("message", handler);
    const timer = window.setInterval(() => {
      send("getCurrentTime");
      send("getDuration");
    }, 500);
    return () => { window.removeEventListener("message", handler); window.clearInterval(timer); };
  }, [player, preview]);

  const activeLyric = useMemo(() => {
    let line = "";
    for (const entry of lrcLines) {
      if (entry.seconds > positionSeconds) break;
      line = entry.text;
    }
    return line;
  }, [lrcLines, positionSeconds]);
  const externalSrc = useMemo(() => youtubeUrl(currentTrack), [currentTrack]);

  function openInYouTube() {
    if (!externalSrc) return;
    // El navegador o el sistema operativo decidirá si abre la app de YouTube.
    if (Platform.OS === "web" && typeof window !== "undefined") {
      const tab = window.open(externalSrc, "_blank", "noopener,noreferrer");
      if (!tab) window.location.assign(externalSrc);
    } else {
      Linking.openURL(externalSrc).catch(() => {});
    }
  }

  function chooseTrack(nextIndex) {
    // Cada fila es un control Play/Pause, incluso si la playlist es pública.
    if (!preview && nextIndex === index && player === "shopp") {
      const method = currentPlaying ? "pauseVideo" : "playVideo";
      // La API IFrame controla el estado real; no suponemos éxito hasta recibir onStateChange.
      frameRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: "command", func: method, args: [] }),
        "https://www.youtube-nocookie.com"
      );
      return;
    }
    setPlaybackState("unstarted");
    pendingAutoPlayRef.current = true;
    // Tras seleccionar una pista diferente, cargarla e intentar reproducirla.
    // El navegador puede bloquear autoplay; quedará disponible el Play oficial.
    setRequestAutoPlay(true);
    if (nextIndex !== index) setIndex(nextIndex);
    if (player !== "shopp") setPlayer("shopp");
  }

  function goHome() {
    if (Platform.OS === "web" && typeof window !== "undefined") window.location.assign("/");
  }

  return (
    <ScrollView style={styles.page} contentContainerStyle={[styles.body, isMobile && styles.bodyMobile]}>
      <View style={[styles.container, isMobile && styles.containerMobile]}>
        <View style={[styles.topBar, isMobile && styles.topBarMobile]}>
          <View style={styles.brandRow}>
            <View style={styles.brandIcon}><Text style={styles.brandIconText}>S</Text></View>
            <View style={styles.brandTitles}>
              <Text style={styles.brand}>Shopp</Text>
              <Text style={styles.brandSubtitle}>Música compartida · Acceso público</Text>
            </View>
          </View>
          <Pressable onPress={goHome} style={styles.homeButton} accessibilityRole="button">
            <Ionicons name="home-outline" size={17} color="#2563eb" />
            <Text style={styles.homeText}>Ir a Shopp</Text>
          </Pressable>
        </View>

        {status === "loading" ? (
          <View style={styles.statePanel}>
            <ActivityIndicator size="large" color="#2563eb" />
            <Text style={styles.notice}>Cargando música compartida…</Text>
          </View>
        ) : status === "error" ? (
          <View style={styles.statePanel}>
            <Ionicons name="alert-circle-outline" size={32} color="#b91c1c" />
            <Text style={styles.error}>{error}</Text>
            <Text style={styles.notice}>Puedes volver a escanear el código QR o consultar a quien te entregó la tarjeta.</Text>
          </View>
        ) : (
          <>
            <View style={styles.publicHeaderRow}>
              <View style={[styles.header, styles.publicHeaderContent, isMobile && styles.headerMobile]}>
                <Text style={styles.eyebrow}>{data.tracks.length > 1 ? "PLAYLIST COMPARTIDA" : "VÍDEO COMPARTIDO"}</Text>
                <Text style={styles.title}>{data.title}</Text>
                {data.author ? <Text style={styles.author}>{data.author}</Text> : null}
                <Text style={styles.trackCount}>{data.tracks.length} {data.tracks.length === 1 ? "vídeo" : "vídeos"}</Text>
              </View>
              <Pressable
                onPress={() => setShowViewSettings((open) => !open)}
                accessibilityRole="button"
                accessibilityLabel={showViewSettings ? "Ocultar opciones de visualización" : "Cambiar vista del reproductor"}
                accessibilityState={{ expanded: showViewSettings }}
                style={styles.viewSettingsToggle}>
                <Ionicons name="options-outline" size={20} color="#64748b" />
              </Pressable>
            </View>

            {showViewSettings ? (
              <View style={[styles.modeSelector, isMobile && styles.modeSelectorMobile]}>
                <Text style={styles.modeTitle}>Vista del reproductor público</Text>
                <View style={styles.modeButtons}>
                  {[["simple", "Simplificado"], ["complete", "Completo"], ["app-one", "App · 1 col"], ["app-two", "App · 2 col"]].map(([value, label]) => (
                    <Pressable key={value} accessibilityRole="radio"
                      accessibilityState={{ selected: viewMode === value }}
                      onPress={() => selectViewMode(value)}
                      style={[styles.modeButton, width < 620 && styles.modeButtonMobile, viewMode === value && styles.modeButtonActive]}>
                      <Text style={[styles.modeButtonText, viewMode === value && styles.modeButtonTextActive]}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={styles.modeHint}>Elige cómo mostrar el vídeo y la lista de canciones. La preferencia se recuerda en este navegador.</Text>
              </View>
            ) : null}
            <View style={[
              styles.mainArea,
              (isWide && viewMode === "complete" || twoColumnApp) && styles.mainAreaWide,
              appView && styles.appArea,
              appView && !twoColumnApp && styles.appAreaStacked,
              isMobile && styles.mainAreaMobile,
            ]}>
              <View style={[styles.playerArea, appView && styles.appPlayerArea, appView && !twoColumnApp && styles.appPlayerCentered, isMobile && styles.playerAreaMobile]}>
                <View style={[styles.playerCard, appView && styles.appPlayerCard]}>
                  {player === "shopp" && embedSrc ? (
                    <>
                      {Platform.OS === "web" ? (
                        preview ? (
                          <Pressable onPress={() => chooseTrack(index)} accessibilityRole="button"
                            accessibilityLabel={`Reproducir ${currentTrack.title || data.title} en YouTube`}
                            style={{ width: "100%", aspectRatio: 1, maxWidth: 512, alignSelf: "center",
                              alignItems: "center", justifyContent: "center", backgroundColor: "#111114" }}>
                            <Image source={{ uri: imageUrl }} resizeMode="contain" style={StyleSheet.absoluteFillObject}
                              onError={() => { if (imageUrl !== thumb) setFailedCover(imageUrl); }} />
                            <View style={{ backgroundColor: "#111111cf", padding: 14 }}>
                              <Ionicons name="play" size={34} color="#fff" />
                            </View>
                            <Text style={{ position: "absolute", bottom: 8, right: 8, backgroundColor: "#111111dc", color: "white", padding: 5 }}>YouTube</Text>
                          </Pressable>
                        ) : <View style={[styles.videoFrame, isMobile && styles.videoFrameMobile]}>
                          {React.createElement("iframe", {
                            key: embedSrc,
                            src: embedSrc,
                            ref: node => {
                              frameRef.current = node;
                              if (node) node.onload = () => {
                                node.contentWindow?.postMessage(
                                  JSON.stringify({ event: "listening", id: "shopp-public" }),
                                  "https://www.youtube-nocookie.com"
                                );
                                // El listener se registra de nuevo por cada vídeo.
                                // El evento onReady puede llegar antes que el siguiente sondeo.
                                node.contentWindow?.postMessage(
                                  JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"] }),
                                  "https://www.youtube-nocookie.com"
                                );
                              };
                            },
                            title: `YouTube: ${currentTrack?.title || data.title}`,
                            allow: "autoplay; encrypted-media; picture-in-picture; fullscreen",
                            allowFullScreen: true,
                            referrerPolicy: "strict-origin-when-cross-origin",
                            style: {
                              position: "absolute", inset: 0, width: "100%", height: "100%", border: 0,
                              display: "block", backgroundColor: "#0f172a",
                            },
                          })}
                        </View>
                      ) : null}
                      {activeLyric ? <Text style={styles.lyricLine} numberOfLines={2}>{activeLyric}</Text> : null}
                      {lyricsStatus === "error" ? <Text style={styles.lyricsError}>No se pudieron cargar las letras. {lyricsDebug ? lyricsError : "Comprueba la publicación del LRC."}</Text> : null}
                      {lyricsDebug && <Text style={styles.lyricsDiagnostic}>
                        {`LRC: ${lyricsStatus} · ${lrcLines.length} líneas · tiempo: ${positionSeconds.toFixed(1)} s · reloj YouTube: ${youtubeClockReceived ? "OK" : "sin datos"} · URL: ${currentTrack?.lyricsUrl || "(sin lyricsUrl)"}`}
                      </Text>}
                      <View style={[styles.playerToolbar, appView && styles.appToolbar, compactVideo && { justifyContent: "center" }]}>
                        {compactVideo ? (
                          <View style={{ flexDirection: "row" }}>
                            <Pressable accessibilityRole="button" accessibilityLabel={currentPlaying ? "Pausar" : "Reproducir"}
                              style={styles.mediaKey} onPress={() => chooseTrack(index)}>
                              <Ionicons name={currentPlaying ? "pause" : "play"} color={appView ? "#f9a8d4" : "#2563eb"} size={20} />
                            </Pressable>
                            {!preview && <Pressable accessibilityRole="button" accessibilityLabel={muted ? "Activar sonido" : "Silenciar"}
                              style={styles.mediaKey} onPress={() => {
                                command(muted ? "unMute" : "mute");
                                muteRef.current = !muted;
                                setMuted(!muted);
                              }}>
                              <Ionicons name={muted ? "volume-mute" : "volume-high"} size={20} color={appView ? "#fff" : "#2563eb"} />
                            </Pressable>}
                          </View>
                        ) : (
                        <View style={styles.nowPlaying}>
                          <Ionicons name={currentPlaying ? "pause-circle" : "play-circle"} size={17} color={appView ? "#f9a8d4" : "#2563eb"} />
                          <Text style={[styles.nowPlayingText, appView && styles.appText]} numberOfLines={1}>
                            {currentTrack?.title || data.title}
                          </Text>
                        </View>
                        )}
                        {!compactVideo && (<View style={styles.playerActions}>
                          <Pressable
                            onPress={() => { setPlayer(null); setPlaybackState("unstarted"); setPositionSeconds(0); setDurationSeconds(null); pendingAutoPlayRef.current = false; }}
                            style={[styles.changeButton, appView && styles.appActionButton]}
                            accessibilityRole="button"
                            accessibilityLabel="Cambiar reproductor">
                            <Ionicons name="swap-horizontal" size={15} color={appView ? "#f9a8d4" : "#1d4ed8"} />
                            <Text style={[styles.changeText, appView && styles.appActionText]}>Cambiar</Text>
                          </Pressable>
                          <Pressable
                            onPress={openInYouTube}
                            style={[styles.youtubeCompactButton, appView && styles.appYoutubeButton]}
                            accessibilityRole="button"
                            accessibilityLabel="Abrir este vídeo en YouTube">
                            <Ionicons name="logo-youtube" size={16} color={appView ? "#fca5a5" : "#b91c1c"} />
                            <Text style={[styles.youtubeCompactText, appView && styles.appYoutubeText]}>YouTube</Text>
                            <Ionicons name="open-outline" size={12} color={appView ? "#fca5a5" : "#b91c1c"} />
                          </Pressable>
                        </View>)}
                      </View>
                    </>
                  ) : (
                    <View style={[styles.selectionPanel, appView && styles.appSelection]}>
                      <View style={styles.musicIcon}><Ionicons name="musical-notes" size={31} color="#2563eb" /></View>
                      <Text style={[styles.selectionTitle, appView && styles.appText]}>¿Dónde quieres reproducirlo?</Text>
                      <Text style={[styles.selectionSub, appView && styles.appMuted]}>
                        {currentTrack?.title || data.title}
                      </Text>
                      <Text style={[styles.selectionHelp, appView && styles.appMuted]}>Elige cómo abrir el vídeo de YouTube.</Text>
                      <View style={styles.playerOptions}>
                        <Pressable onPress={() => { setRequestAutoPlay(false); setPlayer("shopp"); }} style={[styles.optionButton, styles.shoppOption]} accessibilityRole="button">
                          <Ionicons name="play-circle-outline" size={25} color="#ffffff" />
                          <View style={styles.optionTextContainer}>
                            <Text style={styles.optionTitleOnBlue}>Reproducir en Shopp</Text>
                            <Text style={styles.optionSubtitleOnBlue}>Sin salir de esta pantalla</Text>
                          </View>
                          <Ionicons name="chevron-forward" size={21} color="#ffffff" />
                        </Pressable>
                        <Pressable onPress={openInYouTube} style={[styles.optionButton, styles.youtubeOption]} accessibilityRole="button">
                          <Ionicons name="logo-youtube" size={25} color="#dc2626" />
                          <View style={styles.optionTextContainer}>
                            <Text style={styles.optionTitle}>Abrir en YouTube</Text>
                            <Text style={styles.optionSubtitle}>App de YouTube o navegador</Text>
                          </View>
                          <Ionicons name="open-outline" size={19} color="#475569" />
                        </Pressable>
                      </View>
                    </View>
                  )}
                </View>
                {!appView && <Text style={styles.footnote}>
                  La reproducción integrada utiliza el reproductor oficial de YouTube. Algunos vídeos no permiten insertarse en otras páginas; en ese caso, ábrelos en YouTube.
                </Text>}
              </View>

              {showTracks && (appView || data.tracks.length > 1) ? (
                <View style={[styles.playlistPanel, viewMode === "complete" && isWide && styles.playlistPanelWide, appView && styles.appPlaylistPanel, twoColumnApp && styles.appPlaylistWide, appView && !twoColumnApp && styles.appPlaylistCentered]}>
                  <View style={[styles.playlistHeader, width < 520 && styles.playlistHeaderMobile]}>
                    <Text style={[styles.playlistHeading, appView && styles.appText]}>Canciones</Text>
                    <View style={[styles.playlistHeaderActions, width < 520 && styles.playlistHeaderActionsMobile]}>
                      {data.tracks.length > 1 && <View style={styles.playbackControls}>
                      <Pressable
                        onPress={() => setRepeatOne(value => !value)}
                        accessibilityRole="button"
                        accessibilityLabel="Repetir pista actual"
                        accessibilityHint="Activa o desactiva Repeat 1"
                        accessibilityState={{ selected: repeatOne }}
                        style={[styles.headerIconButton, appView && styles.headerIconButtonDark, repeatOne && (appView ? styles.headerIconActiveDark : styles.headerIconActiveLight)]}>
                        <Ionicons name="repeat" size={21} color={repeatOne ? (appView ? "#f9a8d4" : "#1d4ed8") : (appView ? "#d4d4d8" : "#475569")} />
                        <Text style={[styles.repeatOneLabel, { color: repeatOne ? (appView ? "#f9a8d4" : "#1d4ed8") : (appView ? "#d4d4d8" : "#475569") }]}>1</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => setAdvanceAutomatically(value => !value)}
                        accessibilityRole="button"
                        accessibilityLabel="Reproducir siguiente automáticamente"
                        accessibilityHint="Activa o desactiva Auto next"
                        accessibilityState={{ selected: advanceAutomatically }}
                        style={[styles.headerIconButton, styles.nextControlButton, appView && styles.headerIconButtonDark, advanceAutomatically && (appView ? styles.headerIconActiveDark : styles.headerIconActiveLight)]}>
                        <Ionicons name="play-skip-forward-outline" size={22} color={advanceAutomatically ? (appView ? "#f9a8d4" : "#1d4ed8") : (appView ? "#d4d4d8" : "#475569")} />
                        <Text style={[styles.nextLabel, { color: advanceAutomatically ? (appView ? "#f9a8d4" : "#1d4ed8") : (appView ? "#d4d4d8" : "#475569") }]}>Next</Text>
                      </Pressable>
                    </View>}
                      <Text style={[styles.playlistCount, appView && styles.appMuted, width < 520 && styles.playlistCountMobile]}>{data.tracks.length} {data.tracks.length === 1 ? "vídeo" : "vídeos"}</Text>
                    </View>
                  </View>
                  {data.tracks.map((item, i) => (
                    <React.Fragment key={`${i}-${item.videoId || item.playlistId}`}>
                    <View style={[styles.trackRow, index === i && styles.trackRowSelected, appView && styles.appTrackRow, appView && index === i && styles.appTrackSelected]}>
                    <Pressable
                      onPress={() => chooseTrack(i)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: index === i }}
                      accessibilityLabel={`${index === i && currentPlaying && player === "shopp" ? "Pausar" : "Reproducir"} ${item.title || `Tema ${i + 1}`}`}
                      style={{ width: "100%", minHeight: 36, justifyContent: "center" }}
                    >
                      <View style={styles.trackRowContent}>
                      <Text style={[styles.trackNumber, index === i && styles.trackNumberSelected, appView && styles.appMuted]}>{i + 1}</Text>
                      <View style={styles.trackDescription}>
                        <Text style={[styles.trackTitle, index === i && styles.trackTitleSelected, appView && styles.appText]} numberOfLines={2}>
                          {item.title || `Tema ${i + 1}`}
                          {item.lyricsUrl || item.lyricsText ? <Text style={[styles.trackLrcIndicator, appView && styles.appTrackLrcIndicator]} accessibilityLabel="Letras LRC disponibles">  ♪</Text> : null}
                        </Text>
                        {item.author ? <Text style={[styles.trackAuthor, appView && styles.appMuted]} numberOfLines={1}>{item.author}</Text> : null}
                      </View>
                      <Ionicons name={index === i && currentPlaying && player === "shopp" ? "pause-circle" : (index === i ? "play-circle" : "play-circle-outline")} size={18} color={appView ? (index === i ? "#ec1680" : "#9ca3af") : (index === i ? "#2563eb" : "#94a3b8")} />
                      </View>
                    </Pressable>
                    {index === i && player === "shopp" && !preview && (
                      <View style={[styles.trackProgressArea, appView && styles.appTrackProgressArea]}>
                        <Text style={[styles.trackProgressText, appView && styles.appTimeText]} accessibilityLabel="Tiempo transcurrido">
                          {formatPlaybackTime(positionSeconds)}
                        </Text>
                        {compactVideo ? React.createElement("input", {
                          type: "range", min: 0, max: durationSeconds || 1, step: 0.1,
                          value: Math.min(positionSeconds, durationSeconds || 1), disabled: !durationSeconds,
                          "aria-label": "Posición de reproducción",
                          style: { flex: 1, minWidth: 0, height: 32, accentColor: appView ? "#ec1680" : "#2563eb" },
                          onChange: e => {
                            const time = Number(e.target.value);
                            setPositionSeconds(time);
                            command("seekTo", [time, true]);
                          },
                        }) : <View style={styles.trackProgressRail}>
                          <View style={[styles.trackProgressFill, {
                            width: `${durationSeconds > 0 ? Math.min(100, Math.max(0, positionSeconds / durationSeconds * 100)) : 0}%`,
                          }]} />
                        </View>}
                        <Text style={[styles.trackProgressText, appView && styles.appTimeText]} accessibilityLabel="Tiempo restante">
                          {durationSeconds > 0 ? `−${formatPlaybackTime(Math.max(0, durationSeconds - positionSeconds))}` : "--:--"}
                        </Text>
                      </View>
                    )}
                    </View>
                  </React.Fragment>
                  ))}
                </View>
              ) : null}
            </View>
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  mediaKey: { width: 40, height: 44, alignItems: "center", justifyContent: "center" },
  trackRowContent: { flexDirection: "row", alignItems: "center", gap: 11, width: "100%" },
  trackProgressArea: { flexDirection: "row", alignItems: "center", gap: 8, width: "100%", paddingHorizontal: 2, paddingTop: 2, paddingBottom: 3, backgroundColor: "transparent" },
  appTrackProgressArea: { backgroundColor: "transparent" },
  trackProgressText: { color: "#64748b", fontSize: 10, fontWeight: "600", fontVariant: ["tabular-nums"], minWidth: 39, textAlign: "center" },
  trackProgressRail: { flex: 1, height: 3, borderRadius: 3, backgroundColor: "#9ca3af", overflow: "hidden" },
  trackProgressFill: { height: "100%", backgroundColor: "#2563eb" },
  lyricsError: { color: "#b91c1c", fontSize: 12, padding: 8, textAlign: "center" },
  lyricsDiagnostic: { color: "#f59e0b", fontSize: 11, padding: 8, backgroundColor: "#29220f" },
  timeBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 5, backgroundColor: "#f8fafc" },
  appTimeBar: { backgroundColor: "#17171b" },
  timeText: { fontSize: 11, fontWeight: "600", color: "#64748b", fontVariant: ["tabular-nums"] },
  appTimeText: { color: "#a1a1aa" },
  lyricLine: { paddingHorizontal: 12, paddingVertical: 7, textAlign: "center", fontSize: 14, fontStyle: "italic", color: "#eab308", backgroundColor: "#17171b" },
  modeControlRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  playbackControls: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 0, paddingHorizontal: 0 },
  controlChip: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, minHeight: 34, paddingHorizontal: 10, borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 9, backgroundColor: "#f8fafc" },
  appControlChip: { backgroundColor: "#202025", borderColor: "#34343a" },
  controlChipActive: { backgroundColor: "#eff6ff", borderColor: "#93c5fd" },
  appControlChipActive: { backgroundColor: "#352031", borderColor: "#9d4979" },
  appControlActiveText: { color: "#f9a8d4" },
  controlOne: { fontSize: 11, fontWeight: "800", color: "#94a3b8" },
  controlCaption: { fontSize: 11, fontWeight: "600", color: "#64748b" },
  controlActiveText: { color: "#2563eb" },
  // Vistas de prueba inspiradas en Music Playlist; no acceden a IndexedDB ni requieren sesión.
  appArea: { backgroundColor: "#101013", padding: 15, borderRadius: 12, gap: 14 },
  appAreaStacked: { alignItems: "center" },
  appPlayerArea: { flexBasis: 0, flexGrow: 1 },
  appPlayerCentered: { width: "100%", maxWidth: 660, flexBasis: "auto" },
  appPlayerCard: { backgroundColor: "#141416", borderColor: "#28282e" },
  appToolbar: { backgroundColor: "#17171b" },
  appText: { color: "#f8fafc" },
  appMuted: { color: "#a1a1aa" },
  appFallback: { borderColor: "#34343a" },
  appSelection: { backgroundColor: "#17171b" },
  appPlaylistPanel: { backgroundColor: "#101013", borderColor: "#28282e" },
  appPlaylistWide: { width: "48%", flexShrink: 0 },
  appPlaylistCentered: { width: "100%", maxWidth: 660 },
  appTrackRow: { backgroundColor: "#19191d", borderColor: "#34343a" },
  appTrackSelected: { backgroundColor: "#291522", borderColor: "#ec1680" },
  publicHeaderRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  publicHeaderContent: { flex: 1, minWidth: 0 },
  viewSettingsToggle: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: "#e2e8f0", backgroundColor: "#fff" },
  modeSelector: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 12, padding: 9, marginBottom: 12, gap: 5 },
  modeTitle: { color: "#0f172a", fontSize: 13, fontWeight: "800" },
  modeButtons: { flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" },
  modeButton: { flexGrow: 0, flexShrink: 0, alignItems: "center", justifyContent: "center", minHeight: 32, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 8, backgroundColor: "#f1f5f9", borderWidth: 1, borderColor: "#cbd5e1" },
  modeButtonMobile: { flexBasis: "47%", flexGrow: 1, flexShrink: 1 },
  modeButtonActive: { backgroundColor: "#2563eb", borderColor: "#2563eb" },
  modeButtonText: { color: "#334155", fontWeight: "700", fontSize: 12 },
  modeButtonTextActive: { color: "#fff" },
  modeHint: { color: "#64748b", fontSize: 11 },
  page: { flex: 1, backgroundColor: "#f1f5f9" },
  body: { minHeight: "100%", paddingHorizontal: 16, paddingVertical: 22, alignItems: "center" },
  container: { width: "100%", maxWidth: 1160, gap: 17 },
  topBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 12, flexShrink: 1 },
  brandIcon: { width: 43, height: 43, borderRadius: 11, backgroundColor: "#2563eb", justifyContent: "center", alignItems: "center" },
  brandIconText: { color: "#fff", fontSize: 26, fontWeight: "900" },
  brandTitles: { flexShrink: 1 },
  brand: { color: "#2563eb", fontWeight: "900", fontSize: 21 },
  brandSubtitle: { color: "#64748b", fontSize: 12 },
  homeButton: { flexDirection: "row", gap: 6, alignItems: "center", paddingVertical: 9, paddingHorizontal: 11, borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 10, backgroundColor: "#fff" },
  homeText: { color: "#2563eb", fontSize: 12, fontWeight: "700" },
  statePanel: { backgroundColor: "#fff", borderRadius: 14, padding: 40, alignItems: "center", gap: 15 },
  error: { color: "#b91c1c", fontWeight: "700", textAlign: "center", fontSize: 16 },
  notice: { color: "#64748b", textAlign: "center" },
  header: { gap: 4, paddingVertical: 8 },
  eyebrow: { fontSize: 11, letterSpacing: 1.1, color: "#2563eb", fontWeight: "800" },
  title: { fontSize: 27, fontWeight: "800", color: "#0f172a" },
  author: { fontSize: 16, fontWeight: "600", color: "#475569" },
  trackCount: { color: "#64748b", marginTop: 2, fontSize: 13 },
  mainArea: { gap: 16 },
  mainAreaWide: { flexDirection: "row", alignItems: "flex-start" },
  playerArea: { minWidth: 0, flexGrow: 1, flexShrink: 1, gap: 8 },
  playerCard: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 14, overflow: "hidden" },
  videoFrame: { position: "relative", width: "100%", aspectRatio: 16 / 9, backgroundColor: "#0f172a", overflow: "hidden" },
  videoFrameMobile: { alignSelf: "stretch", minWidth: 0 },
  bodyMobile: { paddingHorizontal: 8, paddingVertical: 10 },
  containerMobile: { gap: 10, minWidth: 0 },
  topBarMobile: { flexWrap: "wrap" },
  headerMobile: { paddingVertical: 2 },
  modeSelectorMobile: { marginBottom: 2, padding: 7 },
  mainAreaMobile: { width: "100%", minWidth: 0 },
  playerAreaMobile: { width: "100%", minWidth: 0, flexBasis: "auto" },
  playerToolbar: { paddingVertical: 7, paddingHorizontal: 10, flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 },
  playerActions: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  nowPlaying: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, minWidth: 100 },
  nowPlayingText: { color: "#0f172a", fontWeight: "700", fontSize: 12, flexShrink: 1 },
  changeButton: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, minHeight: 30, borderRadius: 7, backgroundColor: "#eff6ff", borderWidth: 1, borderColor: "#93c5fd" },
  appActionButton: { backgroundColor: "#27232f", borderColor: "#765b88" },
  appActionText: { color: "#e9d5ff" },
  youtubeCompactButton: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, minHeight: 30, borderRadius: 7, backgroundColor: "#fff1f2", borderWidth: 1, borderColor: "#fda4af" },
  youtubeCompactText: { color: "#be123c", fontWeight: "700", fontSize: 12 },
  appYoutubeButton: { backgroundColor: "#351c25", borderColor: "#93465c" },
  appYoutubeText: { color: "#fda4af" },
  changeText: { color: "#1d4ed8", fontSize: 12, fontWeight: "700" },
  fallbackButton: { flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", padding: 12, borderTopWidth: 1, borderColor: "#e2e8f0" },
  fallbackText: { color: "#b91c1c", fontWeight: "700", fontSize: 13 },
  selectionPanel: { paddingHorizontal: 18, paddingVertical: 27, alignItems: "center", gap: 8 },
  musicIcon: { height: 58, width: 58, backgroundColor: "#eff6ff", borderRadius: 17, alignItems: "center", justifyContent: "center", marginBottom: 6 },
  selectionTitle: { fontSize: 21, fontWeight: "800", textAlign: "center", color: "#0f172a" },
  selectionSub: { color: "#475569", fontSize: 15, textAlign: "center", fontWeight: "600" },
  selectionHelp: { color: "#64748b", fontSize: 13, textAlign: "center", marginBottom: 10 },
  playerOptions: { width: "100%", maxWidth: 460, gap: 10 },
  optionButton: { borderRadius: 12, minHeight: 66, paddingVertical: 12, paddingHorizontal: 15, flexDirection: "row", alignItems: "center", gap: 12 },
  shoppOption: { backgroundColor: "#2563eb" },
  youtubeOption: { backgroundColor: "#f8fafc", borderWidth: 1, borderColor: "#cbd5e1" },
  optionTextContainer: { flex: 1, minWidth: 0 },
  optionTitleOnBlue: { color: "#fff", fontSize: 15, fontWeight: "800" },
  optionSubtitleOnBlue: { color: "#dbeafe", fontSize: 12, marginTop: 2 },
  optionTitle: { color: "#0f172a", fontSize: 15, fontWeight: "800" },
  optionSubtitle: { color: "#64748b", fontSize: 12, marginTop: 2 },
  footnote: { fontSize: 12, lineHeight: 17, color: "#64748b", textAlign: "center", paddingHorizontal: 6 },
  playlistPanel: { width: "100%", backgroundColor: "#fff", borderRadius: 14, borderWidth: 1, borderColor: "#e2e8f0", padding: 11, gap: 6 },
  playlistPanelWide: { width: 350, flexShrink: 0 },
  playlistHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, paddingVertical: 3, paddingHorizontal: 4 },
  playlistHeaderMobile: { flexDirection: "column", alignItems: "stretch" },
  playlistHeaderActionsMobile: { width: "100%", justifyContent: "space-between", flexWrap: "nowrap" },
  playlistCountMobile: { fontSize: 11 },
  playlistHeaderActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  headerIconButton: { width: 44, height: 44, borderRadius: 10, borderWidth: 1, borderColor: "#cbd5e1", backgroundColor: "#f1f5f9", flexDirection: "row", justifyContent: "center", alignItems: "center" },
  headerIconButtonDark: { backgroundColor: "#24242b", borderColor: "#4b4b53" },
  headerIconActiveLight: { backgroundColor: "#dbeafe", borderColor: "#60a5fa" },
  headerIconActiveDark: { backgroundColor: "#422035", borderColor: "#e879ac" },
  nextControlButton: { width: 78 },
  nextLabel: { fontSize: 10, fontWeight: "700", marginLeft: 3 },
  repeatOneLabel: { fontSize: 11, fontWeight: "800", marginLeft: -2 },
  playlistHeading: { fontSize: 17, fontWeight: "800", color: "#0f172a" },
  playlistCount: { color: "#64748b", fontSize: 12 },
  trackRow: { flexDirection: "column", gap: 2, alignItems: "stretch", backgroundColor: "#f8fafc", paddingVertical: 8, paddingHorizontal: 10, minHeight: 44, borderRadius: 9, borderWidth: 1, borderColor: "#e2e8f0" },
  trackRowSelected: { backgroundColor: "#eff6ff", borderColor: "#2563eb" },
  trackNumber: { color: "#64748b", fontWeight: "700", width: 21, textAlign: "center" },
  trackNumberSelected: { color: "#2563eb" },
  trackDescription: { flex: 1, minWidth: 0, gap: 3 },
  trackTitle: { color: "#1e293b", fontWeight: "700", fontSize: 14 },
  trackTitleSelected: { color: "#1d4ed8" },
  trackLrcIndicator: { color: "#a16207", fontSize: 14, fontWeight: "800" },
  appTrackLrcIndicator: { color: "#fde047" },
  trackAuthor: { color: "#64748b", fontSize: 12 },
});
