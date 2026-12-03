"""upload-validation-kit：PDF server 回傳的 zip 在解壓前先檢查（補掃第 10 項）。需要組裝後的後端。

轉檔結果來自外部的 PDF server。它被攻陷或設定錯誤時，回傳的 zip 可能解壓成數 GB、塞滿成員，或在不同資料夾放同名的
CSV；背景工作會被耗盡記憶體，或默默丟掉其中一份資料。這裡檢查的是：這三種情況都在解壓前被拒絕並說明原因。
"""
from __future__ import annotations

import io
import zipfile

import pytest

from app.services import pdf_conversion


def archive(members, compression=zipfile.ZIP_DEFLATED):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression) as zf:
        for name, data in members:
            zf.writestr(name, data)
    return buffer.getvalue()


def test_an_ordinary_archive_gives_its_csv_files_by_name():
    found = pdf_conversion._extract_csv_texts_from_zip_bytes(
        archive([("out/P1_a.csv", "lot_no\n9901011_01\n"), ("out/readme.txt", "x"), ("P2_b.csv", "lot_no\n9901012_01\n")]))
    assert found == {"P1_a.csv": "lot_no\n9901011_01\n", "P2_b.csv": "lot_no\n9901012_01\n"}


def test_an_archive_that_unpacks_beyond_the_limit_is_refused_before_anything_is_unpacked(monkeypatch):
    monkeypatch.setattr(pdf_conversion, "MAX_ZIP_UNCOMPRESSED_BYTES", 1024 * 1024)
    bomb = archive([("a.csv", b"0" * (2 * 1024 * 1024))])
    assert len(bomb) < 10 * 1024

    def must_not_unpack(self, *args, **kwargs):
        raise AssertionError("解壓炸彈不可被解壓")

    monkeypatch.setattr(zipfile.ZipFile, "read", must_not_unpack)
    with pytest.raises(ValueError, match="unpacks to more than 1MB"):
        pdf_conversion._extract_csv_texts_from_zip_bytes(bomb)


def test_an_archive_with_too_many_members_is_refused(monkeypatch):
    monkeypatch.setattr(pdf_conversion, "MAX_ZIP_MEMBERS", 3)
    pdf_conversion._extract_csv_texts_from_zip_bytes(archive([(f"{n}.csv", "a\n1\n") for n in range(3)]))
    with pytest.raises(ValueError, match="at most 3"):
        pdf_conversion._extract_csv_texts_from_zip_bytes(archive([(f"{n}.csv", "a\n1\n") for n in range(4)]))


def test_two_csv_files_with_the_same_name_are_refused_instead_of_one_replacing_the_other():
    with pytest.raises(ValueError, match="more than one CSV named 'P1_a.csv'"):
        pdf_conversion._extract_csv_texts_from_zip_bytes(
            archive([("first/P1_a.csv", "lot_no\n9901011_01\n"), ("second/P1_a.csv", "lot_no\n9901099_01\n")]))
