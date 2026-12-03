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


SOURCE = Path(__file__).resolve().parents[1] / "src/backend/app/api/routes_generic_forms.py"
LIMITS = SimpleNamespace(max_upload_size_bytes=1000, max_upload_size_mb=1)


def test_no_upload_is_read_without_a_limit():
    assert unbounded_reads(SOURCE) == []


def test_a_file_over_the_limit_is_refused_after_reading_one_byte_more_than_the_limit():
    from app.api import routes_generic_forms as forms
    upload = Upload(size=50_000)
    with patch.object(forms, "get_settings", return_value=LIMITS):
        with pytest.raises(HTTPException) as refused:
            asyncio.run(forms._read_upload(upload))
    assert refused.value.status_code == 413 and "1MB" in refused.value.detail
    assert upload.asked == [1001]  # 不是 -1：沒有把整個檔案讀進來


def test_a_file_at_the_limit_is_read_whole():
    from app.api import routes_generic_forms as forms
    with patch.object(forms, "get_settings", return_value=LIMITS):
        assert len(asyncio.run(forms._read_upload(Upload(size=1000)))) == 1000
