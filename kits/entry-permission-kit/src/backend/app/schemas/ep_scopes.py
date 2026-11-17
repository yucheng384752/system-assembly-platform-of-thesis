from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.models.ep_scope import SCOPE_CODE
from .ep_auth import Input


class ScopeCreate(Input):
    code: str = Field(pattern=SCOPE_CODE)
    name: str = Field(min_length=1, max_length=100)


class ScopeUpdate(Input):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    is_active: bool | None = None

    @model_validator(mode="after")
    def nonnull(self):
        if any(getattr(self, key) is None for key in self.model_fields_set):
            raise ValueError("Scope fields cannot be null")
        return self


class ScopeRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    code: str
    name: str
    is_active: bool


class RoleScopes(Input):
    """The whole list: scopes left out are taken away."""
    scopes: list[str] = Field(max_length=200)


class RoleScopesRead(BaseModel):
    role_id: str
    all_scopes: bool
    scopes: list[str]
