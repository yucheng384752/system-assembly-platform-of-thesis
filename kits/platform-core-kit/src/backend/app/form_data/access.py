"""The caller's Access for a request, supplied by whichever Kit knows who is calling.

The Kit that signs users in installs a resolver at startup (app.state.form_access). Without one nobody has access:
there is no default scope and no "system" caller for form records (D209).
"""


class NoAccess(PermissionError):
    """The caller cannot be given any scope. Answered as 403, before any record is looked at."""


async def request_access(request, db):
    resolver = getattr(request.app.state, "form_access", None)
    if resolver is None:
        raise NoAccess("沒有可判斷資料範圍的登入功能，不能讀寫表單紀錄")
    return await resolver(request, db)
