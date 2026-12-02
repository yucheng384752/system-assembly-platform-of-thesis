"""上傳檔一律帶著上限讀取（補掃第 9 項）。需要組裝後的後端。

不帶上限的 read() 會把整個上傳檔讀進記憶體，之後才有機會檢查大小；後端被直接連到（沒有經過會擋大檔的代理）時，
一個超大的檔案就能把記憶體吃滿。這裡檢查兩件事：這個 Kit 沒有任何不帶上限的讀取，以及超過上限時回 413。
"""
from __future__ import annotations

import ast
import asyncio
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import HTTPException


class Upload:
    """記下每次要求讀取的位元組數；內容比任何上限都大。"""

    def __init__(self, size, filename="big.csv"):
        self.size, self.filename, self.asked = size, filename, []

    async def read(self, count=-1):
        self.asked.append(count)
        return b"a" * (self.size if count < 0 else min(count, self.size))

    async def seek(self, position):
        pass


def unbounded_reads(source: Path):
    tree = ast.parse(source.read_text(encoding="utf-8-sig"))
    return [node.lineno for node in ast.walk(tree)
            if isinstance(node, ast.Await) and isinstance(node.value, ast.Call)
            and isinstance(node.value.func, ast.Attribute) and node.value.func.attr == "read"
            and not node.value.args and not node.value.keywords]


SOURCE = Path(__file__).resolve().parents[1] / "src/backend/app/api/routes_upload.py"


def test_no_upload_is_read_without_a_limit():
    # 這兩個端點要有資料庫才能呼叫，所以這裡只檢查原始碼：每個讀取都帶上限，而且上限就是 10MB 再多一個位元組，
    # 讓後面既有的「超過 10MB 回 413」判斷仍然成立。
    assert unbounded_reads(SOURCE) == []
    text = SOURCE.read_text(encoding="utf-8-sig")
    assert text.count("await file.read(10 * 1024 * 1024 + 1)") == 2
    assert text.count("file_size > 10 * 1024 * 1024") == 2
