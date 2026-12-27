#!/usr/bin/env python3
"""
從交通部公路局 115 年新版汽車筆試官方題庫 PDF 完整擷取：
- 全部 1,090 題選擇題（題號、分類、題目、三選項、正確答案）
- 全部標誌／情境／選項圖檔（儲存至 images/）
- 輸出至 data/official-questions.json 供網站直接載入
"""

import json
import re
from pathlib import Path
import pymupdf

PDF_PATH = Path("汽車筆試題庫_公告115.06.9.pdf")
OUT_JSON = Path("data/official-questions.json")
IMG_DIR = Path("images")


def get_category(q_num: int) -> str:
    if 1 <= q_num <= 424:
        return "正確觀念與態度"
    if 425 <= q_num <= 654:
        return "主動停讓文化"
    return "安全駕駛能力"


def clean_text(text: str) -> str:
    text = text.replace("\u3000", " ")
    text = re.sub(r"\s*\n\s*", "", text)
    text = re.sub(r" {2,}", " ", text)
    cjk = r"\u4e00-\u9fff\u3000-\u303f\uff01-\uff5e"
    text = re.sub(rf"(?<=[{cjk}])[ \t]+(?=[{cjk}])", "", text)
    return text.strip()


def normalize_option_markers(text: str) -> str:
    text = re.sub(r"[（(]\s*[1１]\s*[)）]", "(1)", text)
    text = re.sub(r"[（(]\s*[2２]\s*[)）]", "(2)", text)
    text = re.sub(r"[（(]\s*[3３]\s*[)）]", "(3)", text)
    return text


def split_stem_and_options(raw_body: str, img_count: int) -> tuple[str, list[str], bool]:
    """
    回傳 (stem, [opt1, opt2, opt3], is_option_images_question)
    """
    body = normalize_option_markers(clean_text(raw_body))

    m1_list = [m.start() for m in re.finditer(r"\(1\)", body)]
    m2_list = [m.start() for m in re.finditer(r"\(2\)", body)]
    m3_list = [m.start() for m in re.finditer(r"\(3\)", body)]

    chosen = None
    for i3 in reversed(m3_list):
        i2_cands = [x for x in m2_list if x < i3]
        if not i2_cands:
            continue
        i2 = i2_cands[-1]
        i1_cands = [x for x in m1_list if x < i2]
        if not i1_cands:
            continue
        i1 = i1_cands[-1]
        chosen = (i1, i2, i3)
        break

    if not chosen:
        return body, [], False

    i1, i2, i3 = chosen
    stem = body[:i1].strip()
    opt1 = body[i1 + 3 : i2].strip(" 。.")
    opt2 = body[i2 + 3 : i3].strip(" 。.")
    opt3 = body[i3 + 3 :].strip(" 。.")

    # 若三個選項文字皆空（或極短）且本列剛好有 3 張圖 -> 選項為圖片
    if img_count >= 3 and (not opt1 and not opt2 and not opt3):
        return stem, ["圖示選項 1", "圖示選項 2", "圖示選項 3"], True

    # 還原句尾句號（一般文字選項）
    opt1_full = body[i1 + 3 : i2].strip()
    opt2_full = body[i2 + 3 : i3].strip()
    opt3_full = body[i3 + 3 :].strip()

    if not stem and img_count >= 1:
        stem = "請問圖示交通標誌／標線／情境代表何種意義？"

    return stem, [opt1_full, opt2_full, opt3_full], False


def extract_all():
    if not PDF_PATH.exists():
        raise FileNotFoundError(f"找不到 {PDF_PATH}")

    # 清空舊圖片避免殘留
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    for old_f in IMG_DIR.glob("q-*"):
        old_f.unlink()
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)

    doc = pymupdf.open(str(PDF_PATH))

    records: list[dict] = []
    seen_nums: set[int] = set()
    img_saved = 0

    for page in doc:
        page_images = []
        for info in page.get_image_info(xrefs=True):
            xref = info.get("xref")
            bbox = info.get("bbox")
            if xref and bbox:
                page_images.append((xref, pymupdf.Rect(bbox)))

        for tbl in page.find_tables():
            rows_text = tbl.extract()
            for r_idx, row_cells in enumerate(tbl.rows):
                cells_txt = rows_text[r_idx] if r_idx < len(rows_text) else []
                non_empty = [c.strip() for c in cells_txt if c and c.strip()]
                if not non_empty:
                    continue

                # 跳過表頭列（包含被拆成兩列的「答」「案」）
                joined_head = "".join(non_empty[:2]).replace("\n", "")
                if "題號" in joined_head or "答案" in joined_head or non_empty in (["案"], ["答"]):
                    continue

                # 檢查第一格是否為純題號數字
                m_num = re.fullmatch(r"(\d{1,4})", non_empty[0])
                m_ans = re.fullmatch(r"[（(]\s*([123])\s*[)）]", non_empty[1]) if len(non_empty) > 1 else None

                if not m_num or not m_ans:
                    # 屬於前一題跨頁續行文字
                    if records:
                        records[-1]["raw_body"] += " " + " ".join(non_empty)
                    continue

                q_num = int(m_num.group(1))
                ans_idx = int(m_ans.group(1)) - 1
                body_text = " ".join(non_empty[2:]).strip()

                # 找出落在這一列 bbox 內的所有圖片（由左到右排序）
                row_rect = pymupdf.Rect(row_cells.bbox)
                row_imgs = []
                for xref, img_rect in page_images:
                    cy = (img_rect.y0 + img_rect.y1) / 2
                    if row_rect.y0 - 4 <= cy <= row_rect.y1 + 4:
                        row_imgs.append((img_rect.x0, xref))
                row_imgs.sort(key=lambda item: item[0])

                saved_paths = []
                for idx_img, (_, xref) in enumerate(row_imgs):
                    img_data = doc.extract_image(xref)
                    ext = img_data.get("ext", "png")
                    if ext == "jpeg":
                        ext = "jpg"
                    suffix = f"-{idx_img + 1}" if len(row_imgs) > 1 else ""
                    fname = f"q-{q_num}{suffix}.{ext}"
                    (IMG_DIR / fname).write_bytes(img_data["image"])
                    saved_paths.append(f"./images/{fname}")
                    img_saved += 1

                if q_num in seen_nums:
                    continue
                seen_nums.add(q_num)

                records.append(
                    {
                        "num": q_num,
                        "ans": ans_idx,
                        "raw_body": body_text,
                        "images": saved_paths,
                    }
                )

    questions = []
    bad_rows = []
    for rec in sorted(records, key=lambda r: r["num"]):
        q_num = rec["num"]
        imgs = rec["images"]
        stem, options, is_opt_imgs = split_stem_and_options(rec["raw_body"], len(imgs))

        if len(options) != 3 or any(not o for o in options):
            bad_rows.append((q_num, len(imgs), rec["raw_body"][:140]))
            continue

        item = {
            "id": f"thb-{q_num:04d}",
            "number": q_num,
            "category": get_category(q_num),
            "type": "sign" if imgs else "text",
            "question": stem,
            "options": options,
            "answer": rec["ans"],
        }
        if is_opt_imgs and len(imgs) >= 3:
            item["optionImages"] = imgs[:3]
        elif len(imgs) >= 1:
            item["image"] = imgs[0]
            if len(imgs) > 1:
                item["extraImages"] = imgs[1:]

        questions.append(item)

    OUT_JSON.write_text(json.dumps(questions, ensure_ascii=False, indent=2), encoding="utf-8")

    expected = set(range(1, 1091))
    got = {q["number"] for q in questions}
    missing = sorted(expected - got)

    print(f"Extracted questions: {len(questions)} / 1090")
    print(f"Images saved: {img_saved}")
    print(f"Bad rows: {len(bad_rows)}")
    for b in bad_rows[:15]:
        print("  BAD:", b)
    if missing:
        print(f"Missing ({len(missing)}):", missing[:30])


if __name__ == "__main__":
    extract_all()
