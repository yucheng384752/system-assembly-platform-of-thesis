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


SOURCE = Path(__file__).resolve().parents[1] / "src/backend/app/api/routes_import_v2.py"
LIMITS = SimpleNamespace(max_upload_size_bytes=1000, max_upload_size_mb=1, upload_temp_dir="unused")


@pytest.fixture(scope="module")
def routes():
    # 這個模組在載入時就讀設定；測試環境沒有正式的環境變數，所以載入期間換成只含上限的設定。
    with patch("app.core.config.get_settings", return_value=LIMITS):
        from app.api import routes_import_v2
    return routes_import_v2


def test_no_upload_is_read_without_a_limit():
    assert unbounded_reads(SOURCE) == []


def test_reading_the_header_of_a_file_over_the_limit_is_refused(routes):
    upload = Upload(size=50_000, filename="huge.csv")
    with patch.object(routes, "settings", LIMITS):
        with pytest.raises(HTTPException) as refused:
            asyncio.run(routes._read_csv_headers(upload))
    assert refused.value.status_code == 413 and "huge.csv" in refused.value.detail
    assert upload.asked == [1001]  # 不是 -1：沒有把整個檔案讀進來


def test_the_header_of_an_ordinary_file_is_still_read(routes):
    class Small(Upload):
        async def read(self, count=-1):
            self.asked.append(count)
            return "批號,數量\n9901011_01,5\n".encode("utf-8-sig")

    with patch.object(routes, "settings", LIMITS):
        assert asyncio.run(routes._read_csv_headers(Small(size=0))) == ["批號", "數量"]


# ---- 補掃第 12 項：先前上傳紀錄的檔名寫到磁碟前要過同一道檢查 ----------------------------------------------------

@pytest.mark.parametrize("name", ["", None, ".", "..", "sub/.."])
def test_a_stored_file_name_that_names_no_file_is_refused_with_the_reason(routes, tmp_path, name):
    # 意圖：舊上傳端點把原始檔名直接存進資料庫。拿它組路徑時，「..」這類名稱要得到說明原因的 400，
    # 而不是寫檔失敗後的伺服器錯誤，更不可寫到工作資料夾之外。
    with pytest.raises(HTTPException) as refused:
        routes._stored_upload_path(tmp_path, name)
    assert refused.value.status_code == 400 and refused.value.detail == "Invalid upload filename"


@pytest.mark.parametrize("name,stored", [("P1_9901011_01.csv", "P1_9901011_01.csv"), ("../../etc/P1_a.csv", "P1_a.csv"),
                                         ("sub/dir/P2_b.csv", "P2_b.csv")])
def test_a_stored_file_name_keeps_only_its_last_part_and_stays_in_the_job_folder(routes, tmp_path, name, stored):
    path = routes._stored_upload_path(tmp_path, name)
    assert path == (tmp_path / stored).resolve() and path.parent == tmp_path.resolve()


def test_both_places_that_write_a_stored_upload_use_the_same_check():
    # 兩個端點都要資料庫才能呼叫，所以這裡檢查原始碼：不可再有自己組路徑的寫法。
    upload_routes = SOURCE.parents[5] / "upload-validation-kit/src/backend/app/api/routes_upload.py"
    for source in (SOURCE, upload_routes):
        text = source.read_text(encoding="utf-8-sig")
        assert "_stored_upload_path(upload_dir, upload_job.filename)" in text, source.name
        assert "upload_dir / filename" not in text, source.name


# ---- 補掃第 11 項：匯入工作的上傳檔在處理完之後刪除 --------------------------------------------------------------

class Session:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass


def process(routes, tmp_path, parse):
    """跑真正的背景處理函式；解析與驗證換成替身，回傳 (工作資料夾, 解析當下檔案是否還在)。"""
    import uuid
    from unittest.mock import AsyncMock

    job_id = uuid.uuid4()
    folder = tmp_path / str(job_id)
    folder.mkdir()
    (folder / "P1_a.csv").write_text("lot_no\n9901011_01\n", encoding="utf-8")
    seen = []

    async def parse_job(*args, **kwargs):
        seen.append((folder / "P1_a.csv").exists())
        await parse()

    service = SimpleNamespace(parse_job=parse_job, validate_job=AsyncMock())
    limits = SimpleNamespace(upload_temp_dir=str(tmp_path))
    with patch.object(routes, "settings", limits), patch.object(routes, "ImportService", return_value=service), \
         patch.object(routes.database, "async_session_factory", Session, create=True), \
         patch.object(routes, "_mark_job_failed", AsyncMock()) as failed:
        asyncio.run(routes.process_import_job_background(job_id))
    return folder, seen, failed


def test_the_uploaded_files_are_removed_once_the_job_has_been_parsed_and_validated(routes, tmp_path):
    # 意圖：原始製造資料只在解析時需要；處理完還留在伺服器上，磁碟會一直長，也違反資料最小化。
    async def parse():
        pass

    folder, seen, failed = process(routes, tmp_path, parse)
    assert seen == [True]          # 解析時檔案還在：不可以提早刪
    assert not folder.exists()
    failed.assert_not_called()


def test_the_uploaded_files_are_removed_when_processing_fails_too(routes, tmp_path):
    async def parse():
        raise RuntimeError("bad file")

    folder, seen, failed = process(routes, tmp_path, parse)
    assert seen == [True] and not folder.exists()
    failed.assert_called_once()    # 失敗仍照原本的方式記在工作上


def test_other_jobs_files_are_left_alone(routes, tmp_path):
    other = tmp_path / "another-job"
    other.mkdir()
    (other / "P2_b.csv").write_text("x", encoding="utf-8")

    async def parse():
        pass

    process(routes, tmp_path, parse)
    assert (other / "P2_b.csv").exists()
