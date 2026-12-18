import { NodeChatProvider, useUnreadCount } from "@/src/api/providers/node/useChatBackend";
import { OfflineMusic, rememberMusic } from "./OfflineMusic";
import { flush, watchQueue } from "@/src/services/chatOutbox";
import { AppState as QueueAppState } from "react-native";
import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { I18nText as Text } from "@/src/i18n";
import AuthStack from "@/src/navigation/AuthStack";
import DialogHost from "@/src/components/ui/alert/DialogHost";
import { PostgresLibraryScreen } from "@/src/screens/library/LibraryScreen";
import BarcodeSettingsScreen from "@/src/screens/settings/BarcodeSettingsScreen";
import SearchEngines from "@/src/screens/settings/SearchEngines";
import NodeSettingsSections from "@/src/screens/auth/node/NodeSettingsSections";
import {
  NodeSettingsUtility,
  UtilityCard,
} from "@/src/screens/auth/node/NodeUtilityScreens";
import NodeShoppingListsScreen, {
  openNodeDashboard,
} from "@/src/screens/auth/node/NodeShoppingListsScreen";
import NodeChatScreen from "@/src/screens/auth/node/NodeChatScreen";
import NodeProfileScreen from "@/src/screens/auth/node/NodeProfileScreen";
import { NodeResetPasswordScreen } from "@/src/screens/auth/node/NodeAuthScreens";
import NodeEmailChangeScreen from "@/src/screens/auth/node/NodeEmailChangeScreen";
import NodeMusicPlaylistsScreen from "@/src/screens/auth/node/NodeMusicPlaylistsScreen";
import NodeClassicalPlaylistsScreen from "@/src/screens/auth/node/NodeClassicalPlaylistsScreen";
import PlaybackProvider from "@/src/components/playback/PlaybackProvider";
import WebAlertModal from "@/src/components/ui/alert/WebAlertModal";
import { safeAlert } from "@/src/components/ui/alert/safeAlert";
import { useNodeAuth } from "@/src/context/NodeAuthContext";

const APP_MODE = String(process.env.EXPO_PUBLIC_APP_MODE || "development")
  .trim()
  .toLowerCase();
const ACCESS_MODE = String(process.env.EXPO_PUBLIC_ACCESS_MODE || "landing")
  .trim()
  .toLowerCase();
const DEFAULT_AUTH_ACCESS_MODE =
  APP_MODE === "development" ? "development" : ACCESS_MODE;

const utilityAccess = {
  chat: { label: "Chat", permission: "chat", defaultEnabled: true },
  stores: { label: "Tiendas", permission: "stores" },
  scanner: { label: "Escáner", permission: "scanner" },
  music: { label: "Música", permission: "musicPlaylist" },
  classical: { label: "Música clásica", permission: "classicalMusic", defaultEnabled: true },
  library: { label: "Biblioteca de enlaces", permission: "library" },
};

function canAccessUtility(user, { permission, defaultEnabled = false }) {
  return permission === "scanner" || user.role === "admin" ||
    (user.permissions?.[permission] ?? defaultEnabled) === true;
}

function NodeTabs({ children, active, onSelect }) {
  const unread = useUnreadCount();
  const tabs = [
    ["shopping", "Compras", "cart"],
    ["stores", "Tiendas", "storefront"],
    ["chat", "Chat", "chatbox-ellipses"],
    ["scanner", "Escáner", "barcode"],
    ["settings", "Menú", "menu"],
  ];

  return (
    <View style={styles.shell}>
      <View style={styles.tabContent}>{children}</View>
      <SafeAreaView edges={["bottom", "left", "right"]} style={styles.tabBar}>
        {tabs.map(([id, label, icon]) => {
          const selected = id === active;
          const color = selected ? "#2563eb" : "#64748b";
          return (
            <Pressable
              key={id}
              accessibilityRole="tab"
              accessibilityLabel={id === "chat" && unread ? `Chat, ${unread} sin leer` : label}
              accessibilityState={{ selected }}
              onPress={() => onSelect(id)}
              style={styles.tab}
            >
              <View style={{position:"relative"}}>
                <Ionicons name={icon} size={23} color={color} />
                {id === "chat" && unread > 0 && (
                  <View pointerEvents="none" style={styles.chatBadge}>
                    <Text style={{color:"#fff",fontSize:11,lineHeight:14,fontWeight:"800"}}>{unread > 99 ? "99+" : String(unread)}</Text>
                  </View>
                )}
              </View>
              <Text style={[styles.tabLabel, { color }]}>{label}</Text>
            </Pressable>
          );
        })}
      </SafeAreaView>
    </View>
  );
}

function SessionRestoreError({ error, onRetry, onSignOut, token }) {
  const [local, setLocal] = useState(false);
  if (local) return <OfflineMusic token={token} onRetry={onRetry} />;
  return (
    <View style={styles.center}>
      <Text style={styles.title}>No se pudo comprobar la sesión</Text>
      <Text style={styles.message}>
        {error || "Comprueba que Express esté disponible."}
      </Text>
      {!!token && <Pressable accessibilityRole="button" style={styles.linkButton} onPress={() => setLocal(true)}>
        <Text style={styles.linkText}>Consultar música sin conexión</Text>
      </Pressable>}
      <Pressable
        accessibilityRole="button"
        style={styles.button}
        onPress={onRetry}
      >
        <Text style={styles.buttonText}>Reintentar</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        style={styles.linkButton}
        onPress={onSignOut}
      >
        <Text style={styles.linkText}>Volver al inicio de sesión</Text>
      </Pressable>
    </View>
  );
}

export default function NodeAppNavigator() {
  const [activeScreen, updateActiveScreen] = useState(() =>
    Platform.OS === "web" &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("shoppScreen") ===
      "settings"
      ? "settings"
      : "shopping",
  );
  const [profileOrigin, setProfileOrigin] = useState("shopping");
  const [accessDialog, setAccessDialog] = useState(null);
  const [signedOutAccessMode, setSignedOutAccessMode] = useState(
    DEFAULT_AUTH_ACCESS_MODE,
  );
  const navigationRequest = useRef(0);
  const setActiveScreen = (screen) => {
    navigationRequest.current += 1;
    updateActiveScreen(screen);
  };
  const {
    status,
    session,
    user,
    accessToken,
    error,
    signOut,
    reloadSession,
    reloadAccount,
    updateProfile,
    clearScanHistory,
    requestEmailChange,
    confirmEmailChange,
  } = useNodeAuth();

  React.useEffect(() => {
    if (status !== 'signed_in' || !user?.id || !accessToken) return;
    const sync = () => flush(user.id, accessToken).catch(() => console.warn('Sincronización de playlists pendiente.'));
    let timer;
    const unsubscribe = watchQueue(() => { clearTimeout(timer); timer = setTimeout(sync, 500); });
    const resume = QueueAppState.addEventListener('change', state => { if (state === 'active') sync(); });
    const interval = setInterval(sync, 60000);
    globalThis.window?.addEventListener?.('online', sync);
    sync();
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      unsubscribe();
      resume.remove();
      globalThis.window?.removeEventListener?.('online', sync);
    };
  }, [status, user?.id, accessToken]);

  React.useEffect(() => {
    if (status === 'signed_in' && user?.id && accessToken && session?.expiresAt) {
      const types = [];
      if (canAccessUtility(user, utilityAccess.music)) types.push('playlist');
      if (canAccessUtility(user, utilityAccess.classical)) types.push('classical');
      rememberMusic(accessToken, session.expiresAt, user.id, types).catch(() => {});
    }
  }, [status, user, accessToken, session?.expiresAt]);

  if (status === "loading") {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#2563eb" />
        <Text style={styles.message}>Comprobando sesión Node…</Text>
      </View>
    );
  }
  if (status === "error")
    return (
      <SessionRestoreError token={accessToken}
        error={error}
        onRetry={reloadSession}
        onSignOut={signOut}
      />
    );
  if (status === "signed_in" && user) {
    const showAccessAlert = (title, message, buttons) => {
      if (Platform.OS === "web") {
        setAccessDialog({ type: "alert", title, message, buttons });
      } else {
        safeAlert(title, message, buttons);
      }
    };
    const selectTab = async (tab) => {
      const utility = utilityAccess[tab];
      if (!utility) {
        setActiveScreen(tab);
        return;
      }

      const request = ++navigationRequest.current;
      try {
        const account = await reloadAccount();
        if (request !== navigationRequest.current) return;
        if (!account || account.id !== user.id) return;
        if (canAccessUtility(account, utility)) {
          setActiveScreen(tab);
          return;
        }
        showAccessAlert(utility.label, "Un administrador puede activar este permiso en Gestión de usuarios.");
      } catch (error) {
        if (request !== navigationRequest.current) return;
        if (error?.status === 401 || error?.status === 403) {
          showAccessAlert(utility.label, error.message);
          return;
        }
        showAccessAlert(utility.label, "No se pudieron comprobar los permisos.", [
          { text: "Cancelar", style: "cancel" },
          { text: "Reintentar", onPress: () => selectTab(tab) },
        ]);
      }
    };
    const closeAccessDialog = () => setAccessDialog(null);
    const withTabs = (screen, active = activeScreen) => (
      <NodeChatProvider key={user.id} accessToken={canAccessUtility(user, utilityAccess.chat) ? accessToken : null}>
      <NodeTabs active={active} onSelect={selectTab}>
        {screen}
        {accessDialog && (
          <WebAlertModal
            dialog={accessDialog}
            onSelect={(index) => {
              closeAccessDialog();
              accessDialog.buttons?.[index]?.onPress?.();
            }}
            onClose={closeAccessDialog}
          />
        )}
      </NodeTabs>
      </NodeChatProvider>
    );
    const openProfile = (origin) => {
      setProfileOrigin(origin);
      setActiveScreen("profile");
    };
    const backToSettings = () => setActiveScreen("settings");
    if (activeScreen === "settings") {
      return withTabs(
        <NodeSettingsUtility
          user={user}
          onProfile={() => openProfile("settings")}
          onDashboard={() => openNodeDashboard(user)}
          onSignOut={() => {
            setActiveScreen("shopping");
            signOut();
          }}
          onStoreCatalog={() => setActiveScreen("storeCatalog")}
        >
          <NodeSettingsSections
            user={user}
            accessToken={accessToken}
            openBarcodeSettings={() => setActiveScreen("barcodeSettings")}
            openSearchEngines={() => setActiveScreen("searchEngines")}
          />
        </NodeSettingsUtility>,
      );
    }
    if (activeScreen === "library" && canAccessUtility(user, utilityAccess.library)) {
      return withTabs(
        <>
          <PostgresLibraryScreen key={user.id} accessToken={accessToken} onBack={() => setActiveScreen("shopping")} />
          <DialogHost />
        </>,
        "shopping",
      );
    }
    if (
      activeScreen === "barcodeSettings" ||
      activeScreen === "searchEngines"
    ) {
      return withTabs(
        <View style={styles.tabContent}>
          <UtilityCard
            icon="arrow-back"
            title="Volver a Ajustes"
            onPress={backToSettings}
          />
          {activeScreen === "barcodeSettings" ? (
            <BarcodeSettingsScreen embedded />
          ) : (
            <SearchEngines embedded />
          )}
        </View>,
        "settings",
      );
    }
    if (activeScreen === "profile")
      return withTabs(
        <NodeProfileScreen
          key={user.id}
          user={user}
          accessToken={accessToken}
          onBack={() => selectTab(profileOrigin)}
          onUpdateProfile={updateProfile}
          onClearScanHistory={clearScanHistory}
          onChangePassword={() => setActiveScreen("password")}
          onChangeEmail={() => setActiveScreen("email")}
        />,
        profileOrigin === "storeCatalog"
          ? "settings"
          : profileOrigin,
      );
    if (activeScreen === "email")
      return (
        <NodeEmailChangeScreen
          user={user}
          onBack={() => setActiveScreen("profile")}
          onRequestCode={requestEmailChange}
          onConfirmCode={confirmEmailChange}
          onDone={() => {
            setSignedOutAccessMode("login");
            signOut();
          }}
        />
      );
    if (activeScreen === "music" && canAccessUtility(user, utilityAccess.music))
      return withTabs(
        <PlaybackProvider key="music">
          <NodeMusicPlaylistsScreen
            key={user.id}
            playlistOwnerId={user.id}
            onBack={() => setActiveScreen("shopping")}
          />
        </PlaybackProvider>,
        "shopping",
      );
    if (activeScreen === "classical" && canAccessUtility(user, utilityAccess.classical)) {
      return withTabs(
        <PlaybackProvider key="classical">
          <NodeClassicalPlaylistsScreen
            key={user.id}
            playlistOwnerId={user.id}
            onBack={() => setActiveScreen("shopping")}
          />
        </PlaybackProvider>,
        "shopping",
      );
    }
    if (activeScreen === "password") {
      const navigation = {
        navigate: (routeName) => {
          if (routeName === "AuthHome") setActiveScreen("profile");
          if (routeName === "Login") {
            setSignedOutAccessMode("login");
            signOut();
          }
        },
      };
      return (
        <NodeResetPasswordScreen
          route={{ params: { email: user.email } }}
          navigation={navigation}
          onPasswordResetComplete={() => {
            setSignedOutAccessMode("login");
            signOut();
          }}
        />
      );
    }
    if (activeScreen === "chat" && canAccessUtility(user, utilityAccess.chat))
      return withTabs(
        <NodeChatScreen
          user={user}
          accessToken={accessToken}
          onBack={() => setActiveScreen("shopping")}
        />,
      );
    const storePage =
      user.role === "admin"
        ? { storeCatalog: "catalog" }[activeScreen]
        : undefined;
    const section =
      (activeScreen === "stores" || activeScreen === "scanner") &&
      canAccessUtility(user, utilityAccess[activeScreen])
        ? activeScreen
        : storePage
          ? "stores"
          : "shopping";
    return withTabs(
      <NodeShoppingListsScreen
        section={section}
        storePage={storePage}
        onBackFromStores={storePage ? backToSettings : undefined}
        user={user}
        accessToken={accessToken}
        onSignOut={signOut}
        onOpenProfile={() => openProfile(activeScreen)}
        onOpenMusic={() => selectTab("music")}
        onOpenClassical={() => selectTab("classical")}
        onOpenLibrary={() => selectTab("library")}
      />,
      storePage ? "settings" : section,
    );
  }

  return <AuthStack accessMode={signedOutAccessMode} backendProvider="node" />;
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: "#fff" },
  tabContent: { flex: 1, minHeight: 0 },
  chatBadge: { position:"absolute", top:-6, left:14, minWidth:19, height:19, paddingHorizontal:4,
    borderRadius:10, backgroundColor:"#dc2626", borderWidth:1, borderColor:"#fff",
    justifyContent:"center", alignItems:"center", zIndex:2 },
  tabBar: {
    flexShrink: 0,
    flexDirection: "row",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#e2e8f0",
    backgroundColor: "#fff",
  },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: 56,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingVertical: 5,
  },
  tabLabel: { fontSize: 11, fontWeight: "600", textAlign: "center" },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 28,
    backgroundColor: "#f8fafc",
  },
  title: {
    color: "#0f172a",
    fontSize: 23,
    fontWeight: "800",
    textAlign: "center",
  },
  message: {
    color: "#64748b",
    fontSize: 15,
    lineHeight: 22,
    marginTop: 12,
    textAlign: "center",
  },
  button: {
    backgroundColor: "#2563eb",
    borderRadius: 12,
    marginTop: 22,
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  buttonText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  linkButton: { padding: 14, marginTop: 6 },
  linkText: { color: "#2563eb", fontWeight: "700" },
});
