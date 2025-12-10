let settings = null;
let dragSrcEl = null;

const LANG_OPTIONS = [
  { code: "ja", label: "日本語" },
  { code: "en", label: "English" },
  { code: "zh", label: "中文" },
  { code: "ko", label: "한국어" },
  { code: "es", label: "Español" },
  { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" },
  { code: "it", label: "Italiano" }
];

const THEMES = ["dark", "light", "classic"];

document.addEventListener("DOMContentLoaded", async () => {
  const res = await sendMessage({ type: "GET_SETTINGS" });
  settings = res?.settings;

  applyTheme(settings.theme || "dark", !!settings.enabled);
  initThemeCycle();
  initEnabledToggle();
  initLanguages();
  initBasicOptions();
  renderPriorityOptions();
  initChannelModal();
  renderChannelRules();
  initDetailsOptions();
  autoSetDefaultsToMotherLanguage();

  window.addEventListener("beforeunload", saveSettings);
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "APPLY_SUCCESS") {
    const btn = document.getElementById("theme-cycle");
    if (!btn) return;
    // show transient check
    const prev = btn.textContent;
    btn.textContent = "✔";
    setTimeout(() => { btn.textContent = prev || "🌓"; }, 1200);
  }
});

function sendMessage(payload) {
  return new Promise((resolve) => chrome.runtime.sendMessage(payload, resolve));
}
function saveSettings() { return sendMessage({ type: "SET_SETTINGS", settings }); }

// Theme cycle button (ライト/クラシック/ダーク循環)
function initThemeCycle() {
  const btn = document.getElementById("theme-cycle");
  btn.addEventListener("click", () => {
    const idx = THEMES.indexOf(settings.theme || "dark");
    const next = THEMES[(idx + 1) % THEMES.length];
    settings.theme = next;
    applyTheme(next, !!settings.enabled);
    saveSettings();
  });
}

function applyTheme(theme, enabled = true) {
  // reset classes
  document.documentElement.classList.remove("theme-light", "theme-classic", "theme-gray-off");
  if (!enabled) {
    document.documentElement.classList.add("theme-gray-off");
    return;
  }
  if (theme === "light") document.documentElement.classList.add("theme-light");
  else if (theme === "classic") document.documentElement.classList.add("theme-classic");
}

// Enabled toggle
function initEnabledToggle() {
  const enabled = document.getElementById("ext-enabled");
  enabled.checked = !!settings.enabled;
  enabled.addEventListener("change", () => {
    settings.enabled = enabled.checked;
    applyTheme(settings.theme || "dark", !!settings.enabled);
    saveSettings();
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (tab) chrome.runtime.sendMessage({ type: "APPLY_SETTINGS_TO_PAGE", tabId: tab.id, settings });
    });
  });
}

// Languages
function initLanguages() {
  const motherSel = document.getElementById("mother-language");
  const secondSel = document.getElementById("second-language");
  const subSel = document.getElementById("subtitle-language");
  const audioSel = document.getElementById("audio-language");

  [motherSel, secondSel, subSel, audioSel].forEach((sel) => {
    sel.innerHTML = "";
    LANG_OPTIONS.forEach(({ code, label }) => {
      const opt = document.createElement("option");
      opt.value = code;
      opt.textContent = label;
      sel.appendChild(opt);
    });
  });

  motherSel.value = settings.motherLanguage || guessMotherLang();

  // 第二言語既定：english。母国語がenglishならfrench
  const defaultSecond = (motherSel.value === "en") ? "fr" : "en";
  settings.secondLanguage = settings.secondLanguage || defaultSecond;
  ensureDistinctFirstSecond();
  secondSel.value = settings.secondLanguage;

  subSel.value = settings.subtitleTargetLanguage || motherSel.value;
  audioSel.value = settings.audioTargetLanguage || motherSel.value;

  motherSel.addEventListener("change", () => {
    settings.motherLanguage = motherSel.value;
    // 第二言語再計算＆重複禁止
    if (!settings.secondLanguage || settings.secondLanguage === settings.motherLanguage) {
      settings.secondLanguage = (settings.motherLanguage === "en") ? "fr" : "en";
    }
    ensureDistinctFirstSecond();
    secondSel.value = settings.secondLanguage;

    // 初期設定では翻訳先を母国語に合わせる（ユーザー上書きがあれば保持）
    if (!settings.subtitleTargetLanguage) {
      settings.subtitleTargetLanguage = motherSel.value;
      subSel.value = motherSel.value;
    }
    if (!settings.audioTargetLanguage) {
      settings.audioTargetLanguage = motherSel.value;
      audioSel.value = motherSel.value;
    }
    saveSettings();
  });

  secondSel.addEventListener("change", () => {
    settings.secondLanguage = secondSel.value;
    ensureDistinctFirstSecond();
    secondSel.value = settings.secondLanguage;
    saveSettings();
  });

  subSel.addEventListener("change", () => {
    settings.subtitleTargetLanguage = subSel.value;
    saveSettings();
  });

  audioSel.addEventListener("change", () => {
    settings.audioTargetLanguage = audioSel.value;
    saveSettings();
  });
}

function ensureDistinctFirstSecond() {
  if (settings.secondLanguage === settings.motherLanguage) {
    const next = LANG_OPTIONS.find(l => l.code !== settings.motherLanguage)?.code || "en";
    settings.secondLanguage = next;
  }
}

function guessMotherLang() {
  const lang = (navigator.languages && navigator.languages[0]) || navigator.language || "ja-JP";
  return normalizeLang(lang);
}

function autoSetDefaultsToMotherLanguage() {
  if (!settings.subtitleTargetLanguage) settings.subtitleTargetLanguage = settings.motherLanguage;
  if (!settings.audioTargetLanguage) settings.audioTargetLanguage = settings.motherLanguage;
}

// Basic options
function initBasicOptions() {
  const timingSel = document.getElementById("apply-timing");
  const scopeSel = document.getElementById("apply-scope");
  const forceSubs = document.getElementById("force-mother-subs");
  const forceAudio = document.getElementById("force-mother-audio");

  timingSel.value = settings.applyTiming || "auto";
  scopeSel.value = settings.applyScope || "all";
  forceSubs.checked = !!settings.forceMotherSubs;
  forceAudio.checked = !!settings.forceMotherAudio;

  timingSel.addEventListener("change", () => { settings.applyTiming = timingSel.value; saveSettings(); });
  scopeSel.addEventListener("change", () => { settings.applyScope = scopeSel.value; saveSettings(); });
  forceSubs.addEventListener("change", () => { settings.forceMotherSubs = forceSubs.checked; saveSettings(); });
  forceAudio.addEventListener("change", () => { settings.forceMotherAudio = forceAudio.checked; saveSettings(); });
}

// Priority options with DnD and order input
function renderPriorityOptions() {
  const list = document.getElementById("options-list");
  list.innerHTML = "";
  settings.priorityOptions = settings.priorityOptions || [];

  // 既定の順番に整える（不足時は補完）
  const defaults = [
    { id: "rule1_off_mother", label: "母国語動画では字幕をOFF" },
    { id: "rule2_foreign_audio_mother", label: "外国語の動画で、音声トラックに母国語があればそれをON" },
    { id: "rule3_foreign_subs_mother", label: "外国語の動画で、字幕に母国語があればそれをON" },
    { id: "rule4_foreign_both_mother", label: "外国語の動画で、音声トラックと母国語の字幕があればそれぞれON" },
    { id: "rule5_foreign_lang_subs", label: "外国語の動画であれば、その言語の字幕をON" },
    { id: "rule6_all_subs_on", label: "全ての動画で字幕をON" }
  ];
  defaults.forEach(def => {
    if (!settings.priorityOptions.find(o => o.id === def.id)) {
      settings.priorityOptions.push({ id: def.id, label: def.label, enabled: true });
    }
  });

  settings.priorityOptions.forEach((opt, idx) => {
    const item = document.createElement("div");
    item.className = "item";
    item.draggable = true;
    item.dataset.id = opt.id;

    if (!opt.enabled) item.classList.add("disabled");

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !!opt.enabled;
    cb.addEventListener("change", () => {
      opt.enabled = cb.checked;
      if (!opt.enabled) {
        item.classList.add("disabled");
        moveOptionToBottom(opt.id);
      } else {
        item.classList.remove("disabled");
      }
      renderPriorityOptions();
      saveSettings();
    });

    const label = document.createElement("div");
    label.textContent = opt.label;

    const orderInput = document.createElement("input");
    orderInput.type = "number";
    orderInput.min = "1";
    orderInput.value = String(idx + 1);
    orderInput.addEventListener("change", () => {
      const newPos = clampIndex(parseInt(orderInput.value, 10) - 1, 0, settings.priorityOptions.length - 1);
      reorderOption(opt.id, newPos);
      renderPriorityOptions();
      saveSettings();
    });

    const handle = document.createElement("div");
    handle.className = "handle";
    handle.textContent = "≡";

    item.addEventListener("dragstart", (e) => {
      dragSrcEl = item;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", item.dataset.id);
      item.style.opacity = "0.4";
    });
    item.addEventListener("dragend", () => {
      item.style.opacity = "1";
      dragSrcEl = null;
    });
    item.addEventListener("dragover", (e) => e.preventDefault());
    item.addEventListener("drop", (e) => {
      e.preventDefault();
      const draggedId = e.dataTransfer.getData("text/plain");
      if (!draggedId) return;
      const fromIdx = settings.priorityOptions.findIndex((o) => o.id === draggedId);
      const toIdx = settings.priorityOptions.findIndex((o) => o.id === opt.id);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
      const [moved] = settings.priorityOptions.splice(fromIdx, 1);
      settings.priorityOptions.splice(toIdx, 0, moved);
      renderPriorityOptions();
      saveSettings();
    });

    item.appendChild(cb);
    item.appendChild(label);
    item.appendChild(orderInput);
    item.appendChild(handle);
    list.appendChild(item);
  });
}

function moveOptionToBottom(id) {
  const arr = settings.priorityOptions;
  const idx = arr.findIndex((o) => o.id === id);
  if (idx < 0) return;
  const [opt] = arr.splice(idx, 1);
  arr.push(opt);
}

function reorderOption(id, newPos) {
  const arr = settings.priorityOptions;
  const idx = arr.findIndex((o) => o.id === id);
  if (idx < 0) return;
  const [opt] = arr.splice(idx, 1);
  arr.splice(newPos, 0, opt);
}
function clampIndex(n, m, M) { return Math.max(m, Math.min(M, n)); }

// Channel rules modal
function initChannelModal() {
  const modal = document.getElementById("channel-modal");
  const openBtn = document.getElementById("open-channel-modal");
  const closeBtn = document.getElementById("close-channel-modal");
  const addBtn = document.getElementById("add-channel-rule");

  openBtn.addEventListener("click", () => {
    modal.setAttribute("aria-hidden", "false");
  });
  closeBtn.addEventListener("click", () => {
    modal.setAttribute("aria-hidden", "true");
    saveSettings();
  });

  addBtn.addEventListener("click", () => {
    const url = document.getElementById("channel-url-input").value.trim();
    const action = document.getElementById("channel-action-input").value;
    if (!url) return;
    settings.channelRules = settings.channelRules || [];
    settings.channelRules.push({ url, action });
    renderChannelRules();
    document.getElementById("channel-url-input").value = "";
    saveSettings();
  });
}

function renderChannelRules() {
  const list = document.getElementById("channel-rule-list");
  if (!list) return;
  list.innerHTML = "";
  (settings.channelRules || []).forEach((rule, idx) => {
    const item = document.createElement("div");
    item.className = "item";
    item.style.gridTemplateColumns = "1fr 200px 60px";

    const url = document.createElement("div");
    url.textContent = rule.url;

    const action = document.createElement("div");
    action.textContent = rule.action;

    const del = document.createElement("button");
    del.className = "btn danger";
    del.textContent = "削除";
    del.addEventListener("click", () => {
      settings.channelRules.splice(idx, 1);
      renderChannelRules();
      saveSettings();
    });

    item.appendChild(url);
    item.appendChild(action);
    item.appendChild(del);
    list.appendChild(item);
  });
}

// Details options
function initDetailsOptions() {
  const toggle = document.getElementById("details-enabled");
  const block = document.getElementById("details-block");

  toggle.checked = !!settings.detailsEnabled;
  block.style.display = settings.detailsEnabled ? "block" : "none";

  toggle.addEventListener("change", () => {
    settings.detailsEnabled = toggle.checked;
    block.style.display = settings.detailsEnabled ? "block" : "none";
    saveSettings();
  });

  const fields = {
    "details-audio-second": "detailsAudioSecond",
    "details-sub-second": "detailsSubSecond",
    "details-audio-first": "detailsAudioFirst",
    "details-sub-first": "detailsSubFirst"
  };
  Object.entries(fields).forEach(([id, key]) => {
    const sel = document.getElementById(id);
    sel.value = settings[key] || "same";
    sel.addEventListener("change", () => {
      settings[key] = sel.value;
      saveSettings();
    });
  });
}

// Reset
document.getElementById("reset-defaults").addEventListener("click", async () => {
  if (!confirm("デフォルト設定に戻しますか？")) return;
  const lang = (navigator.languages && navigator.languages[0]) || navigator.language || "ja-JP";
  const motherLang = normalizeLang(lang);
  const defaultSecond = motherLang === "en" ? "fr" : "en";

  settings = {
    enabled: true,
    theme: "dark",
    applyTiming: "auto",
    applyScope: "all",
    motherLanguage: motherLang,
    secondLanguage: defaultSecond,
    subtitleTargetLanguage: motherLang,
    audioTargetLanguage: motherLang,
    forceMotherSubs: false,
    forceMotherAudio: false,
    priorityOptions: [
      { id: "rule1_off_mother", label: "母国語動画では字幕をOFF", enabled: true },
      { id: "rule2_foreign_audio_mother", label: "外国語の動画で、音声トラックに母国語があればそれをON", enabled: true },
      { id: "rule3_foreign_subs_mother", label: "外国語の動画で、字幕に母国語があればそれをON", enabled: true },
      { id: "rule4_foreign_both_mother", label: "外国語の動画で、音声トラックと母国語の字幕があればそれぞれON", enabled: true },
      { id: "rule5_foreign_lang_subs", label: "外国語の動画であれば、その言語の字幕をON", enabled: true },
      { id: "rule6_all_subs_on", label: "全ての動画で字幕をON", enabled: true }
    ],
    detailsEnabled: false,
    detailsAudioSecond: "same",
    detailsSubSecond: "same",
    detailsAudioFirst: "same",
    detailsSubFirst: "same",
    channelRules: [],
    _resolved: { subsDisplay: null, subsTrack: null, audioTrack: null }
  };
  await saveSettings();
  applyTheme(settings.theme);
  initEnabledToggle();
  initLanguages();
  initBasicOptions();
  renderPriorityOptions();
  renderChannelRules();
  initDetailsOptions();
});

// Helpers
function normalizeLang(lang) {
  if (!lang) return "ja";
  const short = lang.toLowerCase().split("-")[0];
  return short || "ja";
}
