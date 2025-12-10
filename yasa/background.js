const DEFAULTS = () => {
  const langRaw = (navigator.languages && navigator.languages[0]) || navigator.language || "ja-JP";
  const motherLang = normalizeLang(langRaw);
  const defaultSecond = motherLang === "en" ? "fr" : "en";

  return {
    enabled: true,
    theme: "dark", // "dark" | "light" | "classic"
    applyTiming: "auto", // "auto" | "onSubtitleButton"
    applyScope: "all",   // "all" | "vod" | "live"

    motherLanguage: motherLang,
    secondLanguage: defaultSecond, // 母国語と異なること

    subtitleTargetLanguage: motherLang,
    audioTargetLanguage: motherLang,

    // 強制トグル（基本オプション）
    forceMotherSubs: false,
    forceMotherAudio: false,

    // 優先順位付きオプション（上から評価、既定の順）
    priorityOptions: [
      { id: "rule1_off_mother", label: "母国語動画では字幕をOFF", enabled: true },
      { id: "rule2_foreign_audio_mother", label: "外国語の動画で、音声トラックに母国語があればそれをON", enabled: true },
      { id: "rule3_foreign_subs_mother", label: "外国語の動画で、字幕に母国語があればそれをON", enabled: true },
      { id: "rule4_foreign_both_mother", label: "外国語の動画で、音声トラックと母国語の字幕があればそれぞれON", enabled: true },
      { id: "rule5_foreign_lang_subs", label: "外国語の動画であれば、その言語の字幕をON", enabled: true },
      { id: "rule6_all_subs_on", label: "全ての動画で字幕をON", enabled: true }
    ],

    // 詳細オプション（トグルで表示）
    detailsEnabled: false,
    // 音声が第二言語なら
    detailsAudioSecond: "same", // 'same'|'first'|'second'|'off'
    detailsSubSecond: "same",   // 'same'|'first'|'second'|'off'
    // 音声が第一言語（母国語）なら
    detailsAudioFirst: "same",  // 'same'|'first'|'second'|'off'
    detailsSubFirst: "same",    // 'same'|'first'|'second'|'off'

    // チャンネル個別ルール（最上位）
    channelRules: [], // {url, action:'subtitleOn'|'subtitleOff'|'translateOn'|'translateOff'|'audioRegisteredMother'|'audioAutoMother'}

    // 内部状態（ドメイン別確定フラグ）
    _resolved: {
      subsDisplay: null, // true/false
      subsTrack: null,   // 'mother'|'videoLang'|'autoMother'|'autoVideoLang'|'off'
      audioTrack: null   // 'mother'|'original'|'autoMother'|'off'
    }
  };
};

function normalizeLang(lang) {
  if (!lang) return "ja";
  const short = lang.toLowerCase().split("-")[0];
  return short || "ja";
}

async function getSettings() {
  const res = await chrome.storage.sync.get("settings");
  if (!res.settings) {
    const defaults = DEFAULTS();
    await chrome.storage.sync.set({ settings: defaults });
    return defaults;
  }
  return res.settings;
}

chrome.runtime.onInstalled.addListener(async () => {
  await getSettings();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "GET_SETTINGS") {
    getSettings().then((settings) => sendResponse({ settings }));
    return true;
  }
  if (msg?.type === "SET_SETTINGS") {
    // 第二言語が母国語と一致しないよう保証
    if (msg.settings.secondLanguage === msg.settings.motherLanguage) {
      msg.settings.secondLanguage = msg.settings.motherLanguage === "en" ? "fr" : "en";
    }
    chrome.storage.sync.set({ settings: msg.settings }).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === "APPLY_SETTINGS_TO_PAGE") {
    chrome.tabs.sendMessage(msg.tabId, { type: "APPLY_SETTINGS", settings: msg.settings });
  }
});
