"""Links between forms the Composer delivered with the system: written at installation, kept in step with the delivery
on every upgrade, and never over a link made at the site (D256).

The assembler (services/package/delivered-forms.mjs) turns the confirmed relations of the Composer flow document into
one file, app/form_links_delivered/form-links.json:

    {"format": "composer-delivered-form-links", "version": 1, "flowCode": "default",
     "links": [{"relationId", "fromCode", "toCode", "rules": [{"from", "to"}], "sortOrder"}]}

Codes are form codes and the rules name field keys, as the forms were delivered (D229). relationId only names the
relation in messages. A delivery without relations writes the file with an empty list. Only a system package no
delivery was merged into (or a system without this Kit) has no file, and then nothing here is read or written:
"no delivery" is not "a delivery that wants no link", so the links an earlier delivery brought stay as they are.

Every link this module writes is marked (created_by DELIVERED). Running the installation again decides by that mark,
one pair of forms (from, to) at a time, within the flow the file names:

- the file has the pair and a delivered link is there: the rules are made those of the file (nothing to do when equal);
- the file has the pair and nothing is there: the link is added;
- the file has the pair and the site made a link for it itself: the same rules leave it alone, and it stays the
  site's; other rules are a conflict;
- a delivered link whose pair the file no longer has (an empty list removes them all): removed. The Composer is where
  a delivered relation is kept or dropped; removing a link removes no record;
- a link made at the site (no mark) is never changed or removed.

Before anything is written every link of the file is checked as the route that sets a link up checks it (both forms
published and of this tenant, record fields of the same type, no link from a form to itself, no loop together with
the site's own links) and its fields may not be switched off. All of it happens in one transaction under one lock per
tenant: any conflict or refusal fails the installation naming every link and why, having written nothing. Never
skipped silently.
"""
import hashlib
import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from app.form_data.definition import NotFound, Rejected
from app.services.form_links import MAX_PAIRS, read_rules, record_fields, would_create_cycle

FILE = Path(__file__).resolve().parent.parent / "form_links_delivered" / "form-links.json"
FORMAT = "composer-delivered-form-links"
DELIVERED = "composer-delivery"
FLOW_CODE = re.compile(r"^[A-Za-z0-9_-]{1,50}$")
REFUSED = "設定交付包的表單關聯無法套用，這次沒有寫入任何關聯："


def _text(value, longest):
    return isinstance(value, str) and 1 <= len(value) <= longest and value == value.strip()


def read_delivered(path=FILE):
    """The file as (flow code, links), checked to be exactly the format above; None when there is no file (no delivery
    was merged into the system package). Rejected says what is wrong: a file that is not this format is never partly
    read."""
    path = Path(path)
    try:
        content = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return None
    except OSError as error:
        # The file is there and cannot be read. Said as a reason a person can act on, with the file name only: the
        # text of the error itself (paths of the installation, the account the backend runs as) is not passed on,
        # and without this the installation engine would show nothing but "the command failed" (D232).
        why = ("後端程式沒有讀取這個檔案的權限" if isinstance(error, PermissionError)
               else "這個位置是資料夾，不是檔案" if isinstance(error, IsADirectoryError) else "讀取時發生錯誤")
        raise Rejected(f"設定交付包的表單關聯檔 {path.name} 無法讀取（{why}），這次沒有寫入任何關聯；"
                       "請確認系統包完整、檔案可由後端程式讀取後再執行一次") from None
    try:
        raw = json.loads(content)
    except ValueError:
        raise Rejected(f"設定交付包的表單關聯檔 {path.name} 不是有效的 JSON") from None
    if not isinstance(raw, dict) or set(raw) != {"format", "version", "flowCode", "links"}:
        raise Rejected(f"設定交付包的表單關聯檔 {path.name} 的欄位須為 format、version、flowCode、links")
    if raw["format"] != FORMAT or raw["version"] != 1 or isinstance(raw["version"], bool):
        raise Rejected(f"設定交付包的表單關聯檔 {path.name} 不是這個系統認得的格式（{FORMAT} 第 1 版）")
    if not isinstance(raw["flowCode"], str) or not FLOW_CODE.match(raw["flowCode"]):
        raise Rejected(f"設定交付包的表單關聯檔 {path.name} 的流程代碼不合規則")
    if not isinstance(raw["links"], list):
        raise Rejected(f"設定交付包的表單關聯檔 {path.name} 的 links 須為清單")
    pairs = set()
    for number, link in enumerate(raw["links"], start=1):
        at = f"設定交付包的表單關聯檔 {path.name} 第 {number} 條關聯"
        if not isinstance(link, dict) or set(link) != {"relationId", "fromCode", "toCode", "rules", "sortOrder"}:
            raise Rejected(f"{at}的欄位須為 relationId、fromCode、toCode、rules、sortOrder")
        if not _text(link["relationId"], 100) or not _text(link["fromCode"], 20) or not _text(link["toCode"], 20):
            raise Rejected(f"{at}的識別碼或表單代碼不合規則")
        order = link["sortOrder"]
        if not isinstance(order, int) or isinstance(order, bool) or not 0 <= order <= 9999:
            raise Rejected(f"{at}的序號須為 0 至 9999 的整數")
        rules = link["rules"]
        if not isinstance(rules, list) or not 1 <= len(rules) <= MAX_PAIRS or any(
                not isinstance(pair, dict) or set(pair) != {"from", "to"} or not _text(pair["from"], 48) or not _text(pair["to"], 48)
                for pair in rules):
            raise Rejected(f"{at}的規則須為 1 至 {MAX_PAIRS} 組只含 from 與 to 的欄位配對")
        if link["fromCode"] == link["toCode"]:
            raise Rejected(f"{at}的兩端是同一張表單（{link['fromCode']}）")
        pair = frozenset((link["fromCode"], link["toCode"]))
        if pair in pairs:
            raise Rejected(f"{at}：{link['fromCode']} 與 {link['toCode']} 之間已有另一條關聯，一對表單只能有一條")
        pairs.add(pair)
    return raw["flowCode"], raw["links"]


@dataclass
class Plan:
    """What an installation does to the links of one flow. create/update hold the wanted links, delete the ids of the
    links to remove, conflicts the messages that stop it."""
    create: list = field(default_factory=list)
    update: list = field(default_factory=list)   # (id of the link there, wanted link)
    delete: list = field(default_factory=list)
    conflicts: list = field(default_factory=list)


def same_rules(one, other):
    """Whether two sets of rules say the same. All pairs must hold, so the order they are written in means nothing:
    the same pairs listed otherwise are not another link, and never a conflict with the site."""
    return {(pair["from"], pair["to"]) for pair in one} == {(pair["from"], pair["to"]) for pair in other}


def plan(wanted, existing):
    """Compare the delivered links with the links of the same tenant and flow. Reads nothing, writes nothing.

    wanted: [{"from_id", "to_id", "rules", "sort_order", "named"}], one per pair of forms.
    existing: [{"id", "from_id", "to_id", "rules", "created_by"}].
    """
    result = Plan()
    kept = set()
    for link in wanted:
        there = [row for row in existing if (row["from_id"], row["to_id"]) == (link["from_id"], link["to_id"])]
        delivered = [row for row in there if row["created_by"] == DELIVERED]
        if delivered:
            kept.add(delivered[0]["id"])
            if not same_rules(delivered[0]["rules"], link["rules"]):
                result.update.append((delivered[0]["id"], link))
        elif not there:
            result.create.append(link)
        elif not any(same_rules(row["rules"], link["rules"]) for row in there):
            result.conflicts.append(f"{link['named']}：現場已為這兩張表單建立了欄位不同的關聯，交付包的關聯沒有套用，現場的保留")
    result.delete = [row["id"] for row in existing if row["created_by"] == DELIVERED and row["id"] not in kept]
    return result


def tenant_lock(tenant_id):
    """A tenant as the signed 64-bit number of an advisory lock: two installations never decide on its links at once."""
    return int.from_bytes(hashlib.sha256(("delivered-form-links:" + str(tenant_id)).encode("utf-8")).digest()[:8], "big", signed=True)


async def _resolve(db, tenant_id, link):
    """One link of the file as plan() wants it, or (None, why it cannot be used)."""
    from app.models.station import Station

    ends = []
    for code in (link["fromCode"], link["toCode"]):
        station = (await db.execute(select(Station).where(Station.tenant_id == tenant_id, Station.code == code))).scalar_one_or_none()
        try:
            fields = await record_fields(db, tenant_id, station.id) if station is not None else None
        except NotFound:
            fields = None
        if fields is None:
            name = f"表單「{station.name}」（{code}）" if station is not None else f"表單（{code}）"
            return None, f"關聯 {link['relationId']}：{name}不在系統裡或尚未發布"
        ends.append((station, fields))
    (source, source_fields), (target, target_fields) = ends
    named = f"關聯 {link['relationId']}（表單「{source.name}」（{source.code}）到表單「{target.name}」（{target.code}））"
    try:
        rules = read_rules(link["rules"], source_fields, target_fields)
    except Rejected as error:
        return None, f"{named}：{error}"
    off = [f"「{spec.name}」（{spec.key}）" for pair in rules
           for spec in (source_fields[pair["from"]], target_fields[pair["to"]]) if spec.disabled]
    if off:
        return None, f"{named}：欄位{'、'.join(off)}已停用，停用的欄位不能用來關聯"
    return {"from_id": source.id, "to_id": target.id, "rules": rules, "sort_order": link["sortOrder"], "named": named}, None


async def apply_delivered_links(sessions, tenant_id, path=FILE):
    """Make the delivered links of this tenant those of the file, under the rules above. sessions() gives a database
    session as an async context manager. Returns {"created", "updated", "deleted"} (numbers); raises Rejected naming
    every link that cannot be used and why, having written nothing. Without a file it returns None and opens no
    session: the package says nothing about links, so none is touched."""
    from app.models.form_link import FormLink

    read = read_delivered(path)
    if read is None:
        return None
    flow_code, links = read
    async with sessions() as db:
        try:
            await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": tenant_lock(tenant_id)})
            rows = (await db.execute(select(FormLink).where(FormLink.tenant_id == tenant_id)
                                     .order_by(FormLink.flow_code, FormLink.sort_order, FormLink.id))).scalars().all()
            wanted, problems = [], []
            for link in links:
                resolved, problem = await _resolve(db, tenant_id, link)
                if problem:
                    problems.append(problem)
                else:
                    wanted.append(resolved)
            decided = plan(wanted, [{"id": row.id, "from_id": row.from_station_id, "to_id": row.to_station_id,
                                     "rules": row.rules, "created_by": row.created_by}
                                    for row in rows if row.flow_code == flow_code])
            # Delivered links of any flow are the delivery's: one left in a flow the file no longer names goes too.
            decided.delete += [row.id for row in rows if row.created_by == DELIVERED and row.flow_code != flow_code]
            problems += decided.conflicts
            # No loop once the delivered links stand beside the site's own links of this flow.
            edges = [(row.from_station_id, row.to_station_id) for row in rows
                     if row.flow_code == flow_code and row.created_by != DELIVERED]
            for link in wanted:
                if would_create_cycle(edges, link["from_id"], link["to_id"]):
                    problems.append(f"{link['named']}：加上這條關聯會讓流程 {flow_code} 形成循環")
                else:
                    edges.append((link["from_id"], link["to_id"]))
            if problems:
                raise Rejected(REFUSED + "；".join(problems))
            by_id = {row.id: row for row in rows}
            try:
                for identifier in decided.delete:
                    await db.delete(by_id[identifier])
                await db.flush()   # removed before any is added: a new link may take the number of one that goes
                for identifier, link in decided.update:
                    by_id[identifier].rules = link["rules"]
                for link in decided.create:
                    db.add(FormLink(tenant_id=tenant_id, from_station_id=link["from_id"], to_station_id=link["to_id"],
                                    flow_code=flow_code, rules=link["rules"], sort_order=link["sort_order"], created_by=DELIVERED))
                await db.commit()
            except IntegrityError:
                # The lock above keeps two installations apart, not a person setting a link up on the site while this
                # one runs (that route takes no such lock): a link made, or a form removed, between the reading and
                # the writing. Said as a reason for the person, without the text of the database's error.
                raise Rejected(REFUSED + "安裝期間現場的表單關聯或表單有了變動（例如有人同時建立了同一對表單的關聯），"
                                         "無法確定寫入的結果；請稍後再執行一次") from None
        except BaseException:
            await db.rollback()
            raise
    return {"created": len(decided.create), "updated": len(decided.update), "deleted": len(decided.delete)}
