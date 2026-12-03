"""最後一位啟用中的管理員不可被停用或降級（補掃第 4 項）。需要組裝後的後端，由 Claude 執行。

唯一的管理員把自己停用或改成別的角色之後，沒有人能再管理帳號；而建立管理員的指令又因為「已有管理員」
拒絕執行，只剩直接改資料庫一條路。這裡用真正的處理函式與真正的查詢，資料放在記憶體中的 SQLite；
PostgreSQL 的資料列鎖（兩位管理員同時互相停用）不在這裡驗證。
"""
import unittest
from types import SimpleNamespace

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.api.routes_ep_users import update_user
from app.entry_permission.create_admin import active_admin_ids
from app.models.ep_role import EpRole
from app.models.ep_user import EpUser
from app.schemas.ep_users import UserUpdate


class Db:
    """把同步的 SQLite 工作階段包成處理函式用到的非同步介面。"""

    def __init__(self, session):
        self.session = session

    async def execute(self, statement):
        return self.session.execute(statement)

    async def scalar(self, statement):
        return self.session.scalar(statement)

    async def get(self, model, key):
        return self.session.get(model, key)

    async def commit(self):
        self.session.commit()


class LastAdminTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        engine = create_engine("sqlite://")
        EpRole.__table__.create(engine)
        EpUser.__table__.create(engine)
        self.session = Session(engine, expire_on_commit=False)
        self.addCleanup(engine.dispose)
        self.addCleanup(self.session.close)
        self.admin_role = EpRole(name="admin", display_name="admin", is_builtin=True, all_scopes=True)
        self.operator_role = EpRole(name="operator", display_name="operator", is_builtin=True)
        self.session.add_all([self.admin_role, self.operator_role])
        self.session.flush()
        self.admin = self.user("admin", self.admin_role)

    def user(self, name, role, active=True):
        user = EpUser(username=name, display_name=name, password_hash="x", role_id=role.id,
                      must_change_password=False, is_active=active)
        self.session.add(user)
        self.session.commit()
        return user

    async def patch(self, target, **changes):
        try:
            await update_user(target.id, UserUpdate(**changes), SimpleNamespace(), actor=self.admin, db=Db(self.session))
        except HTTPException as error:
            self.session.rollback()
            return error.status_code, error.detail
        return 200, None

    async def test_the_only_administrator_cannot_deactivate_or_demote_itself(self):
        for changes in ({"is_active": False}, {"role_id": self.operator_role.id}):
            with self.subTest(changes=changes):
                status, detail = await self.patch(self.admin, **changes)
                self.assertEqual(status, 409)
                self.assertIn("last active administrator", detail)
                self.session.refresh(self.admin)
                self.assertTrue(self.admin.is_active)
                self.assertEqual(self.admin.role_id, self.admin_role.id)

    async def test_a_deactivated_colleague_does_not_count_as_another_administrator(self):
        self.user("old-admin", self.admin_role, active=False)
        self.assertEqual((await self.patch(self.admin, is_active=False))[0], 409)

    async def test_with_another_active_administrator_the_change_goes_through(self):
        second = self.user("second", self.admin_role)
        self.assertEqual((await self.patch(second, is_active=False))[0], 200)   # 還有 admin 在
        self.assertEqual((await self.patch(self.admin, is_active=False))[0], 409)  # 現在只剩這一位

    async def test_changes_that_keep_the_administrator_working_are_not_blocked(self):
        self.assertEqual((await self.patch(self.admin, display_name="Site admin"))[0], 200)
        self.assertEqual((await self.patch(self.admin, is_active=True, role_id=self.admin_role.id))[0], 200)
        operator = self.user("op", self.operator_role)
        self.assertEqual((await self.patch(operator, is_active=False))[0], 200)

    def test_bootstrap_only_counts_administrators_who_can_still_sign_in(self):
        # create_admin 用這個查詢決定「已有管理員」；全部停用時要能重新建立，否則系統沒有出路。
        self.assertEqual(self.session.scalar(active_admin_ids().limit(1)), self.admin.id)
        self.admin.is_active = False
        self.session.commit()
        self.assertIsNone(self.session.scalar(active_admin_ids().limit(1)))
        self.user("op", self.operator_role)
        self.assertIsNone(self.session.scalar(active_admin_ids().limit(1)))


if __name__ == "__main__":
    unittest.main()
