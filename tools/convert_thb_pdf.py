#!/usr/bin/env python3
"""
交通部公路局汽車筆試官方題庫 PDF / TXT 轉 JSON 小工具
使用方式：
  python tools/convert_thb_pdf.py 官方題庫.pdf -o official_questions.json
  或先將 PDF 內容複製存成 .txt 後執行：
  python tools/convert_thb_pdf.py 官方題庫.txt -o official_questions.json

轉出的 JSON 檔案可直接拖曳或上傳至「路考筆記」網站的「錯題與題庫」分頁匯入。
"""

import argparse
import json
import re
import sys
from pathlib import Path


def extract_text_from_pdf(pdf_path: Path) -> str:
    try:
        from pypdf import PdfReader
    except ImportError:
        print("找不到 pypdf 套件。請先執行：pip install pypdf", file=sys.stderr)
        sys.exit(1)

    reader = PdfReader(str(pdf_path))
    pages = [page.extract_text() or "" for page in reader.pages]
    return "\n".join(pages)


def parse_thb_text(raw_text: str, category: str) -> list[dict]:
    """
    解析常見公路局選擇題格式，例如：
    001 (2) 駕駛汽車行近行人穿越道... (1) 選項一 (2) 選項二 (3) 選項三
    或：
    1. 答案：2 題目文字 (1)... (2)... (3)...
    """
    text = re.sub(r"\r\n?", "\n", raw_text)
    pattern = re.compile(
        r"(?:^|\n)\s*(\d{1,4})[\.\s、]*[（(]\s*([123])\s*[)）]\s*(.+?)\s*[（(]1[)）]\s*(.+?)\s*[（(]2[)）]\s*(.+?)\s*[（(]3[)）]\s*(.+?)(?=\n\s*\d{1,4}[\.\s、]*[（(]\s*[123]\s*[)）]|\Z)",
        re.S,
    )

    questions = []
    for match in pattern.finditer(text):
        q_num, ans_str, stem, opt1, opt2, opt3 = match.groups()
        clean = lambda s: re.sub(r"\s+", " ", s).strip()
        stem_clean = clean(stem)
        options = [clean(opt1), clean(opt2), clean(opt3)]
        if not stem_clean or any(not o for o in options):
            continue

        questions.append(
            {
                "id": f"thb-{q_num}",
                "category": category,
                "type": "scenario" if "危險感知" in stem_clean else "text",
                "question": stem_clean,
                "options": options,
                "answer": int(ans_str) - 1,
                "explanation": "來源：交通部公路局官方筆試題庫。",
            }
        )

    return questions


def main() -> None:
    parser = argparse.ArgumentParser(description="轉換公路局汽車筆試官方題庫 PDF/TXT 為 JSON")
    parser.add_argument("input", type=Path, help="官方題庫 .pdf 或 .txt 路徑")
    parser.add_argument("-o", "--output", type=Path, default=Path("official_questions.json"), help="輸出 JSON 路徑")
    parser.add_argument("-c", "--category", default="官方匯入題庫", help="預設分類名稱")
    args = parser.parse_args()

    if not args.input.exists():
        print(f"找不到檔案：{args.input}", file=sys.stderr)
        sys.exit(1)

    if args.input.suffix.lower() == ".pdf":
        raw_text = extract_text_from_pdf(args.input)
    else:
        raw_text = args.input.read_text(encoding="utf-8")

    questions = parse_thb_text(raw_text, args.category)
    args.output.write_text(json.dumps(questions, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"完成！共解析出 {len(questions)} 題，已儲存至 {args.output}")


if __name__ == "__main__":
    main()
