// 台灣道路交通標誌 SVG 繪製（標準幾何比例）
const SIGN_SVGS = {
  stop: `
    <svg viewBox="0 0 120 120" width="96" height="96" role="img" aria-label="停車再開標誌（紅色八角形白字停）">
      <polygon points="36,8 84,8 112,36 112,84 84,112 36,112 8,84 8,36" fill="#C62828" stroke="#FFFFFF" stroke-width="4"/>
      <polygon points="38,13 82,13 107,38 107,82 82,107 38,107 13,82 13,38" fill="none" stroke="#FFFFFF" stroke-width="2.5"/>
      <text x="60" y="75" text-anchor="middle" fill="#FFFFFF" font-size="44" font-weight="700" font-family="Noto Sans TC, sans-serif">停</text>
    </svg>`,
  yield: `
    <svg viewBox="0 0 120 120" width="96" height="96" role="img" aria-label="讓路標誌（紅邊白底倒三角形）">
      <polygon points="10,16 110,16 60,106" fill="#FFFFFF" stroke="#C62828" stroke-width="11" stroke-linejoin="round"/>
      <text x="60" y="58" text-anchor="middle" fill="#212121" font-size="28" font-weight="700" font-family="Noto Sans TC, sans-serif">讓</text>
    </svg>`,
  no_entry: `
    <svg viewBox="0 0 120 120" width="96" height="96" role="img" aria-label="禁止進入標誌（紅圓白橫槓）">
      <circle cx="60" cy="60" r="52" fill="#C62828" stroke="#FFFFFF" stroke-width="3"/>
      <rect x="22" y="49" width="76" height="22" rx="3" fill="#FFFFFF"/>
    </svg>`,
  no_stopping: `
    <svg viewBox="0 0 120 120" width="96" height="96" role="img" aria-label="禁止臨時停車標誌（藍底紅框紅叉）">
      <circle cx="60" cy="60" r="50" fill="#1565C0" stroke="#C62828" stroke-width="12"/>
      <line x1="25" y1="25" x2="95" y2="95" stroke="#C62828" stroke-width="11"/>
      <line x1="95" y1="25" x2="25" y2="95" stroke="#C62828" stroke-width="11"/>
    </svg>`,
  no_parking: `
    <svg viewBox="0 0 120 120" width="96" height="96" role="img" aria-label="禁止停車標誌（藍底紅框單紅斜線）">
      <circle cx="60" cy="60" r="50" fill="#1565C0" stroke="#C62828" stroke-width="12"/>
      <line x1="25" y1="25" x2="95" y2="95" stroke="#C62828" stroke-width="11"/>
    </svg>`,
  no_left_turn: `
    <svg viewBox="0 0 120 120" width="96" height="96" role="img" aria-label="禁止左轉標誌">
      <circle cx="60" cy="60" r="50" fill="#FFFFFF" stroke="#C62828" stroke-width="10"/>
      <path d="M72 86 V54 Q72 44 62 44 H38" fill="none" stroke="#212121" stroke-width="9" stroke-linecap="round"/>
      <polygon points="30,44 46,33 46,55" fill="#212121"/>
      <line x1="25" y1="25" x2="95" y2="95" stroke="#C62828" stroke-width="9"/>
    </svg>`,
  no_uturn: `
    <svg viewBox="0 0 120 120" width="96" height="96" role="img" aria-label="禁止迴車標誌">
      <circle cx="60" cy="60" r="50" fill="#FFFFFF" stroke="#C62828" stroke-width="10"/>
      <path d="M76 86 V50 A16 16 0 0 0 44 50 V72" fill="none" stroke="#212121" stroke-width="9" stroke-linecap="round"/>
      <polygon points="44,86 33,68 55,68" fill="#212121"/>
      <line x1="25" y1="25" x2="95" y2="95" stroke="#C62828" stroke-width="9"/>
    </svg>`,
  speed_50: `
    <svg viewBox="0 0 120 120" width="96" height="96" role="img" aria-label="最高速限50公里標誌">
      <circle cx="60" cy="60" r="50" fill="#FFFFFF" stroke="#C62828" stroke-width="11"/>
      <text x="60" y="75" text-anchor="middle" fill="#212121" font-size="44" font-weight="700" font-family="Ranade, sans-serif">50</text>
    </svg>`,
  warn_pedestrian: `
    <svg viewBox="0 0 120 120" width="96" height="96" role="img" aria-label="當心行人警告標誌（紅邊白底正三角形）">
      <polygon points="60,12 110,102 10,102" fill="#FFFFFF" stroke="#C62828" stroke-width="10" stroke-linejoin="round"/>
      <circle cx="60" cy="44" r="6" fill="#212121"/>
      <path d="M60 52 L56 72 L46 90 M56 72 L68 90 M48 64 L60 56 L72 64" fill="none" stroke="#212121" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`,
  warn_slippery: `
    <svg viewBox="0 0 120 120" width="96" height="96" role="img" aria-label="路面濕滑警告標誌">
      <polygon points="60,12 110,102 10,102" fill="#FFFFFF" stroke="#C62828" stroke-width="10" stroke-linejoin="round"/>
      <rect x="44" y="46" width="32" height="16" rx="4" fill="#212121"/>
      <path d="M46 68 Q38 78 50 88 M74 68 Q66 78 78 88" fill="none" stroke="#212121" stroke-width="4.5" stroke-linecap="round"/>
    </svg>`,
  roundabout: `
    <svg viewBox="0 0 120 120" width="96" height="96" role="img" aria-label="圓環遵行方向標誌（藍底白箭頭逆時針）">
      <circle cx="60" cy="60" r="52" fill="#1565C0"/>
      <path d="M60 28 A32 32 0 1 0 88 76" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round"/>
      <polygon points="60,18 74,34 52,36" fill="#FFFFFF"/>
      <polygon points="94,64 90,84 76,72" fill="#FFFFFF"/>
    </svg>`,
};

export function renderSignMarkup(signKey) {
  return SIGN_SVGS[signKey] || "";
}
