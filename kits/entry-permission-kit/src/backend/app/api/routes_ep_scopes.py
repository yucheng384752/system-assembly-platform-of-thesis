"""Data scopes (D209 decision 2: the administrator creates scopes and assigns them to roles).

Kept minimal for the vertical slice; there is no screen yet. Assigning scopes to a role lives with the other role
routes (routes_ep_roles.py). A scope is never deleted, only switched off: records keep their scope code, and a code
that came back to mean something else would hand old records to new people.
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.entry_permission.middleware import admin_actor, commit
from app.models.ep_scope import EpScope
from app.schemas.ep_scopes import ScopeCreate, ScopeRead, ScopeUpdate

router = APIRouter(prefix="/api/scopes", tags=["entry-permission-scopes"], dependencies=[Depends(admin_actor)])


@router.get("", response_model=list[ScopeRead])
async def list_scopes(db: AsyncSession = Depends(get_db)):
    return (await db.scalars(select(EpScope).order_by(EpScope.code))).all()


@router.post("", response_model=ScopeRead, status_code=201)
async def create_scope(body: ScopeCreate, db: AsyncSession = Depends(get_db)):
    # A code already taken is refused by the primary key; commit answers it with 409.
    scope = EpScope(code=body.code, name=body.name, is_active=True)
    db.add(scope)
    await commit(db)
    return scope


@router.patch("/{code}", response_model=ScopeRead)
async def update_scope(code: str, body: ScopeUpdate, db: AsyncSession = Depends(get_db)):
    scope = (await db.execute(select(EpScope).where(EpScope.code == code).with_for_update())).scalar_one_or_none()
    if scope is None:
        raise HTTPException(404, "Scope not found")
    for key, value in body.model_dump(exclude_unset=True).items():
        setattr(scope, key, value)
    await commit(db)
    return scope
