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

  if (!value) return DEFAULT_SETTINGS;
  let stored;
  try { stored = JSON.parse(value); } catch { return DEFAULT_SETTINGS; }
  const result = { ...DEFAULT_SETTINGS };
  if (["both", "translation", "original", "hidden"].includes(stored?.displayMode))
    result.displayMode = stored.displayMode;
  result.translationFirst = stored?.translationFirst === true;
  for (const key of ["original", "translation"]) {
    const item = stored?.[key];
    const style = { ...DEFAULT_SETTINGS[key] };
    if (typeof item?.color === "string" && /^#[a-f0-9]{6}$/i.test(item.color)) style.color = item.color;
    if (Number.isFinite(item?.fontSize)) style.fontSize = Math.min(36, Math.max(10, Math.round(item.fontSize)));
    for (const flag of ["bold", "italic"]) if (typeof item?.[flag] === "boolean") style[flag] = item[flag];
    result[key] = style;
  }
  return result;
}
