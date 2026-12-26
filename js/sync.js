// GitHub Secret Gist 自動雲端同步模組
// Token 僅儲存於本機瀏覽器，絕不包含在進度備份檔中
const SYNC_CFG_KEY = "tw_car_exam_sync_cfg_v1";
const GIST_FILENAME = "tw-car-exam-sync.json";
const GIST_DESCRIPTION = "路考筆記｜2026 台灣汽車駕照筆試雲端同步進度（請勿手動刪除）";

export function loadSyncConfig() {
  try {
    const raw = localStorage.getItem(SYNC_CFG_KEY);
    if (!raw) return { token: "", gistId: "", lastSyncedAt: null };
    return { token: "", gistId: "", lastSyncedAt: null, ...JSON.parse(raw) };
  } catch {
    return { token: "", gistId: "", lastSyncedAt: null };
  }
}

export function saveSyncConfig(cfg) {
  try {
    localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(cfg));
  } catch {
    // 忽略儲存錯誤
  }
}

export function clearSyncConfig() {
  try {
    localStorage.removeItem(SYNC_CFG_KEY);
  } catch {
    // 忽略錯誤
  }
}

async function githubFetch(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  if (res.status === 401) {
    throw new Error("GitHub Token 無效或已過期，請重新檢查。");
  }
  if (res.status === 403) {
    throw new Error("權限不足：請確認建立 Token 時有勾選 gist 權限。");
  }
  if (!res.ok) {
    throw new Error(`GitHub 同步失敗（HTTP ${res.status}）`);
  }
  return res.json();
}

async function findExistingSyncGist(token) {
  const gists = await githubFetch("https://api.github.com/gists?per_page=100", token);
  if (!Array.isArray(gists)) return null;
  const match = gists.find((g) => g.files && g.files[GIST_FILENAME]);
  return match ? match.id : null;
}

async function createSyncGist(token, state) {
  const created = await githubFetch("https://api.github.com/gists", token, {
    method: "POST",
    body: JSON.stringify({
      description: GIST_DESCRIPTION,
      public: false,
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(state, null, 2),
        },
      },
    }),
  });
  return created.id;
}

export async function pullFromGist(cfg) {
  if (!cfg.token) return null;
  let gistId = cfg.gistId;
  if (!gistId) {
    gistId = await findExistingSyncGist(cfg.token);
    if (!gistId) return null;
  }

  const gist = await githubFetch(`https://api.github.com/gists/${gistId}`, cfg.token);
  const file = gist.files?.[GIST_FILENAME];
  if (!file || !file.content) return { gistId, state: null };

  const remoteState = JSON.parse(file.content);
  return { gistId, state: remoteState };
}

export async function pushToGist(cfg, state) {
  if (!cfg.token) return null;
  let gistId = cfg.gistId;

  if (!gistId) {
    gistId = await findExistingSyncGist(cfg.token);
  }

  if (!gistId) {
    gistId = await createSyncGist(cfg.token, state);
  } else {
    await githubFetch(`https://api.github.com/gists/${gistId}`, cfg.token, {
      method: "PATCH",
      body: JSON.stringify({
        files: {
          [GIST_FILENAME]: {
            content: JSON.stringify(state, null, 2),
          },
        },
      }),
    });
  }

  const updatedCfg = {
    ...cfg,
    gistId,
    lastSyncedAt: Date.now(),
  };
  saveSyncConfig(updatedCfg);
  return updatedCfg;
}

// 連線並雙向比對：若雲端已有較新進度則拉取，否則將本機進度推上雲端
export async function connectAndSync(token, localState) {
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new Error("請輸入 GitHub Token。");
  }

  let cfg = { ...loadSyncConfig(), token: cleanToken };
  const pulled = await pullFromGist(cfg);

  if (pulled && pulled.state) {
    cfg.gistId = pulled.gistId;
    const remoteUpdated = Number(pulled.state.updatedAt) || 0;
    const localUpdated = Number(localState.updatedAt) || 0;

    if (remoteUpdated > localUpdated || (localState.answeredTotal === 0 && pulled.state.answeredTotal > 0)) {
      cfg.lastSyncedAt = Date.now();
      saveSyncConfig(cfg);
      return { cfg, state: pulled.state, direction: "pulled" };
    }
  }

  const stamped = { ...localState, updatedAt: Date.now() };
  const savedCfg = await pushToGist(cfg, stamped);
  return { cfg: savedCfg, state: stamped, direction: "pushed" };
}
