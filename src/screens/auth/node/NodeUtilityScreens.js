import { useWindowDimensions } from "react-native";
import AccountStatus, { VersionStatus } from "./AccountStatus";
import { COLORS } from "@/src/constants/colors";
import React, { useEffect, useState } from "react";
import { FlatList, Linking, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import * as Location from "expo-location";
import { I18nText as Text, useI18n } from "@/src/i18n";
import StoreMapPreview from "@/src/components/features/maps/StoreMapPreview";
import { getValidCoords } from "@/src/utils/maps/getValidCoords";
import { openGoogleMaps, openGoogleMapsSearch } from "@/src/utils/maps/openGoogleMaps";
import { nodeStoresApi } from "@/src/api/providers/node/stores";
import { DEFAULT_PRODUCT_SEARCH_TYPE, PRODUCT_SEARCH_TYPES } from "@/src/constants/productSearchTypes";
import { getScannedEntryByBarcode, getScannedHistory, importScannedHistory, removeScannedItem, updateScannedEntry } from "@/src/services/scannerHistory";
import { parseScannedProductAnswer, SCAN_PRODUCT_FIELDS, searchScannedProductWithAi } from "@/src/services/nodeScannerLookup";
import { combineScannerProducts, prepareScannerImport, SCANNER_PRODUCT_FORMAT } from "@/src/services/scannerProductTransfer";
import { nodeScanHistoryApi } from "@/src/api/providers/node/scanHistory";
import { getProductImages } from "@/src/storage/productImageStorage";
import { getScannerCardThumbnail } from "@/src/services/scannerCardImageCache";
import { normalizeUrl } from "@/src/services/urlSafety";
import { getScannedProductImageUrl } from "@/src/utils/scannedProductModel";

import { safeAlert } from "@/src/components/ui/alert/safeAlert";

export function UtilityCard({ icon, title, subtitle, onPress, disabled, destructive = false }) {
  const iconColor = destructive ? "#b91c1c" : "#172033";
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.card, destructive && styles.destructiveCard]}>
      <View style={styles.icon}><Ionicons name={icon} size={24} color={iconColor} /></View>
      <View style={styles.copy}>
        <Text style={[styles.label, destructive && styles.destructiveText]}>{title}</Text>
        {subtitle ? <Text style={styles.description}>{subtitle}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={19} color={destructive ? "#b91c1c" : "#64748b"} />
    </Pressable>
  );
}

async function readTransfer(format, key) {
  const result = await DocumentPicker.getDocumentAsync({ type: ["application/json", "text/plain"], copyToCacheDirectory: true });
  if (result.canceled) return null;
  const asset = result.assets[0];
  const text = Platform.OS === "web"
    ? await (asset.file ? asset.file.text() : fetch(asset.uri).then(response => response.text()))
    : await FileSystem.readAsStringAsync(asset.uri);
  const parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  if (format === SCANNER_PRODUCT_FORMAT && parsed?.type === "shopp-scanned-history" &&
      parsed.version === 1 && Array.isArray(parsed.items)) {
    return parsed.items;
  }
  const entries = parsed?.data?.[key];
  if (parsed?.format !== format || parsed.version !== 1 || !Array.isArray(entries)) {
    throw new Error("El archivo no tiene el formato JSON de Shopp esperado.");
  }
  return entries;
}

async function exportTransfer(format, key, entries) {
  const name = format + ".json";
  const content = JSON.stringify({ app: "Shopp", format, version: 1, data: { [key]: entries } }, null, 2);
  if (Platform.OS === "web") {
    const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } else if (Platform.OS === "android") {
    const folder = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (!folder.granted) return;
    const uri = await FileSystem.StorageAccessFramework.createFileAsync(folder.directoryUri, name, "application/json");
    await FileSystem.writeAsStringAsync(uri, content);
  } else {
    const uri = FileSystem.cacheDirectory + name;
    await FileSystem.writeAsStringAsync(uri, content);
    if (!(await Sharing.isAvailableAsync())) {
      throw new Error("No está disponible la opción de compartir archivos JSON.");
    }
    await Sharing.shareAsync(uri, { mimeType: "application/json", UTI: "public.json", dialogTitle: `Guardar ${name}` });
  }
}

function UtilityHeader({ title, subtitle, onImport, onExport, busy }) {
  return (
    <View style={styles.header}>
      <View style={styles.copy}><Text style={styles.title}>{title}</Text><Text style={styles.description}>{subtitle}</Text></View>
      {onImport && (
        <View style={styles.row}>
          <Pressable accessibilityRole="button" disabled={busy} onPress={onImport} style={styles.button}><Text style={styles.buttonText}>Importar JSON</Text></Pressable>
          <Pressable accessibilityRole="button" disabled={busy} onPress={onExport} style={styles.button}><Text style={styles.buttonText}>Exportar JSON</Text></Pressable>
        </View>
      )}
    </View>
  );
}

function distance(a, b) {
  const radians = Math.PI / 180;
  const lat = (b.lat - a.lat) * radians;
  const lng = (b.lng - a.lng) * radians;
  const h = Math.sin(lat / 2) ** 2 + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(lng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

const storeViews = [
  ["browse", "storefront-outline", "Explorar tiendas", "Buscar tiendas por nombre o localidad"],
  ["favorites", "star-outline", "Tiendas favoritas", "Acceso rápido a tus tiendas habituales"],
  ["nearby", "map-outline", "Tiendas cercanas", "Ordenadas por distancia"],
  ["info", "information-circle-outline", "Información de tiendas", "Direcciones y ubicación"],
  ["request", "add-circle-outline", "Proponer una tienda", "Enviar una tienda para su revisión"],
];
const emptyStore = { name: "", address: "", city: "", provincia: "", zipcode: "" };

function NodeStoreDetail({ store, storeError, onBack, toggleFavorite }) {
  const [showMap, setShowMap] = useState(false);
  const [savingFavorite, setSavingFavorite] = useState(false);
  const coords = getValidCoords(store);
  const address = [...new Set([store.address, store.city, store.provincia].filter(Boolean))].join(", ");

  const saveFavorite = async () => {
    setSavingFavorite(true);
    try {
      await toggleFavorite(store);
    } finally {
      setSavingFavorite(false);
    }
  };

  return (
    <View style={styles.screen}>
      <View style={styles.detailHeader}>
        <Pressable accessibilityRole="button" accessibilityLabel="Volver al listado" onPress={onBack} style={styles.detailIcon}>
          <Ionicons name="arrow-back" size={24} color="#172033" />
        </Pressable>
        <Text style={styles.label}>Detalle de tienda</Text>
        <View style={styles.detailIcon} />
      </View>
      <View style={styles.detailHeading}>
        <Text style={styles.detailName}>{store.name}</Text>
        <Pressable accessibilityRole="button"
          accessibilityLabel={store.favorite ? "Quitar de favoritas" : "Añadir a favoritas"}
          accessibilityState={{ selected: Boolean(store.favorite), disabled: savingFavorite }}
          disabled={savingFavorite} onPress={saveFavorite} style={styles.detailIcon}>
          <Ionicons name={store.favorite ? "star" : "star-outline"} size={27} color={store.favorite ? "#eab308" : "#64748b"} />
        </Pressable>
      </View>
      {storeError ? <Text accessibilityLiveRegion="polite" style={styles.description}>{storeError}</Text> : null}
      <View>
        <Text style={styles.label}>Dirección</Text>
        <Text style={styles.description}>{address || "Dirección no disponible"}</Text>
      </View>
      <View style={styles.screen}>
        <Text style={styles.label}>Ubicación</Text>
        <View style={styles.detailMap}>
          {coords && showMap ? (
            <StoreMapPreview lat={coords.lat} lng={coords.lng} />
          ) : (
            <View style={styles.mapPlaceholder}>
              <Ionicons name="map-outline" size={34} color="#94a3b8" />
              <Text style={styles.description}>{coords ? "Previsualización del mapa" : "Ubicación no disponible"}</Text>
            </View>
          )}
        </View>
        {coords && (
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: showMap }} onPress={() => setShowMap(value => !value)} style={[styles.mapAction, styles.mapSecondary]}>
            <Ionicons name={showMap ? "close-outline" : "map-outline"} size={18} color="#1a73e8" />
            <Text style={styles.mapSecondaryText}>{showMap ? "Ocultar mapa" : "Ver mapa (OpenStreetMap)"}</Text>
          </Pressable>
        )}
        <Pressable accessibilityRole="link" onPress={() => coords
          ? openGoogleMaps({ ...coords, label: store.name })
          : openGoogleMapsSearch([store.name, address].filter(Boolean).join(" "))}
          style={[styles.mapAction, styles.mapPrimary]}>
          <Ionicons name="navigate-outline" size={18} color="#fff" />
          <Text style={styles.mapPrimaryText}>Abrir en Google Maps</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function NodeStoresUtility({ accessToken, stores, storeError, storeLoading, loadStores, toggleFavorite, isAdmin, initialPage = "home", onBackFromEntry }) {
  const [page, setPage] = useState(initialPage);
  const [detailId, setDetailId] = useState(null);
  const backToSettings = page === initialPage ? onBackFromEntry : undefined;
  const canManage = isAdmin && ["management", "catalog"].includes(page);
  const [filter, setFilter] = useState("");
  const [position, setPosition] = useState(null);
  const [draft, setDraft] = useState(emptyStore);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(action) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try { await action(); }
    catch (error) { setMessage(error?.message || "No se pudo completar la operación."); }
    finally { setBusy(false); }
  }

  function openPage(next) {
    setMessage("");
    setFilter("");
    setPage(next);

    if (next === "nearby") void run(async () => {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) throw new Error("Concede permiso de ubicación para ordenar las tiendas por distancia.");
      const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setPosition({ lat: coords.latitude, lng: coords.longitude });
    });
  }

  const query = filter.trim().toLocaleLowerCase();
  const visibleStores = stores.filter(store =>
    (page !== "favorites" || store.favorite) &&
    (page !== "nearby" || (position && Number.isFinite(store.location?.lat) && Number.isFinite(store.location?.lng))) &&
    [store.name, store.city, store.address].some(value => value?.toLocaleLowerCase().includes(query))
  );
  if (page === "nearby" && position) visibleStores.sort((a, b) => distance(position, a.location) - distance(position, b.location));

  const detailStore = stores.find(store => store.id === detailId);
  if (detailStore) {
    return <NodeStoreDetail key={detailStore.id} store={detailStore} storeError={storeError}
      onBack={() => setDetailId(null)} toggleFavorite={toggleFavorite} />;
  }

  return (
    <View style={styles.screen}>
      <UtilityHeader
        title={canManage
          ? { management: "Gestión de tiendas", catalog: "Catálogo de supermercados" }[page]
          : storeViews.find(([id]) => id === page)?.[2] || "Tiendas"}
        subtitle={page === "home" ? "Explora tiendas, consulta tus favoritas o busca establecimientos cercanos." : ""}
        busy={busy}
        onImport={isAdmin && (page === "home" || page === "catalog") ? () => run(async () => {
          const entries = await readTransfer("shopp-stores", "stores");
          if (!entries) return;
          const result = await nodeStoresApi.importCatalog(accessToken, entries, "merge");
          await loadStores();
          setMessage(`Catálogo importado. ${result.inserted} nuevas y ${result.updated} actualizadas.`);
        }) : undefined}
        onExport={() => run(async () => exportTransfer("shopp-stores", "stores", await nodeStoresApi.exportCatalog(accessToken)))}
      />
      {page !== "home" && (
        <UtilityCard icon="arrow-back" title={backToSettings ? "Volver a Ajustes" : canManage && page !== "management" ? "Volver a Gestión de tiendas" : "Volver a Tiendas"}
          onPress={backToSettings || (() => openPage(canManage && page !== "management" ? "management" : "home"))} disabled={busy} />
      )}
      {busy && <Text accessibilityLiveRegion="polite">Procesando…</Text>}
      {message ? <Text accessibilityLiveRegion="polite" style={styles.description}>{message}</Text> : null}
      {page === "home" && isAdmin && (
        <UtilityCard icon="shield-checkmark-outline" title="Gestión de tiendas"
          subtitle="Administrar el catálogo" onPress={() => openPage("management")} disabled={busy} />
      )}
      {page === "management" && isAdmin && (
        <>
          <UtilityCard icon="document-text-outline" title="Catálogo de supermercados" subtitle="Importar y exportar el catálogo en JSON"
            onPress={() => openPage("catalog")} disabled={busy} />
        </>
      )}
      {page === "home" && storeViews.map(([id, icon, title, subtitle]) =>
        <UtilityCard key={id} icon={icon} title={title} subtitle={subtitle} onPress={() => openPage(id)} disabled={busy} />
      )}
      {page === "request" && (
        <View style={styles.screen}>
          {Object.entries({ name: "Nombre", address: "Dirección", city: "Localidad", provincia: "Provincia", zipcode: "Código postal" }).map(([key, label]) =>
            <TextInput placeholderTextColor={COLORS.textSoft} key={key} accessibilityLabel={label} placeholder={label} style={styles.input} value={draft[key]} onChangeText={value => setDraft(current => ({ ...current, [key]: value }))} />
          )}
          <UtilityCard icon="send-outline" title="Enviar propuesta" disabled={busy || !draft.name.trim() || !draft.address.trim()} onPress={() => run(async () => {
            await nodeStoresApi.submitRequest(accessToken, draft);
            setDraft(emptyStore);
            setPage("home");
            setMessage("Propuesta enviada para su revisión.");
          })} />
        </View>
      )}
      {(["browse", "favorites", "nearby", "info"].includes(page) || (isAdmin && page === "catalog")) && (
        <View style={styles.screen}>
          <TextInput placeholderTextColor={COLORS.textSoft} accessibilityLabel="Buscar tiendas" placeholder="Nombre, dirección o localidad" style={styles.input} value={filter} onChangeText={setFilter} />
          {storeLoading ? <Text>Cargando tiendas…</Text> : null}
          {storeError ? <UtilityCard icon="refresh-outline" title="Reintentar" subtitle={storeError} onPress={loadStores} /> : null}
          {!storeLoading && !busy && !storeError && !visibleStores.length ? <Text>No hay tiendas que mostrar.</Text> : null}
          {visibleStores.map(store => (
            <View key={store.id} style={styles.card}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Ver detalle de ${store.name}`} onPress={() => setDetailId(store.id)} style={styles.copy}>
                <Text style={styles.label}>{store.name}</Text>
                <Text style={styles.description}>{[store.address, store.city, store.provincia].filter(Boolean).join(" · ")}</Text>
                {page === "nearby" && position && <Text style={styles.description}>{distance(position, store.location).toFixed(1)} km</Text>}
              </Pressable>
              {page === "info" && Number.isFinite(store.location?.lat) && Number.isFinite(store.location?.lng) && (
                <Pressable accessibilityRole="link" accessibilityLabel="Abrir ubicación en el mapa" onPress={() => run(() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${store.location.lat},${store.location.lng}`))}>
                  <Ionicons name="map-outline" size={22} color="#2563eb" />
                </Pressable>
              )}
              <Pressable accessibilityRole="button" accessibilityLabel={store.favorite ? "Quitar de favoritas" : "Añadir a favoritas"} onPress={() => toggleFavorite(store)}>
                <Ionicons name={store.favorite ? "star" : "star-outline"} size={23} color={store.favorite ? "#b45309" : "#64748b"} />
              </Pressable>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function ScannedProductForm({ result, onSave, busy, onRetry, onDelete, onCancel }) {
  const [draft, setDraft] = useState(result.product);
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState("");

  const search = async () => {
    setFeedback("");
    const opened = await searchScannedProductWithAi(draft.barcode, draft.productType);
    if (!opened.ok) setFeedback("No se pudo abrir Google Modo IA. Comprueba los permisos del navegador.");
  };

  const applyAnswer = () => {
    try {
      const fields = parseScannedProductAnswer(answer, draft.barcode);
      if (!fields.name) throw new Error("La respuesta no incluye un nombre. Puedes escribirlo manualmente.");
      setDraft((current) => ({ ...current, ...fields }));
      setFeedback("Datos cargados. Revísalos antes de guardar.");
    } catch (error) {
      setFeedback(error instanceof SyntaxError ? "El texto pegado no es un JSON válido." : error.message);
    }
  };

  return (
    <View style={styles.manual}>
      {SCAN_PRODUCT_FIELDS.map(([field, label]) => (
        <View key={field}>
          <Text style={styles.description}>{label}</Text>
          <TextInput
            placeholderTextColor={COLORS.textSoft}
            accessibilityLabel={label}
            editable={!busy}
            style={[styles.input, field === "notes" && styles.productNotesInput]}
            multiline={field === "notes"}
            autoCapitalize={field === "url" || field === "imageUrl" ? "none" : "sentences"}
            value={typeof draft[field] === "string" ? draft[field] : ""}
            onChangeText={(value) => setDraft((current) => ({ ...current, [field]: value }))}
          />
        </View>
      ))}
      {result.showAi ? (
        <>
          <UtilityCard icon="sparkles-outline" title="Buscar con Google Modo IA" disabled={busy} onPress={search} />
          {result.error ? (
            <UtilityCard icon="refresh-outline" title="Reintentar consulta" disabled={busy} onPress={onRetry} />
          ) : null}
          <TextInput
            placeholderTextColor={COLORS.textSoft}
            accessibilityLabel="Respuesta JSON de Google Modo IA"
            placeholder="Pega aquí el JSON de Google Modo IA"
            style={styles.input}
            multiline
            value={answer}
            onChangeText={setAnswer}
          />
          <UtilityCard icon="document-text-outline" title="Rellenar ficha con JSON" disabled={busy || !answer.trim()} onPress={applyAnswer} />
        </>
      ) : null}
      {feedback ? <Text accessibilityLiveRegion="polite">{feedback}</Text> : null}
      <View style={[styles.row, styles.productFormActions]}>
        <Pressable
          accessibilityRole="button"
          disabled={busy || !draft.name?.trim()}
          onPress={() => onSave(draft)}
          style={[styles.formAction, styles.formActionPrimary, (busy || !draft.name?.trim()) && styles.formActionDisabled]}
        >
          <Text style={[styles.buttonText, styles.selectedText]}>Guardar</Text>
        </Pressable>
        {onDelete ? (
          <Pressable accessibilityRole="button" disabled={busy} onPress={onDelete}
            style={[styles.formAction, styles.formActionDanger, busy && styles.formActionDisabled]}>
            <Text style={[styles.buttonText, styles.destructiveText]}>Borrar</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" disabled={busy} onPress={onCancel}
          style={[styles.formAction, busy && styles.formActionDisabled]}>
          <Text style={styles.buttonText}>Cancelar</Text>
        </Pressable>
      </View>
    </View>
  );
}

function ScannerHistoryCard({ item, disabled, onEdit }) {
  const imageUrl = normalizeUrl(getScannedProductImageUrl(item));
  const thumbnailUrl = normalizeUrl(item.thumbnailUri || item.thumbnail_uri || item.thumbnailUrl);
  const [images, setImages] = useState([]);
  const [imageIndex, setImageIndex] = useState(0);
  const imageUri = images[imageIndex];

  useEffect(() => {
    let active = true;
    const objectUrls = [];
    setImages([]);
    setImageIndex(0);

    const asUri = (image) => {
      if (!image) return null;
      if (typeof image === "string") return image;
      const uri = URL.createObjectURL(image);
      objectUrls.push(uri);
      return uri;
    };

    async function loadImage() {
      const local = Platform.OS === "web"
        ? await getProductImages(item.barcode).catch(() => null)
        : null;
      if (!active) return;

      // Prefer the full local photograph over the old 128 px thumbnail.
      const localUri = asUri(local?.detail?.blob || local?.thumbnail?.blob);
      if (localUri) {
        const smallUri = local?.detail?.blob && local?.thumbnail?.blob
          ? asUri(local.thumbnail.blob) : null;
        setImages([...new Set([localUri, smallUri, imageUrl, thumbnailUrl].filter(Boolean))]);
        return;
      }

      // The persisted thumbnail is generated from the best available remote
      // image; a direct URL remains usable if IndexedDB or CORS blocks caching.
      const cached = imageUrl
        ? await getScannerCardThumbnail(imageUrl).catch(() => null)
        : null;
      if (!active) return;
      const cachedUri = asUri(cached);
      setImages([...new Set([cachedUri, imageUrl, thumbnailUrl].filter(Boolean))]);
    }

    loadImage().catch(() => {
      if (active) setImages([...new Set([imageUrl, thumbnailUrl].filter(Boolean))]);
    });
    return () => {
      active = false;
      objectUrls.forEach((uri) => URL.revokeObjectURL(uri));
    };
  }, [item.barcode, item.updatedAt, imageUrl, thumbnailUrl]);

  return (
    <View style={[styles.card, styles.scannerHistoryCard]}>
      <Pressable accessibilityRole="button" disabled={disabled} onPress={onEdit} style={styles.scannerHistoryEdit}>
        <View style={styles.scannerHistoryMedia}>
          {imageUri ? (
            <Image source={{ uri: imageUri }} style={styles.scannerHistoryImage}
              contentFit="contain"
              cachePolicy={imageUri.startsWith("blob:") ? "memory" : "memory-disk"}
              recyclingKey={`${item.barcode}:${imageUri}`}
              onError={() => setImageIndex((index) => index === imageIndex ? index + 1 : index)} />
          ) : (
            <Ionicons name="barcode-outline" size={28} color="#94a3b8" />
          )}
        </View>
        <View style={[styles.copy, styles.scannerHistoryCopy]}>
          <Text style={styles.label} numberOfLines={2}>{item.name || "Producto sin identificar"}</Text>
          <Text style={styles.description} numberOfLines={1}>{item.barcode}{item.brand ? ` · ${item.brand}` : ""}</Text>
        </View>
        <Ionicons name="chevron-forward" size={19} color="#64748b" />
      </Pressable>
    </View>
  );
}

function normalizeHistorySearch(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function NodeScannerUtility({ accessToken, onCamera, onLookup, hint, isAdmin, scannedProduct, scanBusy, syncHistory, onDismissProduct, onScrollToTop, scrollRef, compactWeb }) {
  const historyList = React.useRef(null);
  const [history, setHistory] = useState(null);
  const [historySearch, setHistorySearch] = useState("");
  const [historySearchFocused, setHistorySearchFocused] = useState(false);
  const [editingBarcode, setEditingBarcode] = useState(null);
  const historyTerms = normalizeHistorySearch(historySearch).trim().split(/\s+/).filter(Boolean);
  const visibleHistory = historyTerms.length ? (history ?? []).filter((item) => {
    const searchable = normalizeHistorySearch([
      item.barcode,
      ...SCAN_PRODUCT_FIELDS.map(([field]) => item[field]),
      item.productUrl,
      item.description,
      item.title,
    ].join(" "));
    return historyTerms.every((term) => searchable.includes(term));
  }) : (history ?? []);

  const [barcode, setBarcode] = useState("");
  const [type, setType] = useState(DEFAULT_PRODUCT_SEARCH_TYPE);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const historyProduct = history?.find((item) => item.barcode === editingBarcode);
  const editorResult = historyProduct
    ? {
        product: { ...historyProduct, url: historyProduct.url ?? historyProduct.productUrl ?? "" },
        showAi: !historyProduct.name && /^\d{8,14}$/.test(historyProduct.barcode),
      }
    : history ? null : scannedProduct;
  const editorBarcode = editorResult?.product.barcode;

  useEffect(() => {
    if (editorBarcode) onScrollToTop();
  }, [editorBarcode, onScrollToTop]);

  const closeEditor = () => {
    if (historyProduct) setEditingBarcode(null);
    else onDismissProduct();
  };

  async function run(action) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try { await action(); }
    catch (error) { setMessage(error?.message || "No se pudo completar la operación."); }
    finally { setBusy(false); }
  }

  async function loadHistory({ forExport = false } = {}) {
    const local = await getScannedHistory({ strict: forExport });
    try {
      const remote = forExport
        ? await nodeScanHistoryApi.listAll(accessToken)
        : await nodeScanHistoryApi.list(accessToken, 300);
      return combineScannerProducts(local, remote);
    } catch (error) {
      if (!local.length || (forExport && syncHistory)) throw error;
      setMessage(forExport
        ? "JSON exportado con las fichas del dispositivo. No se pudo consultar el servidor."
        : "Solo se pudo consultar el historial del dispositivo.");
      return local;
    }
  }

  async function importProducts() {
    const entries = await readTransfer(SCANNER_PRODUCT_FORMAT, "products");
    if (!entries) return;
    const updatedAt = new Date().toISOString();
    const products = prepareScannerImport(entries).map((product) => ({ ...product, updatedAt }));
    await importScannedHistory(products);

    let synced = 0;
    let syncError;
    if (syncHistory) {
      try {
        for (const product of products) {
          await nodeScanHistoryApi.sync(accessToken, product);
          synced += 1;
        }
      } catch (error) {
        syncError = error;
      }
    }

    if (history) setHistory(await loadHistory());
    const summary = `${products.length} productos importados en este dispositivo.`;
    setMessage(syncError
      ? `${summary} ${synced} sincronizados antes del error. ${syncError.message}`
      : syncHistory ? `${summary} ${synced} sincronizados.` : summary);
  }

  const saveProduct = (draft, fromHistory, upload) => run(async () => {
    const fields = Object.fromEntries(SCAN_PRODUCT_FIELDS.map(([field]) => [
      field, typeof draft[field] === "string" ? draft[field].trim() : "",
    ]));
    const saved = await updateScannedEntry(draft.barcode, { ...draft, ...fields, productUrl: fields.url });
    const persisted = await getScannedEntryByBarcode(draft.barcode);
    if (!persisted || Object.entries(fields).some(([field, value]) => persisted[field] !== value)) {
      throw new Error("No se pudo guardar la ficha en el almacenamiento del dispositivo.");
    }
    if (fromHistory) {
      setHistory((items) => items.map((item) =>
        item.barcode === saved.barcode ? { ...item, ...saved } : item
      ));
    }
    if (upload && !syncHistory) {
      try {
        await nodeScanHistoryApi.saveCode(accessToken, saved.barcode);
      } catch {
        setMessage("Ficha guardada en el dispositivo. No se pudo confirmar el guardado del código en el servidor.");
        return;
      }
    }
    if (upload && syncHistory) {
      try {
        const payload = {
          ...fields, barcode: saved.barcode, productUrl: fields.url, scannedAt: saved.scannedAt,
        };
        if (fromHistory) {
          await nodeScanHistoryApi.sync(accessToken, { ...payload, scanCount: draft.scanCount });
        } else {
          await nodeScanHistoryApi.save(accessToken, payload);
        }
      } catch (error) {
        setMessage(`Ficha guardada en este dispositivo. No se pudo sincronizar: ${error.message}`);
        return;
      }
    }
    closeEditor();
    setMessage(!upload ? "Ficha guardada en este dispositivo." : syncHistory
      ? "Ficha guardada y sincronizada." : "Ficha local guardada y código disponible en tu historial del servidor.");
  });

  const confirmDeleteProduct = (item) => {
    safeAlert("Borrar producto", "¿Quieres borrar esta ficha del historial de escaneos?", [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Borrar",
        style: "destructive",
        onPress: () => run(async () => {
          await nodeScanHistoryApi.remove(accessToken, item.barcode);
          await removeScannedItem(item.barcode);
          if (await getScannedEntryByBarcode(item.barcode)) {
            throw new Error("No se pudo borrar la copia de este dispositivo. Vuelve a intentarlo.");
          }
          setHistory((items) => items?.filter((entry) => entry.barcode !== item.barcode) ?? null);
          setEditingBarcode(null);
          if (scannedProduct?.product.barcode === item.barcode) onDismissProduct();
          setMessage("Ficha borrada del historial.");
        }),
      },
    ]);
  };

  const scrollProps = {
    ref: scrollRef,
    keyboardShouldPersistTaps: "handled",
    contentContainerStyle: [styles.screen, styles.scannerContent, compactWeb && styles.scannerCompact],
  };
  if (editorResult) {
    return (
      <ScrollView {...scrollProps}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Volver"
            disabled={busy || scanBusy} onPress={() => { closeEditor(); setMessage(""); }}
            style={styles.icon}>
            <Ionicons name="arrow-back" size={23} color="#172033" />
          </Pressable>
          <View style={styles.copy}>
            <Text accessibilityRole="header" style={styles.title}>Ficha del producto</Text>
            <Text style={styles.description}>{editorBarcode}</Text>
          </View>
        </View>
        {message || (!historyProduct && hint) ? (
          <Text accessibilityLiveRegion="polite">{message || hint}</Text>
        ) : null}
        <ScannedProductForm
          key={editorBarcode}
          result={editorResult}
          busy={busy || scanBusy}
          onSave={(draft) => safeAlert("¿Dónde quieres guardar el producto?",
            `Código ${draft.barcode}. La ficha se guardará en este dispositivo. ¿Quieres guardar también ${syncHistory ? "la ficha completa, incluidas las notas y los enlaces" : "el código y la fecha"} en tu historial privado de Shopp en el servidor?`,
            [
              { text: "Cancelar", style: "cancel" },
              { text: "Solo en este dispositivo", onPress: () => saveProduct(draft, Boolean(historyProduct), false) },
              { text: syncHistory ? "Sincronizar ficha" : "Guardar también el código", onPress: () => saveProduct(draft, Boolean(historyProduct), true) },
            ])}
          onDelete={historyProduct ? () => confirmDeleteProduct(historyProduct) : undefined}
          onCancel={() => { closeEditor(); setMessage(""); }}
          onRetry={() => onLookup({ data: editorBarcode }).catch((error) => setMessage(error.message))}
        />
      </ScrollView>
    );
  }

  const importJson = () => run(importProducts);
  const exportJson = () => run(async () => exportTransfer(
    SCANNER_PRODUCT_FORMAT, "products", await loadHistory({ forExport: true }),
  ));
  if (!history) return (
    <ScrollView {...scrollProps}>
      <UtilityHeader title="Escáner" subtitle="Escanea productos o tarjetas musicales con QR."
        busy={busy} onImport={importJson} onExport={exportJson} />
      {message ? <Text accessibilityLiveRegion="polite">{message}</Text> : null}
          <UtilityCard icon="barcode-outline" title="Escanear nuevo producto" subtitle="Abre la cámara para leer un código de barras." disabled={busy || scanBusy} onPress={() => onCamera("barcode")} />
          <UtilityCard icon="musical-notes-outline" title="Escanear QR de música" subtitle="Abre el enlace de YouTube de la tarjeta musical." disabled={busy || scanBusy} onPress={() => onCamera("music")} />
          {isAdmin && (
            <View style={styles.manual}>
              <Text style={styles.label}>Introducir código manualmente</Text>
              <View style={styles.row}>
                {PRODUCT_SEARCH_TYPES.map(({ value: id, label }) =>
                  <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: id === type }} onPress={() => setType(id)} style={[styles.button, id === type && styles.selected]}>
                    <Text style={[styles.buttonText, id === type && styles.selectedText]}>{label}</Text>
                  </Pressable>
                )}
              </View>
              <TextInput placeholderTextColor={COLORS.textSoft} accessibilityLabel="Información adicional" placeholder="Información adicional opcional" style={styles.input} value={notes} onChangeText={setNotes} />
              <TextInput placeholderTextColor={COLORS.textSoft} accessibilityLabel="Código de barras" placeholder="Código de barras" keyboardType="numeric" style={styles.input} value={barcode} onChangeText={setBarcode} />
              <UtilityCard icon="arrow-forward" title="Continuar" disabled={busy || scanBusy || !barcode.trim()} onPress={() => run(() => onLookup({ data: barcode, productType: type, notes: notes.trim() }))} />
            </View>
          )}
          {hint ? <Text accessibilityLiveRegion="polite" style={styles.description}>{hint}</Text> : null}
          <UtilityCard icon="time-outline" title="Historial de escaneos" subtitle="Ver productos y códigos escaneados." disabled={busy} onPress={() => run(async () => setHistory(await loadHistory()))} />
    </ScrollView>
  );

  const leaveHistory = () => {
    setMessage("");
    setEditingBarcode(null);
    setHistorySearch("");
    setHistorySearchFocused(false);
    setHistory(null);
  };
  return (
    <View style={styles.historyLayout}>
      <View style={styles.historyHeading}>
        <Pressable accessibilityRole="button" accessibilityLabel="Volver al Escáner"
          style={styles.detailIcon} disabled={busy} onPress={leaveHistory}>
          <Ionicons name="arrow-back" size={24} color="#172033" />
        </Pressable>
        <Text accessibilityRole="header" style={[styles.title, { flex: 1, fontSize: 24 }]}>Productos escaneados</Text>
      </View>
          <View>
            <View style={[styles.historySearchBar, historySearchFocused && styles.historySearchFocused]}>
              <View style={styles.historySearchIcon}>
                <Ionicons name="search-outline" size={21} color="#64748b" />
              </View>
              <TextInput
                accessibilityLabel="Buscar productos"
                accessibilityHint="Busca por nombre, marca, código de barras o datos de la ficha."
                placeholder="Buscar productos…"
                placeholderTextColor={COLORS.textSoft}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                value={historySearch}
                onChangeText={value => { setHistorySearch(value); historyList.current?.scrollToOffset({offset:0,animated:false}); }}
                onFocus={() => setHistorySearchFocused(true)}
                onBlur={() => setHistorySearchFocused(false)}
                style={styles.historySearchInput}
              />
              {historySearch ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Limpiar búsqueda"
                  onPress={() => { setHistorySearch(""); historyList.current?.scrollToOffset({offset:0,animated:false}); }} style={styles.historySearchIcon}>
                  <Ionicons name="close-circle" size={21} color="#64748b" />
                </Pressable>
              ) : null}
            </View>
            <Text accessibilityLiveRegion="polite" style={styles.historySearchCount}>
              {historyTerms.length ? `${visibleHistory.length} de ${history.length} productos`
                : `${history.length} ${history.length === 1 ? "producto" : "productos"}`}
            </Text>
          </View>
      {message ? <Text numberOfLines={2} accessibilityLiveRegion="polite">{message}</Text> : null}
      <FlatList ref={historyList} style={{flex:1,minHeight:0}} keyboardShouldPersistTaps="handled"
        data={visibleHistory} extraData={busy} keyExtractor={item => String(item.barcode)}
        initialNumToRender={8} maxToRenderPerBatch={6} windowSize={5}
        ListEmptyComponent={<Text>{history.length ? "No hay productos que coincidan con la búsqueda." : "No hay escaneos guardados."}</Text>}
        renderItem={({item}) => (
          <ScannerHistoryCard item={item} disabled={busy}
            onEdit={() => { setMessage(""); setEditingBarcode(item.barcode); }} />
        )} />
    </View>
  );
}

export function NodeSettingsUtility({ user, onProfile, onDashboard, onStoreCatalog, onSignOut, children }) {
  const displayName = [user.name, user.alias].find(value =>
    value?.trim() && value.trim().toLowerCase() !== user.email?.trim().toLowerCase()
  );
  const compactHeader = useWindowDimensions().width < 620;
  const { language, setLanguage } = useI18n();
  const confirmSignOut = () => {
    safeAlert("¿Cerrar sesión?", "", [
      { text: "Cancelar", style: "cancel" },
      { text: "Cerrar sesión", style: "destructive", onPress: onSignOut },
    ]);
  };
  return (
    <ScrollView style={styles.settings} contentContainerStyle={styles.settingsContent}>
      <View style={[styles.header, compactHeader && { flexDirection: "column", alignItems: "stretch", gap: 5, paddingBottom: 10 }]}>
        <View style={!compactHeader && { flex: 1, minWidth: 200 }}>
          <Text style={styles.title}>Ajustes</Text>
          <Text style={styles.description}>Cuenta y configuración de Shopp</Text>
        </View>
        <VersionStatus key={user.id} compact={compactHeader} />
      </View>
      <AccountStatus key={user.id} compact={compactHeader} cardStyle={styles.card}>
        <View style={styles.icon}><Ionicons name="person-outline" size={24} color="#2563eb" /></View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.label} selectable>{displayName || user.email}</Text>
          {!!displayName && !!user.email && <Text style={styles.description} selectable>{user.email}</Text>}
        </View>
      </AccountStatus>
      <UtilityCard icon="person-circle-outline" title="Mi perfil" subtitle="Editar tus datos y opciones de la cuenta" onPress={onProfile} />
      {user.role === "admin" && <UtilityCard icon="speedometer-outline" title="Panel del servidor" subtitle="Gestión de usuarios y revisión de productos" onPress={onDashboard} />}
      {user.role === "admin" && (
        <>
          <UtilityCard icon="document-text-outline" title="Catálogo de supermercados" subtitle="Importar y exportar supermercados en JSON" onPress={onStoreCatalog} />
        </>
      )}
      <UtilityCard icon="language-outline" title="Idioma de la aplicación" subtitle={language === "en" ? "English · Cambiar a Español" : "Español · Cambiar a English"} onPress={() => setLanguage(language === "en" ? "es" : "en")} />
      <UtilityCard icon="log-out-outline" title="Cerrar sesión" onPress={confirmSignOut} destructive />
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { gap: 14 },
  detailHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 6, backgroundColor: "#fcf8ee", borderRadius: 12 },
  detailIcon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  detailHeading: { flexDirection: "row", alignItems: "center", gap: 8 },
  detailName: { flex: 1, color: "#172033", fontSize: 24, fontWeight: "800" },
  detailMap: { height: 200, borderRadius: 12, overflow: "hidden", backgroundColor: "#eef0f2" },
  mapPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center", gap: 6 },
  mapAction: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 44, borderRadius: 9, padding: 8 },
  mapSecondary: { borderWidth: 1, borderColor: "#1a73e8" },
  mapSecondaryText: { color: "#1a73e8", fontWeight: "700" },
  mapPrimary: { backgroundColor: "#1769d2" },
  mapPrimaryText: { color: "#fff", fontWeight: "700" },
  settings: { flex: 1, backgroundColor: "#f4f7fc" },
  settingsContent: { width: "100%", maxWidth: 920, alignSelf: "center", padding: 22, gap: 14 },
  header: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: "#e2e8f0" },
  title: { color: "#172033", fontSize: 29, fontWeight: "800" },
  card: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 72, padding: 14, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 17 },
  destructiveCard: { borderColor: "#b91c1c" },
  destructiveText: { color: "#b91c1c" },
  copy: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  icon: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#eef2f6" },
  label: { color: "#172033", fontSize: 16, fontWeight: "800" },
  description: { color: "#64748b", fontSize: 14, marginTop: 4 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  button: { padding: 10, borderWidth: 1, borderColor: "#bfdbfe", borderRadius: 10, backgroundColor: "#eff6ff" },
  buttonText: { fontWeight: "750", color: "#1d4ed8" },
  scannerContent: { width: "100%", maxWidth: 920, alignSelf: "center", padding: 22, paddingBottom: 40 },
  scannerCompact: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 24 },
  historyLayout: { flex: 1, minHeight: 0, width: "100%", maxWidth: 644, alignSelf: "center", paddingHorizontal: 12, paddingTop: 4, gap: 8 },
  historyHeading: { flexDirection: "row", alignItems: "center", gap: 4 },
  scannerHistoryCard: { padding: 0, marginBottom: 8, borderRadius: 0, overflow: "hidden", width: "100%" },
  scannerHistoryEdit: { flex: 1, minWidth: 0, height: 96, flexDirection: "row", alignItems: "center", gap: 10, paddingRight: 6 },
  scannerHistoryMedia: { height: 96, width: 96, flexShrink: 0, alignItems: "center", justifyContent: "center", backgroundColor: "#fff" },
  scannerHistoryImage: { width: "100%", height: "100%" },
  scannerHistoryCopy: { flex: 1, minWidth: 0 },
  historySearchBar: { flexDirection: "row", alignItems: "center", minHeight: 48, borderWidth: 1, borderColor: "#cbd5e1", backgroundColor: "#fff" },
  historySearchFocused: { borderColor: "#64748b" },
  historySearchIcon: { width: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  historySearchInput: { flex: 1, minWidth: 0, minHeight: 44, paddingRight: 10, paddingVertical: 8, color: "#172033", fontSize: 16, ...Platform.select({ web: { outlineStyle: "none", boxShadow: "none" } }) },
  historySearchCount: { marginTop: 5, textAlign: "center", color: "#475569", fontWeight: "700" },
  productNotesInput: { minHeight: 128, textAlignVertical: "top" },
  productFormActions: { justifyContent: "flex-end" },
  formAction: { minHeight: 44, paddingHorizontal: 14, justifyContent: "center", borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 9, backgroundColor: "#fff" },
  formActionPrimary: { backgroundColor: "#1d4ed8", borderColor: "#1d4ed8" },
  formActionDanger: { backgroundColor: "#fff", borderColor: "#fca5a5" },
  formActionDisabled: { opacity: 0.55 },
  selected: { backgroundColor: "#6d28d9", borderColor: "#6d28d9" },
  selectedText: { color: "#fff" },
  manual: { gap: 10, borderWidth: 1, borderColor: "#ddd6fe", borderRadius: 17, backgroundColor: "#fff", padding: 14 },
  input: { minHeight: 44, padding: 10, color: "#172033", backgroundColor: "#fff", borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 10 },
});
