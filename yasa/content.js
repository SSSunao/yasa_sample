// YouTube字幕/音声トラック制御（メニュー駆動）
// 優先度: 特定チャンネル設定 > 詳細オプション > 基本オプション > 優先順位付きオプション
// 競合はドメイン別 first-match-wins（subsDisplay/subsTrack/audioTrack）

let currentSettings = null;

// 設定受信で即適用（autoトリガ）
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "APPLY_SETTINGS") {
    currentSettings = msg.settings;
    setupObservers();
    applyAll("auto");
  }
});

// 初期取得とイベントバインド
chrome.runtime.sendMessage({ type: "GET_SETTINGS" }, (res) => {
  currentSettings = res?.settings;
  setupObservers();
  // 初期自動適用
  setTimeout(() => applyAll("auto"), 600);
});

function setupObservers() {
  const applyIfNeeded = (trigger) => {
    if (!currentSettings?.enabled) return;
    if (!scopeMatches()) return;
    const timing = currentSettings.applyTiming || "auto";
    if (timing === "auto" && trigger === "auto") applyAll("auto");
    if (timing === "onSubtitleButton" && trigger === "onSubtitleButton") applyAll("onSubtitleButton");
  };

  // ページ遷移・データ更新
  document.addEventListener("yt-navigate-finish", () => setTimeout(() => applyIfNeeded("auto"), 500));
  document.addEventListener("yt-page-data-updated", () => setTimeout(() => applyIfNeeded("auto"), 500));

  // 再生開始
  const bindVideoPlay = () => {
    const player = getPlayer();
    const video = player?.querySelector("video");
    if (video && !video._extPlayBound) {
      video._extPlayBound = true;
      video.addEventListener("play", () => setTimeout(() => applyIfNeeded("auto"), 400));
    }
  };
  bindVideoPlay();

  // CCボタン押下で適用
  const bindCCClick = () => {
    const ccBtn = getCCButton();
    if (ccBtn && !ccBtn._extCCBound) {
      ccBtn._extCCBound = true;
      ccBtn.addEventListener("click", () => applyIfNeeded("onSubtitleButton"));
    }
  };
  bindCCClick();

  // UI変化にも再バインド
  const mo = new MutationObserver(() => {
    bindVideoPlay();
    bindCCClick();
  });
  mo.observe(document.body, { childList: true, subtree: true });
}

function scopeMatches() {
  const scope = currentSettings.applyScope || "all";
  const type = getVideoType(); // 'vod' or 'live'
  if (scope === "all") return true;
  return scope === type;
}

async function applyAll(trigger) {
  if (!currentSettings?.enabled) return;

  const videoLang = detectVideoLanguage() || currentSettings.motherLanguage;
  const audioLang = detectAudioLanguageGuess() || videoLang;

  currentSettings._resolved = { subsDisplay: null, subsTrack: null, audioTrack: null };

  // 1) 特定チャンネル設定
  const chRule = (currentSettings.channelRules || []).find((r) => r.url && location.href.includes(r.url));
  if (chRule) await applyChannelRule(chRule);

  // 2) 詳細オプション
  await applyDetailsOptions(videoLang, audioLang);

  // 3) 基本オプション（強制）
  await applyBasicForces();

  // 4) 優先順位付きオプション
  await applyPriorityList(videoLang);
}

// ---------- 基本/詳細/優先順位ロジック ----------

async function applyBasicForces() {
  // 母国語字幕強制（ONで投稿者字幕優先、無ければ自動翻訳。OFFなら非表示）
  if (currentSettings.forceMotherSubs === true) {
    await setSubtitles(true);
    if (!(await selectSubtitleRegistered(currentSettings.motherLanguage))) {
      await selectSubtitleAutoTranslate(currentSettings.motherLanguage);
    }
    currentSettings._resolved.subsDisplay = true;
    currentSettings._resolved.subsTrack = "mother";
  } else if (currentSettings.forceMotherSubs === false) {
    await setSubtitles(false);
    currentSettings._resolved.subsDisplay = false;
    currentSettings._resolved.subsTrack = "off";
  }

  // 母国語音声強制（ONで投稿者音声優先、無ければ自動翻訳。無ければ何もしない）
  if (currentSettings.forceMotherAudio === true) {
    if (!(await selectAudioRegistered(currentSettings.motherLanguage))) {
      await selectAudioAutoTranslate(currentSettings.motherLanguage);
    }
    currentSettings._resolved.audioTrack = "mother";
  }
}

async function applyDetailsOptions(videoLang, audioLang) {
  if (!currentSettings.detailsEnabled) return;

  // 音声が第二言語なら
  if (audioLang === currentSettings.secondLanguage) {
    await applyDetailPair(currentSettings.detailsAudioSecond, "audio");
    await applyDetailPair(currentSettings.detailsSubSecond, "subs");
  }

  // 音声が第一言語（母国語）なら
  if (audioLang === currentSettings.motherLanguage) {
    await applyDetailPair(currentSettings.detailsAudioFirst, "audio");
    await applyDetailPair(currentSettings.detailsSubFirst, "subs");
  }
}

async function applyDetailPair(mode, domain) {
  // mode: 'same'|'first'|'second'|'off'
  if (!mode || mode === "same") return;
  const d = currentSettings._resolved;

  if (domain === "audio" && d.audioTrack == null) {
    if (mode === "first") {
      await selectAudioRegistered(currentSettings.motherLanguage) || await selectAudioAutoTranslate(currentSettings.motherLanguage);
      d.audioTrack = "mother";
    } else if (mode === "second") {
      await selectAudioRegistered(currentSettings.secondLanguage) || await selectAudioAutoTranslate(currentSettings.secondLanguage);
      d.audioTrack = "mother"; // second指定だが内部識別は簡略化
    } else if (mode === "off") {
      await selectAudioOriginal();
      d.audioTrack = "original";
    }
  } else if (domain === "subs" && d.subsTrack == null) {
    if (mode === "first") {
      await setSubtitles(true);
      await selectSubtitleRegistered(currentSettings.motherLanguage) || await selectSubtitleAutoTranslate(currentSettings.motherLanguage);
      d.subsDisplay = true; d.subsTrack = "mother";
    } else if (mode === "second") {
      await setSubtitles(true);
      await selectSubtitleRegistered(currentSettings.secondLanguage) || await selectSubtitleAutoTranslate(currentSettings.secondLanguage);
      d.subsDisplay = true; d.subsTrack = "mother";
    } else if (mode === "off") {
      await setSubtitles(false);
      d.subsDisplay = false; d.subsTrack = "off";
    }
  }
}

async function applyPriorityList(videoLang) {
  const d = currentSettings._resolved;
  const isMother = videoLang === currentSettings.motherLanguage;

  for (const r of (currentSettings.priorityOptions || [])) {
    if (!r.enabled) continue;

    if (r.id === "rule1_off_mother" && isMother && d.subsDisplay == null) {
      d.subsDisplay = false; await setSubtitles(false); continue;
    }
    if (r.id === "rule2_foreign_audio_mother" && !isMother && d.audioTrack == null) {
      if (await selectAudioRegistered(currentSettings.motherLanguage) || await selectAudioAutoTranslate(currentSettings.motherLanguage)) {
        d.audioTrack = "mother";
      }
      continue;
    }
    if (r.id === "rule3_foreign_subs_mother" && !isMother && d.subsTrack == null) {
      await setSubtitles(true);
      if (await selectSubtitleRegistered(currentSettings.motherLanguage) || await selectSubtitleAutoTranslate(currentSettings.motherLanguage)) {
        d.subsTrack = "mother"; d.subsDisplay = true;
      }
      continue;
    }
    if (r.id === "rule4_foreign_both_mother" && !isMother) {
      if (d.audioTrack == null) {
        if (await selectAudioRegistered(currentSettings.motherLanguage) || await selectAudioAutoTranslate(currentSettings.motherLanguage)) {
          d.audioTrack = "mother";
        }
      }
      if (d.subsTrack == null) {
        await setSubtitles(true);
        if (await selectSubtitleRegistered(currentSettings.motherLanguage) || await selectSubtitleAutoTranslate(currentSettings.motherLanguage)) {
          d.subsTrack = "mother"; d.subsDisplay = true;
        }
      }
      continue;
    }
    if (r.id === "rule5_foreign_lang_subs" && !isMother && d.subsTrack == null) {
      await setSubtitles(true);
      if (await selectSubtitleRegistered(videoLang)) {
        d.subsTrack = "videoLang"; d.subsDisplay = true;
      } else if (await selectSubtitleAutoTranslate(videoLang)) {
        d.subsTrack = "autoVideoLang"; d.subsDisplay = true;
      }
      continue;
    }
    if (r.id === "rule6_all_subs_on" && d.subsDisplay == null) {
      d.subsDisplay = true; await setSubtitles(true);
      continue;
    }
  }
}

// ---------- チャンネル個別ルール ----------
async function applyChannelRule(rule) {
  switch (rule.action) {
    case "subtitleOn":
      await setSubtitles(true);
      currentSettings._resolved.subsDisplay = true;
      break;
    case "subtitleOff":
      await setSubtitles(false);
      currentSettings._resolved.subsDisplay = false;
      break;
    case "translateOn":
      await setSubtitles(true);
      await selectSubtitleAutoTranslate(currentSettings.subtitleTargetLanguage || currentSettings.motherLanguage);
      await selectAudioAutoTranslate(currentSettings.audioTargetLanguage || currentSettings.motherLanguage);
      currentSettings._resolved.subsDisplay = true;
      currentSettings._resolved.subsTrack = "autoMother";
      currentSettings._resolved.audioTrack = "autoMother";
      break;
    case "translateOff":
      await selectAudioOriginal();
      currentSettings._resolved.audioTrack = "original";
      break;
    case "audioRegisteredMother":
      await selectAudioRegistered(currentSettings.motherLanguage);
      currentSettings._resolved.audioTrack = "mother";
      break;
    case "audioAutoMother":
      await selectAudioAutoTranslate(currentSettings.audioTargetLanguage || currentSettings.motherLanguage);
      currentSettings._resolved.audioTrack = "autoMother";
      break;
    default:
      break;
  }
}

// ---------- YouTube DOM operations ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function clickElement(el) {
  if (!el) return false;
  el.click();
  await sleep(120);
  return true;
}

function getPlayer() {
  return document.querySelector("ytd-player") || document.querySelector("#ytd-player");
}

function getGearButton() {
  return document.querySelector(".ytp-settings-button");
}

function getCCButton() {
  return document.querySelector(".ytp-subtitles-button");
}

async function setSubtitles(on) {
  const cc = document.querySelector(".ytp-subtitles-button");
  if (cc) {
    const pressed = cc.getAttribute("aria-pressed") === "true";
    if (pressed !== on) {
      await clickElement(cc);
      await sleep(200);
    }
    return true;
  }
  await openSettingsMenu();
  const subsLabels = getLabelsFor("subtitles");
  const captionsItem = await queryMenuItemByAnyLabels(subsLabels);
  if (!captionsItem) return false;
  await clickElement(captionsItem);
  const onLabels = UI_MENU_LABELS.on[getUiLang()] || UI_MENU_LABELS.on.en;
  const offLabels = UI_MENU_LABELS.off[getUiLang()] || UI_MENU_LABELS.off.en;
  const targetLabels = on ? onLabels : offLabels;
  const switchItem = await queryMenuItemByAnyLabels([targetLabels]);
  if (switchItem) await clickElement(switchItem);
  return true;
}

async function selectSubtitleRegistered(langCode) {
  await openSettingsMenu();
  const subsLabels = getLabelsFor("subtitles");
  const captionsItem = await queryMenuItemByAnyLabels(subsLabels);
  if (!captionsItem) return false;
  await clickElement(captionsItem);

  // find author-provided or auto-generated base track by language
  const langCandidates = getLanguageLabelsFor(langCode);
  const baseItem = await queryMenuItemByAnyLabels([langCandidates]);
  if (baseItem) {
    await clickElement(baseItem);
    return true;
  }
  return false;
}

// Two-step auto-translate: enable base caption, reopen, then pick Auto-translate > target language
async function selectSubtitleAutoTranslate(targetLangCode) {
  // step 1: enable some base caption (prefer target language; else English; else first item except Off)
  await openSettingsMenu();
  const subsLabels = getLabelsFor("subtitles");
  const captionsItem = await queryMenuItemByAnyLabels(subsLabels);
  if (!captionsItem) return false;
  await clickElement(captionsItem);

  let basePicked = false;
  // try targetLang base
  const targetBaseLabels = getLanguageLabelsFor(targetLangCode);
  let baseItem = await queryMenuItemByAnyLabels([targetBaseLabels]);
  if (!baseItem) {
    // fallback: English
    const enLabels = getLanguageLabelsFor("en");
    baseItem = await queryMenuItemByAnyLabels([enLabels]);
  }
  if (!baseItem) {
    // fallback: first non-off item
    const items = Array.from(document.querySelectorAll(".ytp-menuitem") || []);
    const offLabels = UI_MENU_LABELS.off[getUiLang()] || UI_MENU_LABELS.off.en;
    baseItem = items.find((el) => {
      const t = (el.innerText || "").trim();
      return !textIncludesAny(t, offLabels);
    });
  }
  if (baseItem) {
    await clickElement(baseItem);
    basePicked = true;
  }

  // step 2: reopen subtitles and choose Auto-translate
  await openSettingsMenu();
  const captionsItem2 = await queryMenuItemByAnyLabels(subsLabels);
  if (!captionsItem2) return false;
  await clickElement(captionsItem2);

  const autoLabels = UI_MENU_LABELS.autotranslate[getUiLang()] || UI_MENU_LABELS.autotranslate.en;
  const autoItem = await queryMenuItemByAnyLabels([[...autoLabels]]);
  if (!autoItem) return false;
  await clickElement(autoItem);

  // step 3: choose target language from full list (UI-language names)
  const langCandidates = getLanguageLabelsFor(targetLangCode);
  const targetItem = await queryMenuItemByAnyLabels([langCandidates]);
  if (targetItem) {
    await clickElement(targetItem);
    // notify success to popup (for ✔ icon)
    chrome.runtime.sendMessage({ type: "APPLY_SUCCESS", domain: "subs", lang: targetLangCode });
    return true;
  }
  return false;
}

async function selectAudioRegistered(langCode) {
  await openSettingsMenu();
  const audioLabels = getLabelsFor("audio");
  const audioItem = await queryMenuItemByAnyLabels(audioLabels);
  if (!audioItem) return false;
  await clickElement(audioItem);

  const langCandidates = getLanguageLabelsFor(langCode);
  const trackItem = await queryMenuItemByAnyLabels([langCandidates]);
  if (trackItem) {
    await clickElement(trackItem);
    chrome.runtime.sendMessage({ type: "APPLY_SUCCESS", domain: "audio", lang: langCode });
    return true;
  }
  return false;
}

async function selectAudioAutoTranslate(targetLangCode) {
  await openSettingsMenu();
  const audioLabels = getLabelsFor("audio");
  const audioItem = await queryMenuItemByAnyLabels(audioLabels);
  if (!audioItem) return false;
  await clickElement(audioItem);

  // Some UIs might list "Dubbing" entry before languages. We already locate audio by labels.
  const langCandidates = getLanguageLabelsFor(targetLangCode);
  const trackItem = await queryMenuItemByAnyLabels([langCandidates]);
  if (trackItem) {
    await clickElement(trackItem);
    chrome.runtime.sendMessage({ type: "APPLY_SUCCESS", domain: "audio", lang: targetLangCode });
    return true;
  }
  return false;
}

async function selectAudioOriginal() {
  await openSettingsMenu();
  const audioItem = await queryMenuItemByText(["オーディオトラック", "Audio track", "Audio", "Dubbing"]);
  if (!audioItem) return false;
  await clickElement(audioItem);
  const originalItem = await queryMenuItemByText(["オリジナル", "Original"]);
  if (originalItem) {
    await clickElement(originalItem);
    return true;
  }
  return false;
}

async function openSettingsMenu() {
  const gear = document.querySelector(".ytp-settings-button");
  if (!gear) return false;
  await clickElement(gear);
  await sleep(180);
  return true;
}

async function queryMenuItemByText(labels) {
  for (let i = 0; i < 14; i++) {
    const items = Array.from(document.querySelectorAll(".ytp-menuitem") || []);
    const found = items.find((el) => {
      const text = (el.innerText || "").trim();
      return labels.some((l) => text.includes(l));
    });
    if (found) return found;
    await sleep(120);
  }
  return null;
}

async function queryMenuItemByLangCode(code) {
  const labelCandidates = languageLabels(code);
  return await queryMenuItemByText(labelCandidates);
}

function languageLabels(code) {
  const uiLang = normalizeLang((navigator.languages && navigator.languages[0]) || navigator.language || "en");
  if (languageDict[uiLang] && languageDict[uiLang][code]) {
    return languageDict[uiLang][code];
  }
  const dict = {
    en: {
      ja: ["Japanese"],
      en: ["English"],
      fr: ["French"],
      es: ["Spanish"],
      de: ["German"],
      it: ["Italian"],
      zh: ["Chinese"],
      ko: ["Korean"]
    },
    ja: {
      ja: ["日本語"],
      en: ["英語"],
      fr: ["フランス語"],
      es: ["スペイン語"],
      de: ["ドイツ語"],
      it: ["イタリア語"],
      zh: ["中国語"],
      ko: ["韓国語"]
    },
    fr: {
      ja: ["Japonais"],
      en: ["Anglais"],
      fr: ["Français"],
      es: ["Espagnol"],
      de: ["Allemand"],
      it: ["Italien"],
      zh: ["Chinois"],
      ko: ["Coréen"]
    }
    // 必要に応じて他のUI言語も追加
  };

  // UI言語に対応する辞書があればそれを使う
  if (dict[uiLang] && dict[uiLang][code]) {
    return dict[uiLang][code];
  }

  // フォールバック: 英語辞書
  return dict["en"][code] || [code];
}


function detectVideoLanguage() {
  // 厳密には難しいためUI言語近似。必要なら字幕/音声存在で補助
  const uiLang = (navigator.languages && navigator.languages[0]) || navigator.language || "en";
  return normalizeLang(uiLang);
}

function detectAudioLanguageGuess() {
  // 近似：動画言語をそのまま返す
  return detectVideoLanguage();
}

function getVideoType() {
  const isLive = !!document.querySelector('ytd-badge-supported-renderer[icon_type="LIVE"]');
  return isLive ? "live" : "vod";
}

// --- NEW: robust dictionaries and matching helpers ---

function normalizeLang(lang) {
  if (!lang) return "en";
  const short = lang.toLowerCase().split("-")[0];
  return short || "en";
}

const UI_MENU_LABELS = {
  // Subtitles/Captions menu label candidates by UI language
  subtitles: {
    ja: ["字幕", "Subtitles", "Subtitles/CC", "キャプション"],
    en: ["Subtitles", "Subtitles/CC", "Captions"],
    fr: ["Sous-titres", "Sous-titres/CC"],
    es: ["Subtítulos", "Subtítulos/CC"],
    de: ["Untertitel"],
    it: ["Sottotitoli"],
    pt: ["Legendas"],
    ru: ["Субтитры"],
    ko: ["자막"],
    zh: ["字幕"]
  },
  // Audio track menu label candidates by UI language
  audio: {
    ja: ["オーディオトラック", "音声トラック", "オーディオ", "吹き替え", "Dubbing", "Audio track", "Audio"],
    en: ["Audio track", "Audio", "Dubbing"],
    fr: ["Piste audio", "Audio", "Doublage"],
    es: ["Pista de audio", "Audio", "Doblaje"],
    de: ["Audiotrack", "Audio"],
    it: ["Traccia audio", "Audio", "Doppiaggio"],
    pt: ["Faixa de áudio", "Áudio", "Dublagem"],
    ru: ["Дорожка", "Аудио", "Озвучивание"],
    ko: ["오디오 트랙", "오디오", "더빙"],
    zh: ["音轨", "音频", "配音"]
  },
  // Auto-translate entry inside Subtitles
  autotranslate: {
    ja: ["自動翻訳", "自動翻譯"],
    en: ["Auto-translate"],
    fr: ["Traduction automatique"],
    es: ["Traducción automática"],
    de: ["Automatische Übersetzung"],
    it: ["Traduzione automatica"],
    pt: ["Tradução automática"],
    ru: ["Автоматический перевод"],
    ko: ["자동 번역"],
    zh: ["自动翻译", "自動翻譯"]
  },
  // On/Off labels
  on: {
    ja: ["オン"],
    en: ["On"],
    fr: ["Activé", "Marche"],
    es: ["Activado"],
    de: ["An"],
    it: ["Attivo"],
    pt: ["Ligado"],
    ru: ["Вкл"],
    ko: ["켜짐"],
    zh: ["开启", "開啟"]
  },
  off: {
    ja: ["オフ"],
    en: ["Off"],
    fr: ["Désactivé", "Arrêt"],
    es: ["Desactivado"],
    de: ["Aus"],
    it: ["Spento"],
    pt: ["Desligado"],
    ru: ["Выкл"],
    ko: ["꺼짐"],
    zh: ["关闭", "關閉"]
  }
};

// Language name dictionary: target language code -> label in each UI language.
// Partial list shown; extend as needed.
const LANGUAGE_LABELS_BY_UI = {
  en: {
    ja: ["Japanese"],
    en: ["English"],
    fr: ["French"],
    es: ["Spanish"],
    de: ["German"],
    it: ["Italian"],
    pt: ["Portuguese"],
    ru: ["Russian"],
    ko: ["Korean"],
    zh: ["Chinese"]
  },
  ja: {
    ja: ["日本語"],
    en: ["英語"],
    fr: ["フランス語"],
    es: ["スペイン語"],
    de: ["ドイツ語"],
    it: ["イタリア語"],
    pt: ["ポルトガル語"],
    ru: ["ロシア語"],
    ko: ["韓国語"],
    zh: ["中国語"]
  },
  fr: {
    ja: ["Japonais"],
    en: ["Anglais"],
    fr: ["Français"],
    es: ["Espagnol"],
    de: ["Allemand"],
    it: ["Italien"],
    pt: ["Portugais"],
    ru: ["Russe"],
    ko: ["Coréen"],
    zh: ["Chinois"]
  },
  es: {
    ja: ["Japonés"],
    en: ["Inglés"],
    fr: ["Francés"],
    es: ["Español"],
    de: ["Alemán"],
    it: ["Italiano"],
    pt: ["Portugués"],
    ru: ["Ruso"],
    ko: ["Coreano"],
    zh: ["Chino"]
  },
  de: {
    ja: ["Japanisch"],
    en: ["Englisch"],
    fr: ["Französisch"],
    es: ["Spanisch"],
    de: ["Deutsch"],
    it: ["Italienisch"],
    pt: ["Portugiesisch"],
    ru: ["Russisch"],
    ko: ["Koreanisch"],
    zh: ["Chinesisch"]
  },
  it: {
    ja: ["Giapponese"],
    en: ["Inglese"],
    fr: ["Francese"],
    es: ["Spagnolo"],
    de: ["Tedesco"],
    it: ["Italiano"],
    pt: ["Portoghese"],
    ru: ["Russo"],
    ko: ["Coreano"],
    zh: ["Cinese"]
  },
  pt: {
    ja: ["Japonês"],
    en: ["Inglês"],
    fr: ["Francês"],
    es: ["Espanhol"],
    de: ["Alemão"],
    it: ["Italiano"],
    pt: ["Português"],
    ru: ["Russo"],
    ko: ["Coreano"],
    zh: ["Chinês"]
  },
  ru: {
    ja: ["Японский"],
    en: ["Английский"],
    fr: ["Французский"],
    es: ["Испанский"],
    de: ["Немецкий"],
    it: ["Итальянский"],
    pt: ["Португальский"],
    ru: ["Русский"],
    ko: ["Корейский"],
    zh: ["Китайский"]
  },
  ko: {
    ja: ["일본어"],
    en: ["영어"],
    fr: ["프랑스어"],
    es: ["스페인어"],
    de: ["독일어"],
    it: ["이탈리아어"],
    pt: ["포르투갈어"],
    ru: ["러시아어"],
    ko: ["한국어"],
    zh: ["중국어"]
  },
  zh: {
    ja: ["日语", "日語"],
    en: ["英语", "英語"],
    fr: ["法语", "法語"],
    es: ["西班牙语", "西班牙語"],
    de: ["德语", "德語"],
    it: ["意大利语", "意大利語"],
    pt: ["葡萄牙语", "葡萄牙語"],
    ru: ["俄语", "俄語"],
    ko: ["韩语", "韓語"],
    zh: ["中文", "漢語"]
  }
};

// tolerant partial match: ignore counts like (1)(2), fullwidth parentheses, and auto-generated suffixes
function textIncludesAny(elText, candidates) {
  const t = (elText || "").replace(/\s+/g, " ").trim();
  const cleaned = t
    .replace(/（自動生成）/g, "")
    .replace(/\(auto[- ]?generated\)/i, "")
    .replace(/\(\d+\)/g, "")
    .replace(/（\d+）/g, "");
  return candidates.some((c) => cleaned.includes(c));
}

async function queryMenuItemByAnyLabels(labelGroups) {
  for (let i = 0; i < 14; i++) {
    const items = Array.from(document.querySelectorAll(".ytp-menuitem") || []);
    const found = items.find((el) => {
      const text = (el.innerText || "").trim();
      return labelGroups.some((group) => textIncludesAny(text, group));
    });
    if (found) return found;
    await sleep(120);
  }
  return null;
}

function getUiLang() {
  return normalizeLang((navigator.languages && navigator.languages[0]) || navigator.language || "en");
}

function getLabelsFor(type) {
  const ui = getUiLang();
  const table = UI_MENU_LABELS[type];
  const base = table[ui] || table.en;
  // also accept numeric suffix forms like "Subtitles (1)"
  const variantNumeric = base.map((b) => [b, `${b} (1)`, `${b} (2)`, `${b}（1）`, `${b}（2）`]).flat();
  return [base, variantNumeric];
}

function getLanguageLabelsFor(targetCode) {
  const ui = getUiLang();
  const dict = LANGUAGE_LABELS_BY_UI[ui] || LANGUAGE_LABELS_BY_UI.en;
  return dict[targetCode] || [targetCode];
}

// --- UPDATED: use robust labels in DOM operations ---






