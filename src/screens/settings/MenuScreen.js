import MusicScanner from "../playlist/MusicScanner";
import { getUserScopedStorageKey } from "@/src/storage/storageKeys";
import { parseTransfer, readShoppingBackup } from "@/src/services/jsonTransfer";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Linking,
  Modal,
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { I18nText as Text, useI18n } from "@/src/i18n";

import { useFocusEffect } from "@react-navigation/native";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";

import { useShoppAuthActions } from "@/src/hooks/useShoppAuth";
import { useCurrentUser } from "@/src/hooks/useCurrentUser";
import { useConvex } from "convex/react";

import { StatusBar } from "expo-status-bar";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useCameraPermissions, useMicrophonePermissions } from "expo-camera";
import * as Location from "expo-location";

import { ROUTES } from "@/src/navigation/ROUTES";
import { safeAlert } from "@/src/components/ui/alert/safeAlert";
import { buildHeaderConfig } from "@/src/utils/layout/headerStyles";

import {
  clearActiveLists,
  clearArchivedLists,
  clearPurchaseHistory,
  clearStorage,
  STORAGE_KEYS,
  storage,
} from "@/src/storage";

import { JSON_EXPORT_UTILITIES, saveUtilityJson } from "@/src/services/exportUtilityJson";
import { useScannedHistoryStorage } from "@/src/hooks/useScannedHistoryStorage";
import { getScannedHistory as readLocalScans, saveScannedHistory as writeLocalScans } from "@/src/services/scannerHistory";
import { useLists } from "@/src/context/ListsContext";
import { useStores } from "@/src/context/StoresContext";
import {
  buildCompleteBackupFilename,
  exportCompleteBackup,
  restoreCompleteBackup,
} from "@/src/services/backupZip";
import {
  DEFAULT_SEARCH_SETTINGS,
  getSearchSettings,
} from "@/src/storage/settingsStorage";
import { SEARCH_ENGINES } from "@/src/constants/searchEngines";

// Iconos propios de cada utilidad; no afectan a la generación de JSON.
const UTILITY_EXPORT_ICONS = {
  biblioteca: "book-outline",
  music: "musical-notes-outline",
  classic: "disc-outline",
  tutoriales: "school-outline",
  noticias: "newspaper-outline",
  escaneos: "barcode-outline",
  "listas-compra": "cart-outline",
  "historial-compras": "receipt-outline",
  "listas-archivadas": "archive-outline",
};

const USER_EXPORT_VERSION = 1;

const EXPORT_STORAGE_KEYS = {
  userProfile: "user_profile",
  shoppingLists: "shopping_lists",
  archivedLists: "archived_lists",
  purchaseHistory: "purchase_history",
  scanHistory: "scanner_history_v1",
};

const CAMERA_GRANTED_STORAGE_KEY = "shopp:web-camera-access-granted";
const MICROPHONE_GRANTED_STORAGE_KEY = "shopp:web-microphone-access-granted";

function buildProductSearchEngineSubtitle(settings) {
  const engineId =
    settings?.selectedProductEngine ||
    settings?.generalEngine ||
    DEFAULT_SEARCH_SETTINGS?.selectedProductEngine ||
    DEFAULT_SEARCH_SETTINGS?.generalEngine ||
    "google";
  const engine = SEARCH_ENGINES?.[engineId];
  const engineLabel = engine?.label || engine?.name || engineId;

  return `Motor activo: ${engineLabel}`;
}

const ADMIN_EMAIL = "info@ramshopp.com";
const IMPORT_ITEMS_CHUNK_SIZE = 150;

function getFrontendName() {
  const configuredName = process.env.EXPO_PUBLIC_NETLIFY_SITE_NAME?.trim();
  if (configuredName) return configuredName;

  if (Platform.OS === "web" && typeof window !== "undefined") {
    const hostname = window.location.hostname;

    if (hostname.endsWith(".netlify.app")) {
      return hostname.slice(0, -".netlify.app".length);
    }

    if (hostname && hostname !== "localhost" && hostname !== "127.0.0.1") {
      return hostname;
    }
  }

  return "Shopp";
}

const FRONTEND_NAME = getFrontendName();
const APP_VERSION = process.env.EXPO_PUBLIC_APP_VERSION?.trim() || "1.0.0";

function buildImportBatchId() {
  return `async-storage-items-${Date.now().toString(36)}`;
}

function normalizeImportNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function normalizeImportString(value) {
  const text = String(value ?? "").trim();
  return text || undefined;
}

function sanitizeImportValue(value) {
  try {
    return JSON.parse(JSON.stringify(value ?? null));
  } catch (error) {
    return null;
  }
}

function buildImportKey(list, item, listIndex, itemIndex) {
  const listId = normalizeImportString(list?.id) || `list-${listIndex}`;
  const itemId = normalizeImportString(item?.id) || `item-${itemIndex}`;
  const barcode = normalizeImportString(item?.barcode) || "no-barcode";
  const name = normalizeImportString(item?.name) || "no-name";

  return [listId, itemId, barcode, name].join(":");
}

function buildImportItemsFromLists(lists) {
  if (!Array.isArray(lists)) {
    return [];
  }

  return lists.flatMap((list, listIndex) => {
    const items = Array.isArray(list?.items) ? list.items : [];

    const { items: ignoredItems, ...metadata } = list || {};
    return items.map((item, itemIndex) => ({
      importKey: buildImportKey(list, item, listIndex, itemIndex),

      listId: normalizeImportString(list?.id),
      listName: normalizeImportString(list?.name),
      listArchived: list?.archived === true,
      listCreatedAt: normalizeImportNumber(list?.createdAt),
      listArchivedAt:
        list?.archivedAt === null
          ? null
          : normalizeImportNumber(list?.archivedAt),
      storeId: list?.storeId ?? null,

      itemId: normalizeImportString(item?.id),
      name: normalizeImportString(item?.name),
      barcode: normalizeImportString(item?.barcode),
      quantity: normalizeImportNumber(
        item?.quantity ?? item?.qty ?? item?.priceInfo?.qty,
      ),
      unit: normalizeImportString(item?.unit ?? item?.priceInfo?.unit),
      unitPrice: normalizeImportNumber(
        item?.unitPrice ?? item?.price ?? item?.priceInfo?.unitPrice,
      ),
      checked: item?.checked === true,

      categoryId: item?.categoryId ?? null,
      categoryName: item?.categoryName ?? null,
      subcategoryId: item?.subcategoryId ?? null,
      subcategoryName: item?.subcategoryName ?? null,

      rawList: sanitizeImportValue(metadata),
      rawItem: sanitizeImportValue(item),
    }));
  });
}

function chunkArray(items, size) {
  const chunks = [];

  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }

  return chunks;
}

function getPermissionLabel(permission) {
  if (!permission) return "Comprobando...";

  if (permission.granted) return "Concedido";
  if (permission.canAskAgain === false) return "Bloqueado";
  if (permission.status === "denied") return "Denegado";

  return "No solicitado";
}

function getPermissionColor(permission) {
  if (!permission) return "#64748b";

  if (permission.granted) return "#16a34a";
  if (permission.canAskAgain === false) return "#dc2626";
  if (permission.status === "denied") return "#f97316";

  return "#64748b";
}

function safeJsonParse(value, fallbackValue) {
  try {
    if (!value) return fallbackValue;
    return JSON.parse(value);
  } catch (error) {
    console.warn("[MenuScreen] JSON parse error", error);
    return fallbackValue;
  }
}

async function getStoredJson(key, fallbackValue) {
  try {
    const value = await storage.getJSON(key, fallbackValue);
    if (typeof value === "string") {
      return safeJsonParse(value, fallbackValue);
    }
    return value ?? fallbackValue;
  } catch (error) {
    console.warn("[MenuScreen] storage read error", error);
    return fallbackValue;
  }
}

function buildExportFilename() {
  const now = new Date();

  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const hh = String(now.getHours()).padStart(2, "0");
  const min = String(now.getMinutes()).padStart(2, "0");

  return `shopp-user-export-${yyyy}${mm}${dd}-${hh}${min}.json`;
}

function normalizeExportFilename(value) {
  const cleaned = String(value || "")
    .trim()
    .replace(/[\\/:*?\"<>|]+/g, "-")
    .replace(/\s+/g, " ");
  const base = cleaned || buildExportFilename().replace(/\.json$/i, "");
  return base.toLowerCase().endsWith(".json") ? base : `${base}.json`;
}

async function requestExportDestination(
  filename,
  {
    description = "Datos de Shopp (JSON)",
    mimeType = "application/json",
    extension = ".json",
  } = {},
) {
  if (
    Platform.OS === "web" &&
    typeof window !== "undefined" &&
    typeof window.showSaveFilePicker === "function"
  ) {
    const handle = await window.showSaveFilePicker({
      suggestedName: filename,
      types: [{
        description,
        accept: { [mimeType]: [extension] },
      }],
    });
    return { kind: "web", handle };
  }

  if (
    Platform.OS === "android" &&
    FileSystem.StorageAccessFramework?.requestDirectoryPermissionsAsync
  ) {
    const permission =
      await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    return permission.granted && permission.directoryUri
      ? { kind: "android", directoryUri: permission.directoryUri }
      : { cancelled: true };
  }

  return null;
}

function downloadJsonOnWeb(filename, jsonString) {
  if (typeof document === "undefined") {
    throw new Error("document is not available");
  }

  const blob = new Blob([jsonString], {
    type: "application/json;charset=utf-8",
  });

  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = filename;

  document.body.appendChild(link);
  link.click();

  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

async function exportUserDataToJsonFile({
  currentUser,
  activeLists,
  archivedLists,
  purchaseHistory,
  getScannedHistory,
  filename: requestedFilename,
  destination,
  nodeMode,
}) {
  const scanHistory = await getScannedHistory({ strict: true });
  const profile = currentUser?.profile ?? null;

  const exportData = {
    app: "Shopp",
    type: "user-data-export",
    version: USER_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),

    user: {
      id: currentUser?._id ? String(currentUser._id) : null,
      username:
        profile?.alias ?? currentUser?.name ?? currentUser?.email ?? null,
      name: currentUser?.name ?? null,
      email: currentUser?.email ?? null,
      profile,
    },

    data: {
      purchaseHistory: Array.isArray(purchaseHistory) ? purchaseHistory : [],
      shoppingLists: Array.isArray(activeLists) ? activeLists : [],
      archivedLists: Array.isArray(archivedLists) ? archivedLists : [],
      scanHistory: Array.isArray(scanHistory) ? scanHistory : [],
    },

    meta: {
      platform: Platform.OS,
      sources: {
        user: nodeMode ? "Cuenta Node.js" : "Convex Auth y perfil",
        shoppingLists: nodeMode ? "PostgreSQL" : "ListsContext (almacenamiento local por usuario)",
        archivedLists: nodeMode ? "PostgreSQL" : "ListsContext (almacenamiento local por usuario)",
        purchaseHistory: "Derivado de las listas archivadas",
        scanHistory: nodeMode ? "PostgreSQL" : "Historial local con sincronización opcional",
      },
    },
  };

  const filename = normalizeExportFilename(requestedFilename);
  const jsonString = JSON.stringify(exportData, null, 2);

  if (destination?.kind === "web" && destination.handle?.createWritable) {
    const writable = await destination.handle.createWritable();
    await writable.write(jsonString);
    await writable.close();
    return { ok: true, filename: destination.handle.name, platform: "web", selectedFolder: true };
  }

  if (destination?.kind === "android" && destination.directoryUri) {
    const fileUri = await FileSystem.StorageAccessFramework.createFileAsync(
      destination.directoryUri,
      filename,
      "application/json",
    );
    await FileSystem.writeAsStringAsync(fileUri, jsonString, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    return { ok: true, filename, platform: "android", selectedFolder: true };
  }

  if (Platform.OS === "web") {
    downloadJsonOnWeb(filename, jsonString);

    return {
      ok: true,
      filename,
      platform: "web",
      shared: false,
      fileUri: null,
    };
  }

  const fileUri = `${FileSystem.documentDirectory}${filename}`;

  await FileSystem.writeAsStringAsync(fileUri, jsonString, {
    encoding: FileSystem.EncodingType.UTF8,
  });

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(fileUri, {
      mimeType: "application/json",
      dialogTitle: "Guardar datos de Shopp",
    });
  }

  return {
    ok: true,
    filename,
    platform: Platform.OS,
    shared: false,
    fileUri,
  };
}

function getGrantedPermissionMessage() {
  if (Platform.OS === "web") {
    return "El permiso ya está concedido. Para volver a preguntar, revócalo desde los permisos del sitio: pulsa el icono junto a la URL, cambia el permiso a bloquear o preguntar, y recarga la página.";
  }

  return "El permiso ya está concedido. Android/iOS no permiten anularlo desde la app para volver a mostrar el diálogo del sistema. Puedes revocarlo manualmente desde Ajustes y después volver a tocar esta opción.";
}

function getBlockedPermissionMessage() {
  if (Platform.OS === "web") {
    return "El permiso está bloqueado en el navegador. Para cambiarlo, pulsa el icono de permisos junto a la URL y habilita el acceso desde los ajustes del sitio.";
  }

  return "El permiso está bloqueado para Shopp. Para cambiarlo, abre los ajustes del sistema y habilita el permiso manualmente.";
}

function getOpenSettingsButtons() {
  if (Platform.OS === "web") {
    return [];
  }

  return [
    { text: "Cancelar", style: "cancel" },
    {
      text: "Abrir ajustes",
      onPress: async () => {
        await Linking.openSettings();
      },
    },
  ];
}

function confirmDataAction(title, message, onContinue) {
  safeAlert(title, message, [
    { text: "Cancelar", style: "cancel" },
    { text: "Continuar", onPress: onContinue },
  ]);
}

function showDestructiveConfirm(title, message, confirmText, onConfirm) {
  safeAlert(title, message, [
    { text: "Cancelar", style: "cancel" },
    {
      text: confirmText,
      style: "destructive",
      onPress: onConfirm,
    },
  ]);
}

async function handlePermissionPress(permission, requestPermission, label) {
  if (permission?.granted) {
    safeAlert(
      `${label} concedido`,
      getGrantedPermissionMessage(),
      getOpenSettingsButtons(),
    );
    return;
  }

  if (permission?.canAskAgain === false) {
    safeAlert(
      "Permiso bloqueado",
      getBlockedPermissionMessage(),
      getOpenSettingsButtons(),
    );
    return;
  }

  await requestPermission();
}

function PermissionRow({ icon, title, description, permission, onPress }) {
  const label = getPermissionLabel(permission);
  const color = getPermissionColor(permission);

  return (
    <Pressable style={styles.permissionRow} onPress={onPress}>
      <View style={styles.permissionIconBox}>
        <Ionicons name={icon} size={22} color="#0f172a" />
      </View>

      <View style={styles.permissionTextBox}>
        <Text style={styles.permissionTitle}>{title}</Text>
        <Text style={styles.permissionDescription}>{description}</Text>
      </View>

      <View style={[styles.permissionBadge, { borderColor: color }]}>
        <Text style={[styles.permissionBadgeText, { color }]}>{label}</Text>
      </View>
    </Pressable>
  );
}

function SettingsCard({
  icon,
  title,
  subtitle,
  badge,
  onPress,
  danger = false,
  disabled = false,
}) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.card,
        danger && styles.dangerCard,
        disabled && styles.disabledCard,
        pressed && !disabled && styles.cardPressed,
      ]}
      onPress={onPress}
      disabled={disabled}
    >
      <View style={styles.cardLeft}>
        <View style={[styles.cardIconBox, danger && styles.dangerIconBox]}>
          <Ionicons
            name={icon}
            size={22}
            color={danger ? "#dc2626" : "#0f172a"}
          />
        </View>

        <View style={styles.cardTextBox}>
          <Text
            style={[styles.cardTitle, danger && styles.dangerText]}
            numberOfLines={1}
          >
            {title}
          </Text>

          {subtitle ? (
            <Text style={styles.cardSubtitle} numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.cardRight}>
        {badge ? (
          <View style={styles.cardBadge}>
            <Text style={styles.cardBadgeText}>{badge}</Text>
          </View>
        ) : null}

        <Ionicons
          name={danger ? "warning-outline" : "chevron-forward"}
          size={20}
          color={danger ? "#dc2626" : "#94a3b8"}
        />
      </View>
    </Pressable>
  );
}

function UserAccountCard({ user }) {
  const isLoading = user === undefined;

  const displayName =
    user?.profile?.alias || user?.name || "Usuario autenticado";

  return (
    <View style={styles.userCard}>
      <View style={styles.userAvatar}>
        <Ionicons name="person-outline" size={26} color="#2563eb" />
      </View>

      <View style={styles.userTextBox}>
        <Text style={styles.userName} numberOfLines={1}>
          {isLoading ? "Cargando usuario..." : displayName}
        </Text>

        <Text style={styles.userEmail} numberOfLines={1}>
          {isLoading
            ? "Obteniendo datos de Convex Auth"
            : user?.email || user?.profile?.email || "Email no disponible"}
        </Text>

        {!isLoading && user?._id ? (
          <Text style={styles.userId} numberOfLines={1}>
            ID: {String(user._id)}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

async function getWebCameraPermissionStatus() {
  if (Platform.OS !== "web") {
    return null;
  }

  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia
  ) {
    return {
      granted: false,
      status: "denied",
      canAskAgain: false,
    };
  }

  if (!navigator.permissions?.query) {
    const remembered =
      window.localStorage.getItem(CAMERA_GRANTED_STORAGE_KEY) === "true";

    return {
      granted: remembered,
      status: remembered ? "granted" : "undetermined",
      canAskAgain: true,
    };
  }

  try {
    const permission = await navigator.permissions.query({
      name: "camera",
    });

    return {
      granted: permission.state === "granted",
      status:
        permission.state === "granted"
          ? "granted"
          : permission.state === "denied"
            ? "denied"
            : "undetermined",
      canAskAgain: permission.state !== "denied",
    };
  } catch (error) {
    const remembered =
      window.localStorage.getItem(CAMERA_GRANTED_STORAGE_KEY) === "true";

    return {
      granted: remembered,
      status: remembered ? "granted" : "undetermined",
      canAskAgain: true,
    };
  }
}

async function getWebMicrophonePermissionStatus() {
  if (Platform.OS !== "web") return null;

  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return { granted: false, status: "denied", canAskAgain: false };
  }

  if (!navigator.permissions?.query) {
    const remembered =
      window.localStorage.getItem(MICROPHONE_GRANTED_STORAGE_KEY) === "true";
    return {
      granted: remembered,
      status: remembered ? "granted" : "undetermined",
      canAskAgain: true,
    };
  }

  try {
    const permission = await navigator.permissions.query({ name: "microphone" });
    return {
      granted: permission.state === "granted",
      status:
        permission.state === "granted"
          ? "granted"
          : permission.state === "denied"
            ? "denied"
            : "undetermined",
      canAskAgain: permission.state !== "denied",
    };
  } catch (error) {
    const remembered =
      window.localStorage.getItem(MICROPHONE_GRANTED_STORAGE_KEY) === "true";
    return {
      granted: remembered,
      status: remembered ? "granted" : "undetermined",
      canAskAgain: true,
    };
  }
}

async function requestWebMicrophonePermission() {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return { granted: false, status: "denied", canAskAgain: false };
  }

  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: true,
    });
    window.localStorage.setItem(MICROPHONE_GRANTED_STORAGE_KEY, "true");
    return { granted: true, status: "granted", canAskAgain: true };
  } catch (error) {
    window.localStorage.removeItem(MICROPHONE_GRANTED_STORAGE_KEY);
    const blocked =
      error?.name === "NotAllowedError" || error?.name === "SecurityError";
    return {
      granted: false,
      status: blocked ? "denied" : "undetermined",
      canAskAgain: !blocked,
    };
  } finally {
    stream?.getTracks?.().forEach((track) => track.stop());
  }
}

async function requestWebCameraPermission() {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia
  ) {
    return {
      granted: false,
      status: "denied",
      canAskAgain: false,
    };
  }

  let stream = null;

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: {
          ideal: "environment",
        },
      },
      audio: false,
    });

    window.localStorage.setItem(CAMERA_GRANTED_STORAGE_KEY, "true");

    return {
      granted: true,
      status: "granted",
      canAskAgain: true,
    };
  } catch (error) {
    window.localStorage.removeItem(CAMERA_GRANTED_STORAGE_KEY);

    const blocked =
      error?.name === "NotAllowedError" || error?.name === "SecurityError";

    return {
      granted: false,
      status: blocked ? "denied" : "undetermined",
      canAskAgain: !blocked,
    };
  } finally {
    stream?.getTracks?.().forEach((track) => {
      track.stop();
    });
  }
}

export default function MenuScreen({ navigation }) {
  const { signOut } = useShoppAuthActions();
  const currentUser = useCurrentUser();
  const convex = useConvex();
  const scanHistoryStorage = useScannedHistoryStorage();

  const {
    activeLists,
    archivedLists,
    purchaseHistory,
    reloadLists,
    importUserLists,
    clearActiveListsState,
    clearArchivedListsState,
    clearAllListsState,
  } = useLists();

  const tabBarHeight = useBottomTabBarHeight();
  const { reloadStoresFromSeed } = useStores();
  return (
    <SettingsContent
      navigation={navigation}
      currentUser={currentUser}
      convex={convex}
      signOut={signOut}
      scanHistoryStorage={scanHistoryStorage}
      lists={{ activeLists, archivedLists, purchaseHistory }}
      reloadLists={reloadLists}
      importUserLists={importUserLists}
      clearActiveListsState={clearActiveListsState}
      clearArchivedListsState={clearArchivedListsState}
      clearAllListsState={clearAllListsState}
      reloadStoresFromSeed={reloadStoresFromSeed}
      tabBarHeight={tabBarHeight}
    />
  );
}

export function SettingsContent({
  navigation, currentUser, convex, signOut,
  scanHistoryStorage, lists, reloadLists, importUserLists, clearActiveListsState,
  clearArchivedListsState, clearAllListsState, reloadStoresFromSeed,
  tabBarHeight = 0, node,
}) {
  const { language, setLanguage } = useI18n();
  const { height: screenHeight } = useWindowDimensions();
  const availableExports = JSON_EXPORT_UTILITIES.filter(({ id }) => !node || !["tutoriales", "noticias"].includes(id));
  const [musicScannerVisible, setMusicScannerVisible] = useState(false);
  const closeMusicScanner = () => setMusicScannerVisible(false);
  const [utilityExportVisible, setUtilityExportVisible] = useState(false);
  const [utilityExportBusy, setUtilityExportBusy] = useState(null);
  const [nativeCameraPermission, requestNativeCameraPermission] =
    useCameraPermissions();
  const [nativeMicrophonePermission, requestNativeMicrophonePermission] =
    useMicrophonePermissions();

  const [webCameraPermission, setWebCameraPermission] = useState(null);
  const [webMicrophonePermission, setWebMicrophonePermission] = useState(null);

  const [locationPermission, setLocationPermission] = useState(null);
  const [exportingUserData, setExportingUserData] = useState(false);
  const [importingUserData, setImportingUserData] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [importingItems, setImportingItems] = useState(false);
  const [productSearchEngineSubtitle, setProductSearchEngineSubtitle] =
    useState("Motor activo: Google");

  const isAdmin =
    currentUser?.isAdmin === true || currentUser?.role === "admin";

  const handleLanguagePress = () => {
    safeAlert(
      "Idioma de la aplicación",
      "Selecciona el idioma de la interfaz",
      [
        {
          text: "Español",
          onPress: () => setLanguage("es"),
        },
        {
          text: "Inglés",
          onPress: () => setLanguage("en"),
        },
        { text: "Cancelar", style: "cancel" },
      ],
    );
  };

  const handleSignOut = () => {
    safeAlert("Cerrar sesión", "¿Quieres cerrar tu sesión de Shopp?", [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Cerrar sesión",
        style: "destructive",
        onPress: async () => {
          await signOut();
        },
      },
    ]);
  };

  const headerConfig = useMemo(
    () =>
      buildHeaderConfig({
        title: "Settings",
        preset: "light",
      }),
    [],
  );

  const cameraPermission =
    Platform.OS === "web" ? webCameraPermission : nativeCameraPermission;
  const microphonePermission =
    Platform.OS === "web" ? webMicrophonePermission : nativeMicrophonePermission;

  useFocusEffect(
    useCallback(() => {
      let active = true;

      async function refreshWebCameraPermission() {
        if (Platform.OS !== "web") return;

        const [cameraResult, microphoneResult] = await Promise.all([
          getWebCameraPermissionStatus(),
          getWebMicrophonePermissionStatus(),
        ]);

        if (active) {
          setWebCameraPermission(cameraResult);
          setWebMicrophonePermission(microphoneResult);
        }
      }

      refreshWebCameraPermission();

      getSearchSettings()
        .then((settings) => {
          if (active) {
            setProductSearchEngineSubtitle(
              buildProductSearchEngineSubtitle(settings),
            );
          }
        })
        .catch((error) => {
          console.warn("[MenuScreen] search settings error", error);

          if (active) {
            setProductSearchEngineSubtitle(
              buildProductSearchEngineSubtitle(DEFAULT_SEARCH_SETTINGS),
            );
          }
        });

      // Safari/PWA puede cambiar el permiso mientras Settings no está activa.
      // Al recuperar el foco volvemos a consultar al navegador y evitamos
      // mostrar un estado antiguo como "No solicitado".
      return () => {
        active = false;
      };
    }, []),
  );

  useEffect(() => {
    navigation?.setOptions?.(headerConfig.navigationOptions);
  }, [navigation, headerConfig]);

  useEffect(() => {
    let mounted = true;

    async function loadLocationPermission() {
      try {
        if (Platform.OS === "web") {
          if (
            typeof navigator !== "undefined" &&
            navigator.permissions?.query
          ) {
            const result = await navigator.permissions.query({
              name: "geolocation",
            });

            if (!mounted) return;

            setLocationPermission({
              granted: result.state === "granted",
              status:
                result.state === "granted"
                  ? "granted"
                  : result.state === "denied"
                    ? "denied"
                    : "undetermined",
              canAskAgain: result.state !== "denied",
            });

            return;
          }

          if (mounted) {
            setLocationPermission({
              granted: false,
              status: "undetermined",
              canAskAgain: true,
            });
          }

          return;
        }

        const result = await Location.getForegroundPermissionsAsync();

        if (mounted) {
          setLocationPermission(result);
        }
      } catch (error) {
        console.warn("[MenuScreen] location permission error", error);

        if (mounted) {
          setLocationPermission({
            granted: false,
            status: "undetermined",
            canAskAgain: true,
          });
        }
      }
    }

    loadLocationPermission();

    return () => {
      mounted = false;
    };
  }, []);

  const requestLocationPermission = async () => {
    try {
      if (Platform.OS === "web") {
        if (typeof navigator === "undefined" || !navigator.geolocation) {
          setLocationPermission({
            granted: false,
            status: "denied",
            canAskAgain: false,
          });

          safeAlert(
            "Ubicación no disponible",
            "Este navegador no permite usar geolocalización.",
          );

          return;
        }

        const result = await new Promise((resolve) => {
          navigator.geolocation.getCurrentPosition(
            () => {
              resolve({
                granted: true,
                status: "granted",
                canAskAgain: true,
              });
            },
            (error) => {
              const blocked = error?.code === 1;

              resolve({
                granted: false,
                status: blocked ? "denied" : "undetermined",
                canAskAgain: !blocked,
              });
            },
            {
              enableHighAccuracy: false,
              timeout: 8000,
              maximumAge: 60000,
            },
          );
        });

        setLocationPermission(result);
        return;
      }

      const result = await Location.requestForegroundPermissionsAsync();
      setLocationPermission(result);
    } catch (error) {
      console.warn("[MenuScreen] request location permission error", error);

      setLocationPermission({
        granted: false,
        status: "undetermined",
        canAskAgain: true,
      });
    }
  };

  const requestMicrophonePermission = async () => {
    if (Platform.OS === "web") {
      const result = await requestWebMicrophonePermission();
      setWebMicrophonePermission(result);
      return result;
    }

    return requestNativeMicrophonePermission();
  };

  const requestCameraPermission = async () => {
    if (Platform.OS === "web") {
      const result = await requestWebCameraPermission();

      setWebCameraPermission(result);

      return result;
    }

    return requestNativeCameraPermission();
  };

  const goToProfile = () => {
    navigation.navigate(ROUTES.PROFILE);
  };

  const goToAdminGuestFeatures = () => {
    navigation.navigate(ROUTES.ADMIN_GUEST_FEATURES);
  };

  const goToAdminUsers = () => {
    navigation.navigate(ROUTES.ADMIN_USERS);
  };

  const goToAdminStoreRequests = () => {
    navigation.navigate(ROUTES.ADMIN_STORE_REQUESTS);
  };

  const goToAdminStoreCatalog = () => {
    navigation.navigate(ROUTES.ADMIN_STORE_CATALOG);
  };

  const goToAdminStoreOffers = () => {
    navigation.navigate(ROUTES.ADMIN_STORE_OFFERS);
  };

  const goToBarcodeSettings = () => {
    if (node) return node.openBarcodeSettings();
    navigation.navigate(ROUTES.BARCODE_SETTINGS);
  };

  const goToProductSearchEngines = () => {
    if (node) return node.openSearchEngines();
    navigation.navigate(ROUTES.SEARCH_ENGINES, { type: "product" });
  };

  const goToScannedHistory = () => {
    navigation.navigate(ROUTES.SCANNER_TAB, {
      screen: ROUTES.SCANNED_HISTORY,
    });
  };

  const goToShoppingLists = () => {
    navigation.reset({
      index: 0,
      routes: [
        {
          name: ROUTES.SHOPPING_TAB,
          params: { screen: ROUTES.SHOPPING_LISTS },
        },
      ],
    });
  };

  const handleUtilityExport = async (id) => {
    if (utilityExportBusy) return;
    setUtilityExportBusy(id);
    try {
      const snapshot = node && ["listas-compra", "listas-archivadas", "historial-compras"].includes(id)
        ? await node.getLists() : lists;
      await saveUtilityJson(id, {
        convex,
        exportLibrary: node?.exportLibrary,
        getNodePlaylists: node?.getPlaylists,
        getScannedHistory: scanHistoryStorage.getScannedHistory,
        ...snapshot,
      });
    } catch (error) {
      if (String(error?.name || "") !== "AbortError") {
        console.warn("[MenuScreen] utility export error", error);
        if (node) setUtilityExportVisible(false);
        safeAlert("Error al exportar", String(error?.message || error));
      }
    } finally {
      setUtilityExportBusy(null);
    }
  };

  const handleExportUserData = async () => {
    if (exportingUserData) return;

    try {
      // Se solicita la ubicación antes de preparar los datos para conservar el
      // gesto del usuario requerido por el selector nativo del navegador.
      const filename = buildExportFilename();
      const destination = await requestExportDestination(filename);
      if (destination?.cancelled) return;
      setExportingUserData(true);

      const snapshot = node ? await node.getLists() : lists;
      const result = await exportUserDataToJsonFile({
        currentUser,
        ...snapshot,
        nodeMode: Boolean(node),
        getScannedHistory: node ? async () => snapshot.scanHistory : scanHistoryStorage.getScannedHistory,
        filename,
        destination,
      });
      const exportMessage = result.selectedFolder
        ? `Se ha guardado el fichero ${result.filename} en la carpeta seleccionada.`
        : result.platform === "web"
          ? `Se ha descargado el fichero ${result.filename}.`
          : `Se ha preparado el fichero ${result.filename}. Elige la carpeta en Archivos.`;

      safeAlert("Exportación completada", exportMessage);
    } catch (error) {
      console.warn("[MenuScreen] export user data error", error);

      if (String(error?.name || "") !== "AbortError") {
        safeAlert(
          "Error al exportar",
          "No se pudieron exportar los datos del usuario y el historial de compras.",
        );
      }
    } finally {
      setExportingUserData(false);
    }
  };

  const handleImportUserData = async () => {
    if (importingUserData || exportingUserData) return;
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "text/plain", "*/*"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled) return;
      const asset = picked.assets?.[0];
      if (!asset) throw new Error("No se ha seleccionado ningún fichero.");
      const raw = asset.file && typeof asset.file.text === "function"
        ? await asset.file.text()
        : Platform.OS === "web"
          ? await (await fetch(asset.uri)).text()
          : await FileSystem.readAsStringAsync(asset.uri);
      const { data, partial } = readShoppingBackup(parseTransfer(raw));
      const incomingLists = [
        ...data.shoppingLists.map((item) => ({ ...item, archived: false, archivedAt: null })),
        ...data.archivedLists.map((item) => ({ ...item, archived: true })),
      ];
      if (incomingLists.some((item) => !item || typeof item !== "object" || !item.id || !Array.isArray(item.items))) {
        throw new Error("Una o varias listas contienen datos incorrectos.");
      }
      if (data.scanHistory.some((item) => !item || typeof item !== "object")) {
        throw new Error("El historial de escaneos no es válido.");
      }
      const summary = `${data.shoppingLists.length} listas activas, ${data.archivedLists.length} archivadas y ${data.scanHistory.length} escaneos. El historial de compras se reconstruirá desde las listas archivadas. ${node ? "Se actualizarán los datos de tu cuenta en PostgreSQL." : "No se modifica la cuenta ni el perfil de Convex."}`;
      safeAlert("Importar datos de Shopp", `${asset.name || "Archivo JSON"}\n${summary}\n\nElige cómo importarlos:`, [
        { text: "Cancelar", style: "cancel" },
        { text: "Combinar", onPress: () => applyUserDataImport(incomingLists, data.scanHistory, "merge") },
        ...(!partial ? [{ text: "Reemplazar", style: "destructive", onPress: () => applyUserDataImport(incomingLists, data.scanHistory, "replace") }] : []),
      ]);
    } catch (error) {
      safeAlert("Importación no disponible", error?.message || "No se pudo leer el JSON.");
    }
  };

  const applyUserDataImport = async (incomingLists, incomingScans, mode) => {
    if (importingUserData) return;
    setImportingUserData(true);
    try {
      if (node) {
        const result = await node.importData(incomingLists, incomingScans, mode);
        safeAlert("Datos importados", result.scanHistoryUpdated
          ? "Las listas y el historial de escaneos se han actualizado."
          : "Las listas se han actualizado.");
        return;
      }
      const previousScans = mode === "merge" && incomingScans.length ? await readLocalScans({ strict: true }) : [];
      const mergedScans = [...previousScans];
      const positions = new Map(mergedScans.map((item, index) => [String(item.barcode || item.id || item._id || index), index]));
      for (const item of incomingScans) {
        const key = String(item.barcode || item.id || item._id || `import-${mergedScans.length}`);
        const index = positions.get(key);
        if (index === undefined) {
          positions.set(key, mergedScans.length);
          mergedScans.push(item);
        } else {
          mergedScans[index] = item;
        }
      }
      if (mode === "replace" || incomingScans.length) await writeLocalScans(mergedScans);
      await importUserLists(incomingLists, mode);
      safeAlert("Datos importados", `Importación ${mode === "merge" ? "combinada" : "reemplazada"} completada. Las listas ya están actualizadas. Si tienes sincronización de escaneos activada, revisa el historial después de sincronizar.`);
    } catch (error) {
      safeAlert("Error al importar", error?.message || "No se pudieron restaurar los datos.");
    } finally {
      setImportingUserData(false);
    }
  };

  const handleExportCompleteBackup = async () => {
    if (backupBusy) return;

    try {
      const filename = buildCompleteBackupFilename();
      const destination = await requestExportDestination(filename, {
        description: "Copia de seguridad de Shopp (ZIP)",
        mimeType: "application/zip",
        extension: ".zip",
      });
      if (destination?.cancelled) return;

      setBackupBusy(true);
      const result = await exportCompleteBackup({
        user: {
          id: currentUser?._id ? String(currentUser._id) : null,
          username:
            currentUser?.profile?.alias ??
            currentUser?.name ??
            currentUser?.email ??
            null,
          name: currentUser?.name ?? null,
          email: currentUser?.email ?? null,
          profile: currentUser?.profile ?? null,
        },
        scanHistory: await (node ? readLocalScans() : scanHistoryStorage.getScannedHistory()),
        filename,
        destination,
      });

      if (
        !result.selectedFolder &&
        result.fileUri &&
        (await Sharing.isAvailableAsync())
      ) {
        await Sharing.shareAsync(result.fileUri, {
          mimeType: "application/zip",
          dialogTitle: "Guardar copia de seguridad de Shopp",
        });
      }

      safeAlert(
        "Copia creada",
        result.selectedFolder
          ? `Se ha guardado ${result.filename} en la carpeta seleccionada.`
          : `Se ha preparado ${result.filename}. Elige dónde guardarlo. Incluye ${result.recordCount} grupos de datos y ${result.mediaCount} imágenes.`,
      );
    } catch (error) {
      if (String(error?.name || "") !== "AbortError") {
        safeAlert(
          "No se pudo crear la copia",
          error?.message || "Inténtalo de nuevo.",
        );
      }
    } finally {
      setBackupBusy(false);
    }
  };

  const applyCompleteBackup = async (asset, mode) => {
    try {
      setBackupBusy(true);
      const result = await restoreCompleteBackup(asset, { mode });
      // Algunas versiones de ListsContext no exponen reloadLists.
      // Los datos ya se han escrito en el almacenamiento por restoreCompleteBackup.
      // Si no hay método de recarga, es necesario reiniciar la vista/aplicación.
      let refreshed = false;
      if (!node && typeof reloadLists === "function") {
        try {
          await reloadLists();
          refreshed = true;
        } catch (refreshError) {
          console.warn("[MenuScreen] Backup restored, but UI refresh failed", refreshError);
        }
      }
      if (node) {
        safeAlert("Restauración completada", `Se han restaurado ${result.recordCount} grupos de datos locales y ${result.mediaCount} imágenes.`);
        return;
      }
      safeAlert(
        "Restauración completada",
        mode === "replace"
          ? `Se han restaurado ${result.recordCount} grupos de datos y ${result.mediaCount} imágenes.${refreshed ? " Las listas se han actualizado." : " Cierra y vuelve a abrir Shopp para actualizar las listas en pantalla."}`
          : `Se han combinado ${result.recordCount} grupos de datos y ${result.mediaCount} imágenes sin borrar los datos actuales.${refreshed ? "" : " Cierra y vuelve a abrir Shopp para ver los cambios."}`,
      );
    } catch (error) {
      safeAlert(
        "No se pudo restaurar la copia",
        error?.message || "Selecciona una copia ZIP válida de Shopp.",
      );
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreCompleteBackup = async () => {
    if (backupBusy) return;

    try {
      // Permitimos elegir cualquier archivo porque algunos navegadores no
      // habilitan correctamente ZIP creados por la propia aplicación. El
      // contenido se valida estrictamente antes de restaurarlo.
      const result = await DocumentPicker.getDocumentAsync({
        type: "*/*",
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled) return;

      const asset = result.assets?.[0];
      if (!asset) throw new Error("No se pudo leer el fichero seleccionado.");

      safeAlert(
        "Restaurar copia de seguridad",
        `Fichero seleccionado: ${asset.name || "copia ZIP"}. Elige cómo incorporar su contenido.`,
        [
          { text: "Cancelar", style: "cancel" },
          {
            text: "Combinar",
            onPress: () => applyCompleteBackup(asset, "merge"),
          },
          {
            text: "Reescribir todo",
            style: "destructive",
            onPress: () => applyCompleteBackup(asset, "replace"),
          },
        ],
      );
    } catch (error) {
      safeAlert(
        "Fichero no válido",
        error?.message || "Selecciona una copia ZIP válida de Shopp.",
      );
    }
  };

  const handleImportItemsToPostgreSQL = async () => {
    if (importingItems) return;
    if (!node || !isAdmin) {
      safeAlert(
        "Acceso restringido",
        "Solo los administradores pueden subir items a PostgreSQL.",
      );
      return;
    }

    try {
      setImportingItems(true);

      const userId = currentUser?._id || "anonymous";
      const scopedListsKey = getUserScopedStorageKey(
        userId,
        STORAGE_KEYS.LISTS,
      );

      const [scopedLists, currentLists, legacyLists, legacyArchivedLists] =
        await Promise.all([
          getStoredJson(scopedListsKey, []),
          getStoredJson(STORAGE_KEYS.LISTS, []),
          getStoredJson(EXPORT_STORAGE_KEYS.shoppingLists, []),
          getStoredJson(EXPORT_STORAGE_KEYS.archivedLists, []),
        ]);

      // La PWA guarda las listas en IndexedDB a través de `storage`, mientras
      // que las versiones antiguas usaban claves planas. Leemos ambas fuentes
      // y deduplicamos por id para que la migración sea segura.
      const sourceLists = [
        ...(Array.isArray(scopedLists) ? scopedLists : []),
        ...(Array.isArray(currentLists) ? currentLists : []),
        ...(Array.isArray(legacyLists) ? legacyLists : []),
        ...(Array.isArray(legacyArchivedLists) ? legacyArchivedLists : []),
      ];
      const lists = Array.from(
        new Map(
          sourceLists.reverse().map((list, index) => [
            String(list?.id || `legacy-list-${index}`),
            list,
          ]),
        ).values(),
      );
      const items = buildImportItemsFromLists(lists);

      if (items.length === 0) {
        safeAlert(
          "Sin items para subir",
          "No se encontraron items en el almacenamiento local de la aplicación.",
        );
        return;
      }

      const importBatchId = buildImportBatchId();
      const chunks = chunkArray(items, IMPORT_ITEMS_CHUNK_SIZE);
      const summary = {
        total: 0,
        inserted: 0,
        skipped: 0,
      };

      for (const chunk of chunks) {
        const result = await node.importLocalItems({
          importBatchId,
          items: chunk,
        });

        summary.total += result.total || 0;
        summary.inserted += result.inserted || 0;
        summary.skipped += result.skipped || 0;
      }

      safeAlert(
        "Importación completada",
        [
          `Items encontrados: ${summary.total}`,
          `Subidos a PostgreSQL: ${summary.inserted}`,
          `Omitidos por duplicado: ${summary.skipped}`,
        ].join("\n"),
      );
    } catch (error) {
      console.warn("[MenuScreen] import items to PostgreSQL error", error);

      safeAlert(
        "Error al subir items",
        error?.message || "No se pudieron subir los items a PostgreSQL.",
      );
    } finally {
      setImportingItems(false);
    }
  };

  const handleClearActiveLists = async () => {
    await clearActiveLists();
    clearActiveListsState();
    goToShoppingLists();
  };

  const handleClearArchivedLists = async () => {
    await clearArchivedLists();
    clearArchivedListsState();
    goToShoppingLists();
  };

  const handleClearPurchaseHistory = async () => {
    await clearPurchaseHistory();
    goToShoppingLists();
  };

  const handleClearScannedHistory = async () => {
    await scanHistoryStorage.clearScannedHistory();
    goToScannedHistory();
  };

  const handleReloadStores = () => {
    safeAlert(
      "Recargar tiendas",
      "Se eliminarán los cambios locales en tiendas y se volverán a cargar desde los datos iniciales. ¿Continuar?",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Recargar",
          style: "destructive",
          onPress: async () => {
            await reloadStoresFromSeed();
            goToShoppingLists();
          },
        },
      ],
    );
  };

  const handleClearAllStorage = () => {
    safeAlert(
      "Borrar almacenamiento",
      "¿Seguro? Esta acción no se puede deshacer.",
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Borrar todo",
          style: "destructive",
          onPress: async () => {
            await clearStorage();
            clearAllListsState();
            await scanHistoryStorage.clearScannedHistory();
            await reloadStoresFromSeed();
            goToShoppingLists();
          },
        },
      ],
    );
  };

  function DangerZone({}) {
    return (
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Danger Zone</Text>

        <SettingsCard
          icon="trash-outline"
          title="Borrar listas activas"
          subtitle="Elimina las listas de compra que todavía no están archivadas"
          danger
          onPress={() =>
            showDestructiveConfirm(
              "Borrar listas activas",
              "¿Seguro?",
              "Borrar",
              handleClearActiveLists,
            )
          }
        />

        <SettingsCard
          icon="file-tray-outline"
          title="Borrar listas archivadas"
          subtitle="Elimina las listas guardadas como archivadas"
          danger
          onPress={() =>
            showDestructiveConfirm(
              "Borrar listas archivadas",
              "¿Seguro?",
              "Borrar",
              handleClearArchivedLists,
            )
          }
        />

        <SettingsCard
          icon="receipt-outline"
          title="Borrar historial de compras"
          subtitle="Limpia los registros generados a partir de compras anteriores"
          danger
          onPress={() =>
            showDestructiveConfirm(
              "Borrar historial de compras",
              "¿Seguro?",
              "Borrar",
              handleClearPurchaseHistory,
            )
          }
        />

        <SettingsCard
          icon="barcode-outline"
          title="Borrar historial de escaneos"
          subtitle="Elimina productos y códigos guardados desde el scanner"
          danger
          onPress={() =>
            showDestructiveConfirm(
              "Borrar historial de escaneos",
              "¿Seguro?",
              "Borrar",
              handleClearScannedHistory,
            )
          }
        />

        <SettingsCard
          icon="refresh-outline"
          title="Recargar tiendas"
          subtitle="Restaura las tiendas desde los datos iniciales del proyecto"
          danger
          onPress={handleReloadStores}
        />

        <SettingsCard
          icon="close-circle-outline"
          title="Borrar almacenamiento completo"
          subtitle="Elimina todos los datos locales guardados por la aplicación"
          danger
          onPress={handleClearAllStorage}
        />
      </View>
    );
  }

  const settingsSections = (
    <>
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Escáner</Text>

            <SettingsCard
              icon="options-outline"
              title="Configuración del código de barras"
              subtitle="Elige los formatos que puede detectar el scanner"
              onPress={goToBarcodeSettings}
            />

            <SettingsCard
              icon="search-outline"
              title="Buscador de productos"
              subtitle={productSearchEngineSubtitle}
              onPress={goToProductSearchEngines}
            />
          </View>

          <Modal
            visible={utilityExportVisible}
            transparent
            animationType="fade"
            onRequestClose={() => !utilityExportBusy && setUtilityExportVisible(false)}
          >
            <View style={styles.utilityExportOverlay}>
              <View style={[styles.utilityExportModal, { maxHeight: screenHeight * 0.85 }]}>
                <Text style={styles.utilityExportTitle}>Copias independientes</Text>
                <Text style={styles.utilityExportDescription}>
                  Pulsa el icono de exportación de una utilidad para guardar sus registros.
                  {node ? " Tutoriales y Noticias requieren una sesión de Convex." : ""}
                </Text>
                <ScrollView
                  style={[styles.utilityExportScroll, { maxHeight: Math.max(160, screenHeight * 0.48) }]}
                  contentContainerStyle={styles.utilityExportList}
                  nestedScrollEnabled
                  showsVerticalScrollIndicator
                  keyboardShouldPersistTaps="handled"
                >
                  {availableExports.map(({ id, label }) => (
                    <View key={id} style={styles.utilityExportRow}>
                      <View style={styles.utilityExportInfo}>
                        <View style={styles.utilityExportInfoIconBox}>
                          <Ionicons name={UTILITY_EXPORT_ICONS[id] || "document-text-outline"} size={22} color="#2563eb" />
                        </View>
                        <View style={styles.utilityExportTextBox}>
                          <Text style={styles.utilityExportLabel} numberOfLines={2}>{label}</Text>
                          <Text style={styles.utilityExportMeta}>{["music", "classic"].includes(id) ? "ZIP con JSON y letras LRC" : "Documento independiente en formato JSON"}</Text>
                        </View>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Exportar ${label}`}
                        accessibilityHint="Descarga la copia de esta utilidad"
                        disabled={!!utilityExportBusy}
                        onPress={() => handleUtilityExport(id)}
                        hitSlop={6}
                        style={({ pressed }) => [
                          styles.utilityExportButton,
                          !!utilityExportBusy && utilityExportBusy !== id && styles.utilityExportDisabled,
                          pressed && !utilityExportBusy && styles.utilityExportPressed,
                        ]}
                      >
                        {utilityExportBusy === id ? (
                          <ActivityIndicator color="#2563eb" />
                        ) : (
                          <>
                            <Ionicons
                              name="share-outline"
                              size={18}
                              color="#2563eb"
                              style={styles.utilityExportButtonIcon}
                            />
                            <Text style={styles.utilityExportButtonText}>Exportar</Text>
                          </>
                        )}
                      </Pressable>
                    </View>
                  ))}
                </ScrollView>
                <Pressable
                  disabled={!!utilityExportBusy}
                  accessibilityRole="button"
                  onPress={() => setUtilityExportVisible(false)}
                  style={({ pressed }) => [
                    styles.utilityExportClose,
                    !!utilityExportBusy && styles.utilityExportDisabled,
                    pressed && !utilityExportBusy && styles.utilityExportClosePressed,
                  ]}
                >
                  <Text style={styles.utilityExportCloseText}>Cerrar</Text>
                </Pressable>
              </View>
            </View>
          </Modal>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Datos</Text>

            <SettingsCard
              icon="download-outline"
              title="Exportar datos a JSON"
              subtitle="Genera un fichero con datos del usuario, listas, historial de compras e historial de escaneos"
              badge={exportingUserData ? "..." : "JSON"}
              disabled={exportingUserData}
              onPress={() => confirmDataAction(
                "Exportar datos a JSON",
                "Se generará un archivo JSON con tus datos de usuario, listas e historiales de compras y escaneos. Después podrás guardarlo o compartirlo.",
                handleExportUserData,
              )}
            />

            <SettingsCard
              icon="cloud-upload-outline"
              title="Importar datos desde JSON"
              subtitle="Combinar o reemplazar listas, archivadas y escaneos de una exportación de usuario Shopp"
              badge={importingUserData ? "..." : "JSON"}
              disabled={importingUserData || exportingUserData}
              onPress={() => confirmDataAction(
                "Importar datos desde JSON",
                "Se abrirá el selector de archivos. Al elegir un JSON de Shopp podrás revisar su contenido y decidir si combinas o reemplazas los datos.",
                handleImportUserData,
              )}
            />

            <SettingsCard
              icon="documents-outline"
              title="Copias por utilidad"
              subtitle={availableExports.map(item => item.label).join(", ")}
              badge={String(availableExports.length)}
              onPress={() => confirmDataAction(
                "Copias por utilidad",
                "Se abrirá el selector de utilidades. Música y Clásica se guardan en ZIP con JSON y letras LRC. Las demás utilidades se guardan en JSON.",
                () => setUtilityExportVisible(true),
              )}
            />

            <SettingsCard
              icon="archive-outline"
              title="Crear copia de seguridad"
              subtitle="Genera un ZIP con los datos locales, historial de escaneos e imágenes guardadas"
              badge={backupBusy ? "..." : "ZIP"}
              disabled={backupBusy}
              onPress={() => confirmDataAction(
                "Crear copia de seguridad",
                "Se preparará un ZIP con los datos locales, el historial de escaneos y las imágenes guardadas. Podrás elegir dónde guardarlo.",
                handleExportCompleteBackup,
              )}
            />

            <SettingsCard
              icon="folder-open-outline"
              title="Restaurar copia de seguridad"
              subtitle="Selecciona una copia ZIP de Shopp para combinarla o reescribir los datos locales"
              badge={backupBusy ? "..." : "ZIP"}
              disabled={backupBusy}
              onPress={() => confirmDataAction(
                "Restaurar copia de seguridad",
                "Se abrirá el selector de archivos. Al elegir un ZIP de Shopp podrás revisar la copia y decidir si combinas o reemplazas los datos locales.",
                handleRestoreCompleteBackup,
              )}
            />

            {Platform.OS === "web" && (
              <SettingsCard
                icon="qr-code-outline"
                title="Escanear tarjeta musical"
                subtitle="Escanea el código QR o pega un enlace de Shopp o YouTube."
                badge="QR"
                onPress={() => setMusicScannerVisible(true)}
              />
            )}
          </View>

          {musicScannerVisible && (
            <Modal visible transparent animationType="fade" onRequestClose={closeMusicScanner}>
              <View style={[styles.utilityExportOverlay, { alignItems: "center" }]}>
                <MusicScanner close={closeMusicScanner} />
              </View>
            </Modal>
          )}

          {node && isAdmin ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Migración temporal</Text>

              <SettingsCard
                icon="cloud-upload-outline"
                title="Subir ítems locales a PostgreSQL"
                subtitle="Copia los productos locales en una tabla de migración sin modificar tus listas"
                badge={importingItems ? "..." : "ADMIN"}
                disabled={importingItems}
                onPress={handleImportItemsToPostgreSQL}
              />
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Permisos</Text>

            <View style={styles.permissionsCard}>
              <View style={styles.permissionsHeader}>
                <View style={styles.permissionsHeaderTextBox}>
                  <Text style={styles.permissionsTitle}>
                    Accesos del dispositivo
                  </Text>

                  <Text style={styles.permissionsSubtitle}>
                    Cámara, micrófono, ubicación y permisos necesarios para la
                    app
                  </Text>
                </View>

                <Ionicons
                  name="shield-checkmark-outline"
                  size={24}
                  color="#0f172a"
                />
              </View>

              <PermissionRow
                icon="camera-outline"
                title="Cámara"
                description="Necesaria para escanear códigos de barras."
                permission={cameraPermission}
                onPress={() =>
                  handlePermissionPress(
                    cameraPermission,
                    requestCameraPermission,
                    "Cámara",
                  )
                }
              />

              <PermissionRow
                icon="mic-outline"
                title="Micrófono"
                description="Necesario para retransmisiones y vídeo con audio."
                permission={microphonePermission}
                onPress={() =>
                  handlePermissionPress(
                    microphonePermission,
                    requestMicrophonePermission,
                    "Micrófono",
                  )
                }
              />

              <PermissionRow
                icon="location-outline"
                title="Ubicación"
                description="Necesaria para tiendas cercanas y mapas."
                permission={locationPermission}
                onPress={() =>
                  handlePermissionPress(
                    locationPermission,
                    requestLocationPermission,
                    "Ubicación",
                  )
                }
              />

              {Platform.OS === "web" ? (
                <Text style={styles.permissionNote}>
                  En web, los permisos dependen del navegador, del uso de HTTPS
                  y de los ajustes del sitio.
                </Text>
              ) : (
                <Text style={styles.permissionNote}>
                  Si un permiso ya está concedido, Android/iOS no permiten
                  volver a mostrar el diálogo del sistema desde la app. Para
                  probar el flujo otra vez, revoca el permiso desde Ajustes.
                </Text>
              )}
            </View>
          </View>
    </>
  );

  if (node) return settingsSections;

  return (
    <View style={styles.screen}>
      <StatusBar {...headerConfig.statusBar} />

      <SafeAreaView style={styles.safeArea} edges={["left", "right"]}>
        <ScrollView
          style={styles.container}
          contentContainerStyle={[
            styles.content,
            {
              paddingBottom: tabBarHeight + 24,
            },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <View>
              <Text style={styles.headerEyebrow}>Shopp</Text>
              <Text style={styles.headerTitle}>Ajustes</Text>
            </View>

            <View style={styles.headerIconBox}>
              <Ionicons name="settings-outline" size={26} color="#0f172a" />
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Cuenta</Text>

            <UserAccountCard user={currentUser} />

            <SettingsCard
              icon="person-circle-outline"
              title="Mi perfil"
              subtitle="Editar alias público, teléfono y privacidad de Parking"
              onPress={goToProfile}
            />

            {isAdmin ? (
              <>
                <SettingsCard
                  icon="shield-checkmark-outline"
                  title="Administrar usuarios"
                  subtitle="Asignar roles, bloquear cuentas y conceder utilidades"
                  badge="ADMIN"
                  onPress={goToAdminUsers}
                />

                <SettingsCard
                  icon="options-outline"
                  title="Funcionalidades del invitado"
                  subtitle="Elegir las herramientas visibles sin iniciar sesión en este dispositivo"
                  badge="ADMIN"
                  onPress={goToAdminGuestFeatures}
                />

                <SettingsCard
                  icon="storefront-outline"
                  title="Peticiones de creación de tiendas"
                  subtitle="Revisar, aprobar o rechazar solicitudes"
                  badge="ADMIN"
                  onPress={goToAdminStoreRequests}
                />

                <SettingsCard
                  icon="document-text-outline"
                  title="Catálogo de supermercados"
                  subtitle="Importar y exportar supermercados en JSON"
                  badge="ADMIN"
                  onPress={goToAdminStoreCatalog}
                />

                <SettingsCard
                  icon="pricetags-outline"
                  title="Ofertas recibidas"
                  subtitle="Revisar sugerencias y solicitudes comerciales"
                  badge="ADMIN"
                  onPress={goToAdminStoreOffers}
                />
              </>
            ) : null}

            <SettingsCard
              icon="log-out-outline"
              title="Cerrar sesión"
              subtitle="Salir de tu cuenta de Shopp en este dispositivo"
              danger
              onPress={handleSignOut}
            />
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Idioma</Text>

            <SettingsCard
              icon="language-outline"
              title="Idioma de la aplicación"
              subtitle={language === "en" ? "English" : "Español"}
              badge={language.toUpperCase()}
              onPress={handleLanguagePress}
            />
          </View>

          {settingsSections}
          {/* <DangerZone /> */}

          <View style={styles.appInfo}>
            <Text style={styles.appInfoText}>Frontend: {FRONTEND_NAME}</Text>
            <Text style={styles.appInfoSeparator}>·</Text>
            <Text style={styles.appInfoText}>Versión {APP_VERSION}</Text>
          </View>
          <Text style={styles.contactEmail}>Contacto: {ADMIN_EMAIL}</Text>

          <View style={styles.footerSpace} />
        </ScrollView>
      </SafeAreaView>

    </View>
  );
}

const styles = StyleSheet.create({
  utilityExportOverlay: {
    flex: 1,
    justifyContent: "center",
    backgroundColor: "#0007",
    padding: 20,
  },
  utilityExportModal: {
    backgroundColor: "#ffffff",
    padding: 20,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    maxWidth: 560,
    width: "100%",
    alignSelf: "center",
    shadowColor: "#0f172a",
    shadowOffset: {
      width: 0,
      height: 8,
    },
    shadowOpacity: 0.14,
    shadowRadius: 18,
    elevation: 10,
  },
  utilityExportTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: "#0f172a",
    marginBottom: 8,
  },
  utilityExportDescription: {
    color: "#64748b",
    marginBottom: 16,
    lineHeight: 20,
  },
  utilityExportScroll: {
    flexGrow: 0,
  },
  utilityExportList: {
    paddingBottom: 4,
  },
  utilityExportRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 14,
    marginBottom: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#dbeafe",
    backgroundColor: "#f8fbff",
  },
  utilityExportInfo: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    minWidth: 0,
  },
  utilityExportInfoIconBox: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: "#eff6ff",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  utilityExportTextBox: {
    flex: 1,
    minWidth: 0,
  },
  utilityExportLabel: {
    fontSize: 16,
    fontWeight: "800",
    color: "#0f172a",
  },
  utilityExportMeta: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 16,
    color: "#64748b",
  },
  utilityExportButton: {
    minWidth: 114,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: "#bfdbfe",
    backgroundColor: "#eff6ff",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  utilityExportButtonIcon: {
    marginRight: 8,
  },
  utilityExportButtonText: {
    fontSize: 14,
    fontWeight: "700",
    color: "#2563eb",
  },
  utilityExportPressed: {
    backgroundColor: "#eff6ff",
    borderColor: "#93c5fd",
  },
  utilityExportDisabled: {
    opacity: 0.45,
  },
  utilityExportClose: {
    marginTop: 4,
    minWidth: 112,
    paddingHorizontal: 18,
    paddingVertical: 12,
    alignSelf: "flex-end",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#ffffff",
  },
  utilityExportClosePressed: {
    backgroundColor: "#f8fafc",
  },
  utilityExportCloseText: {
    color: "#2563eb",
    fontWeight: "800",
  },
  screen: {
    flex: 1,
    backgroundColor: "#f8fafc",
  },

  safeArea: {
    flex: 1,
    backgroundColor: "#f8fafc",
  },

  container: {
    flex: 1,
    backgroundColor: "#f8fafc",
  },

  content: {
    paddingHorizontal: 16,
    paddingTop: 12,
  },

  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 22,
  },

  headerEyebrow: {
    fontSize: 13,
    fontWeight: "700",
    color: "#64748b",
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },

  headerTitle: {
    marginTop: 2,
    fontSize: 30,
    fontWeight: "800",
    color: "#0f172a",
  },

  headerIconBox: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: "#e2e8f0",
    alignItems: "center",
    justifyContent: "center",
  },

  section: {
    marginBottom: 22,
  },

  sectionTitle: {
    marginBottom: 10,
    fontSize: 14,
    fontWeight: "800",
    color: "#475569",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },

  card: {
    minHeight: 76,
    marginBottom: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 18,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#e5e7eb",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    shadowColor: "#0f172a",
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },

  cardPressed: {
    opacity: 0.75,
    transform: [{ scale: 0.99 }],
  },

  disabledCard: {
    opacity: 0.55,
  },

  dangerCard: {
    borderColor: "#fecaca",
    backgroundColor: "#fff7f7",
  },

  cardLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    minWidth: 0,
  },

  cardIconBox: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: "#f1f5f9",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },

  dangerIconBox: {
    backgroundColor: "#fee2e2",
  },

  cardTextBox: {
    flex: 1,
    minWidth: 0,
  },

  cardTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: "#0f172a",
  },

  dangerText: {
    color: "#dc2626",
  },

  cardSubtitle: {
    marginTop: 3,
    fontSize: 13,
    lineHeight: 18,
    color: "#64748b",
  },

  cardRight: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: 10,
  },

  cardBadge: {
    marginRight: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#e0f2fe",
  },

  cardBadgeText: {
    fontSize: 12,
    fontWeight: "800",
    color: "#0369a1",
  },

  userCard: {
    marginBottom: 10,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: 18,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#dbeafe",
    flexDirection: "row",
    alignItems: "center",
    shadowColor: "#0f172a",
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },

  userAvatar: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: "#eff6ff",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },

  userTextBox: {
    flex: 1,
    minWidth: 0,
  },

  userName: {
    fontSize: 16,
    fontWeight: "900",
    color: "#0f172a",
  },

  userEmail: {
    marginTop: 3,
    fontSize: 13,
    fontWeight: "700",
    color: "#475569",
  },

  userId: {
    marginTop: 3,
    fontSize: 11,
    fontWeight: "600",
    color: "#94a3b8",
  },

  permissionsCard: {
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 14,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#e5e7eb",
    shadowColor: "#0f172a",
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },

  permissionsHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 8,
  },

  permissionsHeaderTextBox: {
    flex: 1,
    paddingRight: 10,
  },

  permissionsTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: "#0f172a",
  },

  permissionsSubtitle: {
    marginTop: 3,
    fontSize: 13,
    lineHeight: 18,
    color: "#64748b",
  },

  permissionRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: "#e5e7eb",
  },

  permissionIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "#f1f5f9",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },

  permissionTextBox: {
    flex: 1,
    minWidth: 0,
  },

  permissionTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: "#0f172a",
  },

  permissionDescription: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 16,
    color: "#64748b",
  },

  permissionBadge: {
    marginLeft: 10,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: "#fff",
  },

  permissionBadgeText: {
    fontSize: 12,
    fontWeight: "800",
  },

  permissionNote: {
    marginTop: 8,
    fontSize: 12,
    lineHeight: 17,
    color: "#64748b",
  },

  appInfo: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingTop: 4,
  },

  appInfoText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#94a3b8",
  },

  appInfoSeparator: {
    marginHorizontal: 7,
    fontSize: 12,
    color: "#cbd5e1",
  },

  contactEmail: {
    marginTop: 6,
    textAlign: "center",
    fontSize: 12,
    color: "#94a3b8",
  },

  footerSpace: {
    height: 24,
  },
});
