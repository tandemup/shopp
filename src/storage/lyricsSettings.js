import AsyncStorage from "@react-native-async-storage/async-storage";

const KEY = "@shopp/lyricsSettings";

export const DEFAULT_SETTINGS = {
  displayMode: "both",
  translationLanguage: "es",
  translationFirst: false,
  fixedHeight: true,

  original: {
    color: "#FACC15",
    fontSize: 18,
    bold: false,
    italic: true,
  },

  translation: {
    color: "#FFFFFF",
    fontSize: 16,
    bold: false,
    italic: false,
  },
};

export async function saveLyricsSettings(settings) {
  await AsyncStorage.setItem(KEY, JSON.stringify(settings));
}

export async function loadLyricsSettings() {
  const value = await AsyncStorage.getItem(KEY);

  return value ? JSON.parse(value) : DEFAULT_SETTINGS;
}
