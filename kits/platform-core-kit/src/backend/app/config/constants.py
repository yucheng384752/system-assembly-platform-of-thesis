import os

VALID_MATERIALS: list[str] = [
    item.strip()
    for item in os.environ.get("VALID_MATERIALS_CSV", "").split(",")
    if item.strip()
]
VALID_SLITTING_MACHINES: list[int] = [
    int(item.strip())
    for item in os.environ.get("VALID_SLITTING_MACHINES_CSV", "").split(",")
    if item.strip()
]


def get_material_list() -> list[str]:
    return VALID_MATERIALS


def get_slitting_machine_list() -> list[int]:
    return VALID_SLITTING_MACHINES


# Display names of the slitting machines, as "number=name" pairs (for example "1=分條1,2=分條2").
# A machine without a name is shown as "未知", like in the source system.
SLITTING_MACHINE_DISPLAY_NAMES: dict[int, str] = {}
for _pair in os.environ.get("SLITTING_MACHINE_DISPLAY_NAMES_CSV", "").split(","):
    if _pair.strip():
        _number, _separator, _name = _pair.partition("=")
        if not _separator or not _name.strip():
            raise ValueError(f"SLITTING_MACHINE_DISPLAY_NAMES_CSV entry must be number=name: {_pair!r}")
        SLITTING_MACHINE_DISPLAY_NAMES[int(_number.strip())] = _name.strip()


def get_slitting_machine_display_name(machine_number: int) -> str:
    return SLITTING_MACHINE_DISPLAY_NAMES.get(machine_number, "未知")


def get_slitting_machines_with_display_names() -> list[dict]:
    return [
        {"number": number, "display_name": get_slitting_machine_display_name(number)}
        for number in VALID_SLITTING_MACHINES
    ]
