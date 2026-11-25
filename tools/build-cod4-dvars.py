"""Builds the CoD4 dvar list for the "dvars" tab of the CoD4 section.

    python tools/build-cod4-dvars.py --cod4 C:\\Games\\CoD4 --dasm <CoD4x_Server>/tools/cod4_dasm/src
        --cod4x <CoD4x client source> --cod4x-server <CoD4x server repository>
        --promod <Promod X source> --promod-current <current Promod source tree>
        --ff-out <cod4-ff output folder>

The published data was built with these folders, side by side:
    --cod4 cod4 --dasm cod4x-server/tools/cod4_dasm/src
    --cod4x cod4x-client --cod4x-server cod4x-server
    --promod promod_x-master --promod-current cod4-promod/source
    --ff-out cod4-ff/output

Python 3.10+, standard library only (plus cod4_winexe.py next to this file).
Writes js/cod4/dvars-data.js (or --out): window.COD4_DVARS, one entry per
dvar; js/cod4/dvars-proof.json: where each dvar was found;
js/cod4/dvars-subset.js: window.COD4_DVAR_SUBSET, the few entries the
filmtweaks, minimap and scoreboard tabs read (every dvar name their scripts
quote), so they need not load the whole list; and prints a summary.

Only CoD4 sources are read; no CoD2 data. A dvar is listed only with proof
from them: a registration, a config line, a script or menu that uses it, or
its name as a whole string in the CoD4 executable.

Sources and what each one gives:

stock CoD4 1.7
  iw3mp.exe          the original Windows 1.7 executable (iw3mp.exe.73a846.org
                     when present): every registration its code makes, read
                     by emulating the functions that register dvars
                     (cod4_winexe.py). Its flags are the ones a PC player
                     gets and win over the disassembly's; it also has the
                     Windows-only dvars (r_autopriority, cl_update*, r_smp_*),
                     and its enum value lists and string defaults are taken as
                     they are. Re-registrations in other functions add flags,
                     as Dvar_Reregister does; one in the same function is a
                     branch (dedicated: ROM only when started as a server).
  cod4_dasm          the disassembly of the Mac OS X 1.7 binary that CoD4x
                     keeps (tools/cod4_dasm/src/*.asm): every Dvar_Register*
                     call with its arguments: name, default, min, max, flags
                     and the game's own description. Read by following the
                     argument stores ([esp+N]) and the registers they come
                     from; a string label is looked up in its own file first
                     (the same label means different strings in different
                     files). Dvars registered in a loop (con_gameMsgWindow0..3*,
                     bg_shock_volume_<sound channel>, customclass1..5) are
                     listed once per index, with that index's default.
                     Names the engine reads or writes without registering
                     them (Dvar_GetInt("x"), Dvar_Set*ByName) are listed too.
  fast files         the multiplayer fast files of the install (zone/*), as
                     cod4-ff exported them (--ff-out): menus, scripts and
                     configs that use a dvar; default_mp.cfg also gives
                     defaults. The gametype scripts' register*Dvar calls give
                     the scr_<gametype>_* names with their default and range
                     (marked as generated).
CoD4x               Cvar_Register* calls in the client source and the server
                     source (--cod4x-server), skipping code that is never
                     built (#if 0) or never called; Cvar_AddFlags /
                     Cvar_ClearFlags on a dvar (a flag added and cleared again
                     in the same file is only temporary and ignored).
Promod              Promod X (--promod) and the current Promod
                     (--promod-current): scripts, menus and configs; the
                     ui_mp/hud.menu enforcer conditions, which block the
                     screen while a dvar has the wrong value (Promod X's
                     #define ...ENFORCER, the current version's expanded
                     `visible when` of the same form), with the value each
                     version wants.

Nothing is guessed: a field the source does not state stays empty. The cheat
flag comes only from registration flags (CVAR_CHEAT = 0x80, src/cvar.h). A
dvar that nothing registers (not the Windows or Mac binary, not CoD4x) is
created at run time by set, a script or a menu, so it has no flags and cannot
be cheat protected: it is listed as "Script".
"""

import argparse
import bisect
import glob
import json
import math
import os
import re
import struct
from collections import OrderedDict

CHEAT, ROM, INIT = 0x80, 0x40, 0x10
NAME_RE = r"[A-Za-z_][A-Za-z0-9_]*"
FLAG_NAMES = {"CVAR_ARCHIVE": 0x1, "CVAR_USERINFO": 0x2, "CVAR_SERVERINFO": 0x4, "CVAR_SYSTEMINFO": 0x8,
              "CVAR_INIT": 0x10, "CVAR_LATCH": 0x20, "CVAR_ROM": 0x40, "CVAR_CHEAT": 0x80, "CVAR_CONFIG": 0x100,
              "CVAR_SAVED": 0x1000, "CVAR_NORESTART": 0x400, "CVAR_USER_CREATED": 0x4000, "CVAR_TEMP": 0}

ROOTS = []      # (absolute folder, label for proofs)


def rel(path):
    full = os.path.abspath(path)
    for root, label in ROOTS:
        if full.lower().startswith(root.lower() + os.sep) or full.lower() == root.lower():
            return (label + "/" + os.path.relpath(full, root)).replace("\\", "/")
    return full.replace("\\", "/")


def line_of(text, pos):
    return text.count("\n", 0, pos) + 1


def f32(bits):
    return struct.unpack("<f", struct.pack("<I", bits & 0xFFFFFFFF))[0]


def num(v):
    if v is None:
        return None
    if isinstance(v, float):
        if math.isinf(v) or abs(v) >= 3.4e38:
            return "inf" if v > 0 else "-inf"
        if math.isnan(v):
            return None
        r = float("%.6g" % v)
        return int(r) if r == int(r) and abs(r) < 1e15 else r
    if v >= 0x7FFFFFFF:
        return "inf"
    if v <= -0x80000000:
        return "-inf"
    return v


def s32(v):
    return v - (1 << 32) if v & 0x80000000 else v


class Store:
    def __init__(self):
        self.items = OrderedDict()

    def add(self, source, name, proof=None, **fields):
        if not re.fullmatch(NAME_RE, name) or len(name) < 2:
            return
        key = name.lower()
        e = self.items.setdefault(key, {"name": name, "src": OrderedDict(), "proof": []})
        s = e["src"].setdefault(source, {})
        for k, v in fields.items():
            if v is not None and s.get(k) is None:
                s[k] = v
        if fields.get("reg") and not e.get("named"):
            e["name"], e["named"] = name, True
        for pr in ([proof] if isinstance(proof, tuple) else proof or []):
            if pr not in e["proof"]:
                e["proof"].append(pr)


# --------------------------------------------------------------------------
# stock: the 1.7 disassembly
# --------------------------------------------------------------------------

# Stack layout of each register function (from the mangled signature):
# offsets of name, the values, flags and description.
SIGS = {
    "_Z17Dvar_RegisterBoolPKchtS0_": ("bool", ["name", "v0", "flags", "desc"]),
    "_Z16Dvar_RegisterIntPKciiitS0_": ("int", ["name", "v0", "min", "max", "flags", "desc"]),
    "_Z18Dvar_RegisterFloatPKcffftS0_": ("float", ["name", "v0", "min", "max", "flags", "desc"]),
    "_Z19Dvar_RegisterStringPKcS0_tS0_": ("string", ["name", "v0", "flags", "desc"]),
    "_Z17Dvar_RegisterEnumPKcPS0_itS0_": ("enum", ["name", "list", "v0", "flags", "desc"]),
    "_Z18Dvar_RegisterColorPKcfffftS0_": ("color", ["name", "v0", "v1", "v2", "v3", "flags", "desc"]),
    "_Z17Dvar_RegisterVec2PKcfffftS0_": ("vec2", ["name", "v0", "v1", "min", "max", "flags", "desc"]),
    "_Z17Dvar_RegisterVec3PKcffffftS0_": ("vec3", ["name", "v0", "v1", "v2", "min", "max", "flags", "desc"]),
    "_Z17Dvar_RegisterVec4PKcfffffftS0_": ("vec4", ["name", "v0", "v1", "v2", "v3", "min", "max", "flags", "desc"]),
}

DB_RE = re.compile(r"^(\w+):\s*db\s+(.+)$", re.M)
DD_RE = re.compile(r"^(\w+):\s*dd\s+(.+)$", re.M)


def parse_db(body):
    """db "abc", 0xa, "def", 0 -> the C string."""
    out = ""
    # NASM numbers: 0x27, 27h (hex) or 39 (decimal)
    for part in re.findall(r'"(?:[^"\\]|\\.)*"|0x[0-9a-fA-F]+|[0-9][0-9a-fA-F]*h\b|\d+', body):
        if part.startswith('"'):
            out += part[1:-1]
        else:
            if part.startswith("0x"):
                v = int(part, 16)
            elif part.endswith("h"):
                v = int(part[:-1], 16)
            else:
                v = int(part, 10)
            if v == 0:
                break
            out += chr(v)
    return out


class Dasm:
    def __init__(self, folder):
        self.folder = folder
        self.files = sorted(glob.glob(os.path.join(folder, "*.asm")))
        self.global_strings = {}
        self.global_dd = {}
        self.bss = set()        # resb buffers: names sprintf'd at runtime
        self.texts = {}
        self.file_strings = {}  # labels are local to a file: _cstring_none1 is "None" in one, "none," in another
        self.file_dd = {}
        for f in self.files:
            t = open(f, encoding="latin-1").read()
            self.texts[f] = t
            self.bss.update(re.findall(r"^(\w+):\s*resb\b", t, re.M))
            self.file_strings[f] = {}
            self.file_dd[f] = {}
            for m in DB_RE.finditer(t):
                self.file_strings[f].setdefault(m.group(1), parse_db(m.group(2)))
                self.global_strings.setdefault(m.group(1), parse_db(m.group(2)))
            for m in DD_RE.finditer(t):
                self.file_dd[f].setdefault(m.group(1), [x.strip() for x in m.group(2).split(",")])
                self.global_dd.setdefault(m.group(1), [x.strip() for x in m.group(2).split(",")])

    def registrations(self):
        """Every register call: (file, line, kind, args by role)."""
        IMM = r"(-?0x[0-9a-fA-F]+|-?\d+|\w+)"
        for f in self.files:
            t = self.texts[f]
            strings = {m.group(1): parse_db(m.group(2)) for m in DB_RE.finditer(t)}
            dds = {m.group(1): [x.strip() for x in m.group(2).split(",")] for m in DD_RE.finditer(t)}
            floats = {}
            for name, vals in dds.items():
                if len(vals) == 1 and re.fullmatch(r"0x[0-9a-fA-F]+", vals[0]):
                    floats[name] = int(vals[0], 16)
            # Dvars registered in a loop, once per index:
            #   ("fmt", pattern, index register)  a name sprintf'd into a buffer
            #   ("arr", symbol)                   element i of a dd array of names
            #                                     or defaults
            #   ("imm", v, {i: v2})               a default that a "cmp index, i"
            #                                     branch replaces for one index
            # local: [ebp-N] slots holding such a buffer or an array pointer.
            regs, stack, xmm, local, src_reg = {}, {}, {}, {}, {}
            cond = prev_call = None
            lines = t.split("\n")
            for ln, line in enumerate(lines, 1):
                s = line.strip()
                if not s or s.startswith(";"):
                    continue
                m = re.match(r"mov (?:dword )?\[esp(?:\+(0x[0-9a-f]+|\d+))?\],\s*" + IMM + r"$", s)
                if m:
                    off = int(m.group(1), 0) if m.group(1) else 0
                    src = m.group(2)
                    stack[off] = regs.get(src, ("unknown",)) if src in ("eax", "ebx", "ecx", "edx", "esi", "edi", "ebp") \
                        else self.value(src, strings, floats)
                    src_reg[off] = src
                    continue
                m = re.match(r"mov dword \[ebp([+-]0x[0-9a-f]+)\],\s*([A-Za-z_]\w*)$", s)
                if m and m.group(2) in self.global_dd:
                    local[m.group(1)] = ("ptr", m.group(2))
                    continue
                m = re.match(r"mov (e[a-d]x|e[sd]i),\s*(?:dword )?\[(?:e\w\w\+([A-Za-z_]\w*)|([A-Za-z_]\w*)\+e\w\w)\]$", s)
                if m and (m.group(2) or m.group(3)) in self.global_dd:
                    regs[m.group(1)] = ("arr", m.group(2) or m.group(3))
                    continue
                m = re.match(r"mov (e[a-d]x|e[sd]i),\s*(?:dword )?\[(e[a-d]x|e[sd]i)\]$", s)
                if m and regs.get(m.group(2), ("",))[0] == "ptr":
                    regs[m.group(1)] = ("arr", regs[m.group(2)][1])
                    continue
                m = re.match(r"add (e[sd]i|ebx),\s*([A-Za-z_]\w*)$", s)
                if m and m.group(2) in self.bss:
                    regs[m.group(1)] = ("buf", m.group(2))
                    continue
                m = re.match(r"cmp (e[sd]i|ebx),\s*(0x[0-9a-f]+|\d+)$", s)
                if m and ln < len(lines) and re.match(r"\s*jz (\w+)$", lines[ln]):
                    cond = (int(m.group(2), 0), re.match(r"\s*jz (\w+)$", lines[ln]).group(1))
                    continue
                m = re.match(r"mov (eax),\s*(0x[0-9a-f]+)$", s)
                if m and cond:
                    alt = self.branch_value(lines, cond[1])
                    regs["eax"] = ("imm", int(m.group(2), 16), {cond[0]: alt}) if alt is not None \
                        else ("imm", int(m.group(2), 16))
                    cond = None
                    continue
                m = re.match(r"movss \[esp(?:\+(0x[0-9a-f]+|\d+))?\],\s*(xmm\d)$", s)
                if m:
                    stack[int(m.group(1), 0) if m.group(1) else 0] = xmm.get(m.group(2), ("unknown",))
                    continue
                m = re.match(r"movss (xmm\d),\s*(?:dword )?\[(\w+)\]$", s)
                if m:
                    xmm[m.group(1)] = ("imm", floats[m.group(2)]) if m.group(2) in floats else ("unknown",)
                    continue
                m = re.match(r"mov (e[a-d]x|e[sd]i),\s*(?:dword )?\[ebp([+-]0x[0-9a-f]+)\]$", s)
                if m:
                    regs[m.group(1)] = local.get(m.group(2), ("local", m.group(2)))
                    continue
                m = re.match(r"mov (e[a-d]x|e[sd]i|ebp),\s*" + IMM + r"$", s)
                if m:
                    src = m.group(2)
                    regs[m.group(1)] = regs.get(src, ("unknown",)) if src in ("eax", "ebx", "ecx", "edx", "esi", "edi", "ebp") \
                        else self.value(src, strings, floats)
                    if regs[m.group(1)][0] == "sym" and src in self.bss:
                        regs[m.group(1)] = ("buf", src)
                    continue
                m = re.match(r"xor (e\w\w),\s*(e\w\w)$", s)
                if m and m.group(1) == m.group(2):
                    regs[m.group(1)] = ("imm", 0)
                    continue
                m = re.match(r"(?:mov|lea|add|sub|and|or|inc|dec|imul|shl|shr|sar|pop|movzx|movsx|cvt\w+|not|neg) (e\w\w|xmm\d)\b", s)
                if m:
                    regs.pop(m.group(1), None)
                    xmm.pop(m.group(1), None)
                m = re.match(r"(?:fstp|fst) (?:dword )?\[esp(?:\+(0x[0-9a-f]+|\d+))?\]", s)
                if m:
                    stack[int(m.group(1), 0) if m.group(1) else 0] = ("unknown",)
                    continue
                m = re.match(r"call (\w+)", s)
                if m:
                    if m.group(1) == "sprintf" and stack.get(4, ("",))[0] == "str" \
                            and stack.get(0, ("",))[0] in ("local", "buf"):
                        # the index: a loop register, or a channel name just fetched
                        idx = src_reg.get(8)
                        if idx == "eax" and prev_call == "_Z21SND_GetEntChannelNamei":
                            idx = "channel"
                        name = ("fmt", stack[4][1], idx)
                        if stack[0][0] == "local":
                            local[stack[0][1]] = name
                        elif src_reg.get(0) in ("ebx", "esi", "edi"):
                            regs[src_reg[0]] = name
                    if m.group(1) in SIGS:
                        kind, roles = SIGS[m.group(1)]
                        args = {role: stack.get(4 * i, ("unknown",)) for i, role in enumerate(roles)}
                        yield f, ln, kind, args, lines
                    prev_call, cond = m.group(1), None
                    stack, src_reg = {}, {}
                    for r in ("eax", "ecx", "edx"):
                        regs.pop(r, None)
                    xmm = {}
                    continue
                if s.startswith(("ret", "leave")):
                    regs, stack, xmm, local, src_reg = {}, {}, {}, {}, {}

    @staticmethod
    def branch_value(lines, label):
        """`label: mov eax, IMM` -> IMM."""
        for i, line in enumerate(lines):
            if line.strip() == label + ":":
                m = re.match(r"\s*mov eax,\s*(0x[0-9a-f]+)$", lines[i + 1])
                return int(m.group(1), 16) if m else None
        return None

    @staticmethod
    def loop_count(lines, ln, reg):
        """The bound of the loop around line ln: `cmp reg, N` then jnz/jl back."""
        for i in range(ln, min(len(lines), ln + 400)):
            m = re.match(r"\s*cmp %s,\s*(0x[0-9a-f]+|\d+)$" % reg, lines[i])
            if m and i + 1 < len(lines) and re.match(r"\s*j(?:nz|ne|l|b)\s", lines[i + 1]):
                return int(m.group(1), 0)
        return None

    def value(self, src, strings, floats):
        if re.fullmatch(r"-?0x[0-9a-fA-F]+|-?\d+", src):
            return ("imm", int(src, 0) & 0xFFFFFFFF)
        if src in strings:
            return ("str", strings[src])
        if src in self.global_strings:
            return ("str", self.global_strings[src])
        if src in self.global_dd or src in floats:
            return ("sym", src)
        return ("sym", src)

    def enum_list(self, sym, f=None):
        """The strings of a dd list of names; labels of the file f (the one that uses the list) first."""
        local_dd = self.file_dd.get(f, {})
        local = self.file_strings.get(f, {})
        vals = local_dd.get(sym) or self.global_dd.get(sym)
        if not vals:
            return None
        # the list's own file, where it is defined, is where its labels are
        home = next((g for g, dd in self.file_dd.items() if sym in dd), None)
        if sym not in local_dd and home is not None:
            local = self.file_strings[home]
        out = []
        for v in vals:
            if v in ("0x0", "0"):
                break
            s = local.get(v, self.global_strings.get(v))
            if s is None:
                return None
            out.append(s)
        return out or None


def instances(dasm, a, lines, ln, channels):
    """A register call made in a loop -> one (args, extra proof) per index."""
    name = a["name"]
    if name[0] == "str":
        return [(a, None)]
    if name[0] == "arr":
        count = len(dasm.enum_list(name[1]) or [])
        indices = list(range(count))
    elif name[0] == "fmt" and name[2] == "channel" and channels:
        indices = list(range(len(channels[0])))
    elif name[0] == "fmt" and name[2] in ("ebx", "esi", "edi"):
        n = Dasm.loop_count(lines, ln, name[2])
        indices = list(range(n)) if n else []
    else:
        return []
    out = []
    for i in indices:
        b = {}
        for role, v in a.items():
            if v[0] == "fmt":
                b[role] = ("str", v[1].replace("%s", channels[0][i]) if v[2] == "channel" else v[1] % i)
            elif v[0] == "arr":
                el = dasm.global_dd[v[1]][i] if i < len(dasm.global_dd[v[1]]) else None
                if el in dasm.global_strings:
                    b[role] = ("str", dasm.global_strings[el])
                elif el and re.fullmatch(r"0x[0-9a-fA-F]+", el):
                    b[role] = ("imm", int(el, 16))
                else:
                    b[role] = ("unknown",)
            elif v[0] == "imm" and len(v) > 2:
                b[role] = ("imm", v[2].get(i, v[1]))
            else:
                b[role] = v
        extra = channels[1] if name[0] == "fmt" and name[2] == "channel" else None
        out.append((b, extra))
    return out


def stock_dasm(store, dasm, channels=None):
    count = 0
    by_name = OrderedDict()
    for f, ln, kind, a0, lines in dasm.registrations():
        for a, extra in instances(dasm, a0, lines, ln, channels):
            if a["name"][0] != "str" or not re.fullmatch(NAME_RE, a["name"][1]):
                continue
            name = a["name"][1]
            rec = {"reg": "dasm", "type": kind}
            if a["flags"][0] == "imm":
                rec["flags"] = a["flags"][1] & 0xFFFF
            if a["desc"][0] == "str":
                rec["desc"] = a["desc"][1]

            def fl(role):
                v = a.get(role)
                return f32(v[1]) if v and v[0] == "imm" else None

            def it(role):
                v = a.get(role)
                return s32(v[1]) if v and v[0] == "imm" else None

            if kind == "bool":
                v = it("v0")
                rec["default"] = None if v is None else (1 if v & 0xFF else 0)
            elif kind == "int":
                rec.update(default=it("v0"), min=num(it("min")), max=num(it("max")))
            elif kind == "float":
                rec.update(default=num(fl("v0")), min=num(fl("min")), max=num(fl("max")))
            elif kind == "string":
                rec["default"] = a["v0"][1] if a["v0"][0] == "str" else None
            elif kind == "enum":
                values = dasm.enum_list(a["list"][1], f) if a["list"][0] == "sym" else None
                idx = it("v0")
                rec["values"] = values
                if values and idx is not None and 0 <= idx < len(values):
                    rec["default"] = values[idx]
            else:
                n = {"color": 4, "vec2": 2, "vec3": 3, "vec4": 4}[kind]
                vals = [fl("v%d" % i) for i in range(n)]
                if None not in vals:
                    rec["default"] = " ".join(str(num(v)) for v in vals)
                if kind != "color":
                    rec.update(min=num(fl("min")), max=num(fl("max")))
            rec["proof"] = [("registration", rel(f), "line %d" % ln)] + ([extra] if extra else [])
            by_name.setdefault(name.lower(), []).append((name, rec))
            count += 1
    for key, lst in by_name.items():
        # re-registering adds flags, as Dvar_Reregister does
        name, rec = lst[0]
        rec = dict(rec)
        flags = [r.get("flags") for _, r in lst if r.get("flags") is not None]
        if flags:
            rec["flags"] = 0
            for x in flags:
                rec["flags"] |= x
        proofs = [pr for _, r in lst for pr in r["proof"]]
        rec.pop("proof")
        store.add("stock", name, proof=proofs, **rec)
    return count


BY_NAME_RE = re.compile(r"call (_Z\d+Dvar_(?:Get\w*|FindVar|FindMalleableVar|Set\w*ByName|SetFromStringByName\w*|"
                        r"Reset\w*)PKc\w*)")


def stock_by_name(store, dasm):
    """Dvars the engine reads or writes by name (Dvar_GetInt("x"), Dvar_FindVar,
    Dvar_Set*ByName) without registering them: scripts or the player create
    them, so they have no registration flags."""
    count = 0
    for f, t in dasm.texts.items():
        lines = t.split("\n")
        for i, line in enumerate(lines):
            m = re.match(r"\s*mov dword \[esp\],\s*(_cstring_\w+)$", line)
            if not m or m.group(1) not in dasm.global_strings:
                continue
            for nxt in lines[i + 1:i + 3]:
                c = BY_NAME_RE.search(nxt)
                if c:
                    name = dasm.global_strings[m.group(1)]
                    if re.fullmatch(NAME_RE, name):
                        store.add("stock", name, proof=("engine use", rel(f), "line %d (%s)" % (
                            i + 1, re.sub(r"^_Z\d+|PKc\w*$", "", c.group(1)))))
                        count += 1
                    break
                if nxt.strip().startswith("call"):
                    break
    return count


def stock_runtime(store, dasm):
    """ui_lastServerRefresh_<source>: written with Dvar_SetStringByName(va(
    "ui_lastServerRefresh_%i", ui_netSource), ...), one per server source; never
    registered, so it has no flags. The sources are ui_netSource's range."""
    src = store.items.get("ui_netsource", {}).get("src", {}).get("stock", {})
    if src.get("min") is None or src.get("max") is None:
        return 0
    count = 0
    for f, t in dasm.texts.items():
        lines = t.split("\n")
        for i, line in enumerate(lines):
            if not re.search(r"\], _cstring_ui_lastserverref$", line):
                continue
            if not any("Dvar_SetStringByName" in x for x in lines[i:i + 30]):
                continue
            if dasm.global_strings.get("_cstring_ui_lastserverref") != "ui_lastServerRefresh_%i":
                continue
            for n in range(src["min"], src["max"] + 1):
                store.add("stock", "ui_lastServerRefresh_%d" % n, type="string",
                          proof=("engine use", rel(f), "line %d (set by name, one per ui_netSource)" % (i + 1)))
                count += 1
    return count


def stock_winexe(store, exe, label):
    """The Windows executable's own registrations (cod4_winexe.py) over the
    disassembly's: its flags win, its string defaults and enum value lists are
    taken as they are, and it fills in what the disassembly lacks (Windows-only
    dvars). Returns statistics for the summary."""
    import cod4_winexe
    # names whose type a registration states (the disassembly's, or CoD4x's for the Windows-only ones
    # such as r_autopriority, the only names the Windows Dvar_RegisterBool wrapper is called with)
    known = {}
    for k, v in store.items.items():
        for s, reg in (("stock", "dasm"), ("cod4x", "cod4x")):
            if v["src"].get(s, {}).get("reg") == reg and v["src"][s].get("type"):
                known.setdefault(k, v["src"][s]["type"])
    regs, funcs = cod4_winexe.registrations(exe, known)
    by_name = OrderedDict()
    for r in regs:
        if r.get("name"):
            by_name.setdefault(r["name"].lower(), []).append(r)
    stats = OrderedDict([("register functions", len(funcs)), ("registrations", len(regs)),
                         ("dvars", len(by_name)), ("flags agree with the dasm", 0), ("flags differ", []),
                         ("new (not in the dasm)", [])])

    def conv(r, v):
        if v is None:
            return None
        if r["type"] == "float":
            return num(v)
        if isinstance(v, list):
            return None if None in v else " ".join(str(num(x)) for x in v)
        if isinstance(v, int) and r["type"] == "int":
            return num(v)
        return v

    for key, lst in by_name.items():
        # flags: a re-registration in another function adds its flags (Dvar_Reregister); a second one in the
        # same function is a branch (dedicated: CVAR_ROM only when started as a dedicated server)
        flags, funcs_seen = None, set()
        for r in lst:
            if r["func"] in funcs_seen or r.get("flags") is None:
                continue
            funcs_seen.add(r["func"])
            flags = (flags or 0) | r["flags"]
        first = lst[0]
        typed = next((r for r in lst if r.get("type")), first)
        e = store.items.get(key)
        dasm_src = e["src"].get("stock", {}) if e else {}
        if not dasm_src.get("reg"):
            stats["new (not in the dasm)"].append(first["name"])
        elif dasm_src.get("flags") is not None and flags is not None:
            if dasm_src["flags"] == flags:
                stats["flags agree with the dasm"] += 1
            else:
                stats["flags differ"].append("%s 0x%X -> 0x%X" % (first["name"], dasm_src["flags"], flags))
        ty = typed.get("type")
        values = typed.get("values")
        default = conv(typed, typed.get("default")) if ty else None
        if ty == "enum":
            # an index: shown as its value; a list built at run time (r_mode's resolutions) leaves it unknown
            idx = typed.get("default")
            default = values[idx] if values and isinstance(idx, int) and 0 <= idx < len(values) else None
        proof = [("registration", label, "code at 0x%X" % r["va"]) for r in lst]
        fields = {"reg": "exe", "type": ty, "flags": flags, "desc": typed.get("desc") or None,
                  "default": default, "values": values}
        if ty in ("int", "float", "vec2", "vec3", "vec4"):
            fields["min"] = conv(typed, typed.get("min")) if ty in ("int", "float") else num(typed.get("min"))
            fields["max"] = conv(typed, typed.get("max")) if ty in ("int", "float") else num(typed.get("max"))
        store.add("stock", first["name"], proof=proof, **{k: v for k, v in fields.items() if k != "reg"})
        src = store.items[key]["src"]["stock"]
        if not src.get("reg"):
            src["reg"] = "exe"
        # the executable's flags are the PC's; its strings are read as they are (the disassembly's
        # labels can point at the wrong string); numbers stay the disassembly's where it has them
        if flags is not None:
            src["flags"] = flags
        if ty and not src.get("type"):
            src["type"] = ty
        if values and (not src.get("values") or len(src["values"]) == len(values)):
            if src.get("values") and src.get("default") in src["values"]:
                src["default"] = values[src["values"].index(src["default"])]
            src["values"] = values
        if ty == "string" and isinstance(default, str):
            src["default"] = default
        src["exe"] = True
    return stats


def string_proof(path, data, name, label):
    o = data.find(b"\0" + name.encode() + b"\0")
    if o < 0:
        return None
    return ("string", label, "file offset 0x%X" % (o + 1))


# --------------------------------------------------------------------------
# text: menus, scripts, configs
# --------------------------------------------------------------------------

MENU_RES = [
    r'\b(?:dvartest|dvarfloat|dvarint|dvarstring|dvarbool|dvarenumlist|dvarfloatlist|dvarstrlist|dvar)\b\s*"('
    + NAME_RE + r')"',
    r'\bdvar(?:int|float|string|bool)\s*\(\s*"?(' + NAME_RE + r')"?\s*\)',
    r'\b(?:setfromdvar|openmenuondvar|openmenuondvarnot|setdvar|execondvar\w*)\b\s+"?(' + NAME_RE + r')"?',
    r'\b(?:exec|uiscript)\s+"[^"]*?\b(?:seta?|sets|setu|toggle)\s+(' + NAME_RE + r')',
]
# GSC is case-insensitive (stock scripts write setclientdvar as often as setClientDvar); Promod's own
# wrappers setDvarDefault / setServerDvarDefault / forceDvar take the name first too, and
# promod/dvarmon.gsc watches a strTok list of names.
GSC_RES = [
    re.compile(r'\b(?:getDvar|getDvarInt|getDvarFloat|setDvar|setClientDvar|setSavedDvar|makeDvarServerInfo|'
               r'setDvarIfUninitialized|setDvarDefault|setServerDvarDefault|forceDvar)\s*\(\s*"(' + NAME_RE +
               r')"(?!\s*\+)', re.I),
    re.compile(r'\bsetClientDvars\s*\(([^;]*)\)', re.I),
    re.compile(r'\bdvars\s*=\s*strTok\(\s*"([^"]+)"\s*,\s*"([^"])"\s*\)', re.I),
]
CFG_RE = re.compile(r'^\s*(?:seta|sets|setu|set)\s+(' + NAME_RE + r')\s*(.*?)\s*$', re.I | re.M)


def blank_comments(text):
    text = re.sub(r"/\*.*?\*/", lambda m: re.sub(r"[^\n]", " ", m.group(0)), text, flags=re.S)
    return re.sub(r"//[^\n]*", lambda m: " " * len(m.group(0)), text)


def menu_text(text):
    """Comments and key binding items blanked (their "dvar" is the command the
    key runs). Exported menus write the item type as a number: 14 is
    ITEM_TYPE_BIND."""
    text = blank_comments(text)
    parts = re.split(r"(?=\bitemDef\b)", text, flags=re.I)
    bind = re.compile(r"\bITEM_TYPE_BIND\b|^\s*type\s+14\s*$", re.M)
    return "".join(re.sub(r"[^\n]", " ", p) if bind.search(p) else p for p in parts)


KEYWORDS = {"if", "and", "or", "not", "set", "seta", "exec", "true", "false", "menu", "focus", "self", "local",
            "name", "team", "int", "float", "string", "bool"}


def scan_text(store, source, text, kind, label, cfg_defaults=False):
    names = OrderedDict()
    proof_kind = {"menu": "menu", "gsc": "script", "cfg": "config"}[kind]
    if kind == "menu":
        text = menu_text(text)
        for rx in MENU_RES:
            for m in re.finditer(rx, text, re.I):
                names.setdefault(m.group(1), line_of(text, m.start()))
    elif kind == "gsc":
        text = blank_comments(text)
        for m in GSC_RES[0].finditer(text):
            names.setdefault(m.group(1), line_of(text, m.start()))
        for m in GSC_RES[1].finditer(text):               # setClientDvars( "a", 1, "b", 2 )
            parts = [p.strip() for p in m.group(1).split(",")]
            for i in range(0, len(parts), 2):
                if re.fullmatch(r'"' + NAME_RE + r'"', parts[i]):
                    names.setdefault(parts[i][1:-1], line_of(text, m.start()))
        for m in GSC_RES[2].finditer(text):               # dvars = strTok( "a|b|c", "|" )
            for n in m.group(1).split(m.group(2)):
                if re.fullmatch(NAME_RE, n.strip()):
                    names.setdefault(n.strip(), line_of(text, m.start()))
    elif kind == "cfg":
        for m in CFG_RE.finditer(text):
            name = m.group(1)
            names.setdefault(name, line_of(text, m.start()))
            if cfg_defaults:
                value = m.group(2).strip()
                if value.startswith('"'):
                    end = value.find('"', 1)
                    value = value[1:end] if end > 0 else value[1:]
                else:
                    value = value.split("//")[0].strip()
                store.add(source, name, cfgDefault=value, proof=(proof_kind, label, "line %d" % line_of(text, m.start())))
    for n, line in names.items():
        if n.lower() not in KEYWORDS and not n.startswith("_"):
            store.add(source, n, seen=kind, proof=(proof_kind, label, "line %d" % line))
    return len(names)


# Multiplayer fast files of a stock install; the singleplayer ones use dvars
# the multiplayer binary does not have.
STOCK_MP_FF = re.compile(r"^(common_mp|localized_common_mp|code_post_gfx_mp|localized_code_post_gfx_mp|ui_mp|mp_\w+)$")
COD4X_FF = re.compile(r"^cod4x_")


def find_ff(cod4, name):
    hits = glob.glob(os.path.join(cod4, "zone", "*", name + ".ff")) + glob.glob(os.path.join(cod4, "**", name + ".ff"),
                                                                                 recursive=True)
    return hits[0] if hits else None


def channel_list(ff_out, cod4):
    """The sound channels of code_post_gfx_mp.ff's soundaliases/channels.def:
    BG_RegisterDvars registers one bg_shock_volume_<channel> per channel."""
    path = os.path.join(ff_out, "code_post_gfx_mp", "raw", "soundaliases", "channels.def")
    ff_path = find_ff(cod4, "code_post_gfx_mp")
    if not os.path.isfile(path) or ff_path is None:
        return None
    names = []
    for line in open(path, encoding="latin-1"):
        line = line.split("#")[0].strip()
        if line:
            names.append(line.split(",")[0].strip())
    return names, ("channel list", rel(ff_path) + ":soundaliases/channels.def", "%d channels" % len(names))


def scan_ff_exports(store, ff_out, cod4):
    stats = OrderedDict([("stock", 0), ("cod4x", 0)])
    for folder in sorted(glob.glob(os.path.join(ff_out, "*"))):
        ff = os.path.basename(folder)
        if STOCK_MP_FF.match(ff) and not ff.endswith(("_load",)):
            source = "stock"
        elif COD4X_FF.match(ff):
            source = "cod4x"
        else:
            continue
        ff_path = find_ff(cod4, ff)
        if ff_path is None or (source == "stock" and "usermaps" in ff_path.lower()):
            continue
        raw = os.path.join(folder, "raw")
        for p in glob.glob(os.path.join(raw, "**", "*"), recursive=True):
            low = p.lower()
            inner = os.path.relpath(p, raw).replace("\\", "/")
            label = rel(ff_path) + ":" + inner
            if low.endswith(".menu"):
                kind = "menu"
            elif low.endswith(".gsc"):          # maps/mp, maps/createart, maps/createfx, codescripts, mptype
                kind = "gsc"
            elif low.endswith(".cfg"):
                kind = "cfg"
            else:
                continue
            text = open(p, encoding="latin-1").read()
            stats[source] += scan_text(store, source, text, kind, label,
                                       cfg_defaults=(kind == "cfg" and os.path.basename(low) == "default_mp.cfg"))
    return stats


# --------------------------------------------------------------------------
# CoD4x (C source)
# --------------------------------------------------------------------------

def split_args(s):
    out, depth, cur, q = [], 0, "", False
    i = 0
    while i < len(s):
        c = s[i]
        if q:
            cur += c
            if c == "\\" and i + 1 < len(s):
                cur += s[i + 1]
                i += 1
            elif c == '"':
                q = False
        elif c == '"':
            q = True
            cur += c
        elif c in "([{":
            depth += 1
            cur += c
        elif c in ")]}":
            depth -= 1
            cur += c
        elif c == "," and depth == 0:
            out.append(cur.strip())
            cur = ""
        else:
            cur += c
        i += 1
    if cur.strip():
        out.append(cur.strip())
    return out


def call_args(text, start):
    depth, q = 0, False
    for i in range(start, min(len(text), start + 4000)):
        c = text[i]
        if q:
            if c == "\\":
                continue
            if c == '"' and text[i - 1] != "\\":
                q = False
            continue
        if c == '"':
            q = True
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return text[start + 1:i], i
    return None, start


def c_flags(expr):
    expr = re.sub(r"\(\s*(?:unsigned\s+)?(?:short|int|uint16_t)\s*\)", "", expr)
    total = 0
    for tok in re.findall(r"[A-Za-z_]\w*|0x[0-9A-Fa-f]+|\d+", expr):
        if tok in FLAG_NAMES:
            total |= FLAG_NAMES[tok]
        elif re.fullmatch(r"0x[0-9A-Fa-f]+|\d+", tok):
            total |= int(tok, 0)
        elif tok in ("u", "U"):
            continue
        else:
            return None
    return total


def c_value(tok):
    tok = tok.strip()
    if tok in ("qtrue", "true"):
        return 1
    if tok in ("qfalse", "false"):
        return 0
    m = re.fullmatch(r'"((?:[^"\\]|\\.)*)"', tok)
    if m:
        return m.group(1)
    t2 = re.sub(r"[fF]$", "", tok)
    if re.fullmatch(r"-?\d+\.\d*(e[+-]?\d+)?|-?\.\d+", t2):
        return num(float(t2))
    if re.fullmatch(r"-?(0x[0-9A-Fa-f]+|\d+)[uU]?", tok):
        # an int argument: 0x80000000 is INT_MIN, as the compiler passes it
        return num(s32(int(tok.rstrip("uU"), 0) & 0xFFFFFFFF))
    return {"FLT_MAX": "inf", "-FLT_MAX": "-inf", "INT_MAX": "inf", "INT_MIN": "-inf"}.get(tok)


C_KINDS = {"Bool": ("bool", 4), "Int": ("int", 6), "Float": ("float", 6), "String": ("string", 4),
           "Enum": ("enum", 5), "Color": ("color", 7), "Vec2": ("vec2", 7), "Vec3": ("vec3", 8), "Vec4": ("vec4", 9)}


def dead_lines(text):
    """Line numbers inside #if 0 (its #else / #elif part is live)."""
    dead, stack = set(), []
    for i, line in enumerate(text.split("\n"), 1):
        m = re.match(r"\s*#\s*(if|ifdef|ifndef|elif|else|endif)\b(.*)", line)
        if m:
            kind, cond = m.group(1), m.group(2).strip()
            if kind in ("if", "ifdef", "ifndef"):
                stack.append(kind == "if" and cond in ("0", "(0)"))
            elif kind in ("else", "elif") and stack:
                stack[-1] = False
            elif kind == "endif" and stack:
                stack.pop()
            continue
        if any(stack):
            dead.add(i)
    return dead


FUNC_RE = re.compile(r"^[A-Za-z_][\w \t\*]*?\b([A-Za-z_]\w*)\s*\([^;{}]*\)\s*\{", re.M)


def in_dedicated_branch(t, pos):
    """Whether pos sits in the block of an "if (com_dedicated->integer)" that is still open."""
    m = None
    for m in re.finditer(r"\bif\s*\(\s*com_dedicated->integer\s*\)\s*\{", t[:pos]):
        pass
    if m is None:
        return False
    body = t[m.end():pos]
    return body.count("{") >= body.count("}")


def cod4x_source(store, root, flag_changes, label="CoD4x"):
    """Cvar_Register* calls of a CoD4x source tree, without the ones that are never built (#if 0) or
    sit in a function nothing calls (sv_bot.c's SV_BotInitCvars: its only call is inside #if 0)."""
    texts = {p: open(p, encoding="latin-1").read() for ext in ("*.c", "*.cpp")
             for p in glob.glob(os.path.join(root, "**", ext), recursive=True)}
    dead = {p: dead_lines(t) for p, t in texts.items()}
    # references are counted without comments (Quake-style headers name the function they describe)
    plain = {p: blank_comments(t) for p, t in texts.items()}
    # the hand-written assembly calls C functions too, and CoD4x hooks many into the engine by address
    # (SetCall(0x..., Func)): any live reference counts, not only a call
    others = {p: (re.sub(r";[^\n]*", "", t) if p.lower().endswith(".asm") else blank_comments(t))
              for ext in ("*.asm", "*.h") for p in glob.glob(os.path.join(root, "**", ext), recursive=True)
              for t in [open(p, encoding="latin-1").read()]}
    live_calls = {}

    def called(func):
        if func not in live_calls:
            word = re.compile(r"\b" + re.escape(func) + r"\b")
            head = re.compile(r"^[A-Za-z_][\w \t\*]*\b" + re.escape(func) + r"\s*\(")
            n = 0
            for p, t in list(plain.items()) + list(others.items()):
                for m in word.finditer(t):
                    if p in dead and line_of(t, m.start()) in dead[p]:
                        continue
                    line = t[t.rfind("\n", 0, m.start()) + 1:t.find("\n", m.start())]
                    if head.match(line):
                        continue        # its definition or a prototype (they start in column 0)
                    n += 1
            live_calls[func] = n > 0
        return live_calls[func]

    count, skipped = 0, []
    for p, t in texts.items():
        funcs = [(m.start(), m.group(1)) for m in FUNC_RE.finditer(plain[p])
                 if m.group(1) not in ("if", "for", "while", "switch", "return", "sizeof")]
        starts = [x[0] for x in funcs]
        for m in re.finditer(r"\bCvar_Register(Bool|Int|Float|String|Enum|Color|Vec2|Vec3|Vec4)\s*\(", t):
            args_text, end = call_args(t, m.end() - 1)
            if args_text is None:
                continue
            a = split_args(args_text)
            kind, n = C_KINDS[m.group(1)]
            if len(a) != n or not re.fullmatch(r'"' + NAME_RE + r'"', a[0]):
                continue
            ln = line_of(t, m.start())
            i = bisect.bisect_right(starts, m.start()) - 1
            func = funcs[i][1] if i >= 0 else None
            if ln in dead[p] or (func and func != "main" and not called(func)):
                skipped.append("%s (%s:%d)" % (a[0][1:-1], rel(p), ln))
                continue
            if in_dedicated_branch(plain[p], m.start()) and re.search(
                    r"\bCvar_Register\w*\s*\(\s*" + re.escape(a[0]), plain[p][m.end():]):
                skipped.append("%s (%s:%d, the dedicated server's value)" % (a[0][1:-1], rel(p), ln))
                continue
            rec = {"reg": "cod4x", "type": kind, "flags": c_flags(a[-2]), "desc": c_value(a[-1])}
            cond = re.fullmatch(r"\s*(\w+)\s*\?\s*(.+?)\s*:\s*(.+?)\s*", a[-2])
            if cond and c_flags(cond.group(2)) is not None and c_flags(cond.group(3)) is not None:
                # com_securemode ? CVAR_INIT : 0: the flags without the condition, and the ones it adds
                rec["flags"] = c_flags(cond.group(3))
                rec["flagsIf"] = (cond.group(1), c_flags(cond.group(2)))
            if kind in ("bool", "string"):
                rec["default"] = c_value(a[1])
            elif kind in ("int", "float"):
                rec.update(default=c_value(a[1]), min=c_value(a[2]), max=c_value(a[3]))
            store.add("cod4x", a[0][1:-1], proof=("registration", rel(p), "line %d" % ln), **rec)
            count += 1
        # Cvar_AddFlags(var, CVAR_ROM) / Cvar_ClearFlags(var, ...): which dvar is the variable? Its
        # registration in the same file says. A flag added and cleared again later is only temporary
        # (dedicated: read-only while CoD4x runs the profile's config, common.c).
        changes = []
        for m in re.finditer(r"\bCvar_(AddFlags|ClearFlags)\s*\(\s*(\w+)\s*,\s*([^)]+)\)", t):
            if line_of(t, m.start()) in dead[p]:
                continue
            reg = re.search(r"\b" + re.escape(m.group(2)) + r"\s*=\s*Cvar_Register\w*\s*\(\s*\"(" + NAME_RE + r")\"", t)
            if reg:
                changes.append((reg.group(1), m.group(1), c_flags(m.group(3)),
                                (rel(p), "line %d" % line_of(t, m.start())), label))
        for c in changes:
            later = int(c[3][1].split()[1])
            undone = any(d[0] == c[0] and d[1] == "ClearFlags" and d[2] == c[2] and int(d[3][1].split()[1]) > later
                         for d in changes)
            if c[1] == "AddFlags" and not undone:
                flag_changes.append(c)
    return count, skipped


# --------------------------------------------------------------------------
# stock: the names the gametype scripts build
# --------------------------------------------------------------------------

# _globallogic.gsc's register functions: the name's suffix and how the script reads the value
REGISTER_FUNCS = OrderedDict([("registerTimeLimitDvar", ("timelimit", "getDvarFloat")),
                              ("registerScoreLimitDvar", ("scorelimit", "getDvarInt")),
                              ("registerRoundLimitDvar", ("roundlimit", "getDvarInt")),
                              ("registerNumLivesDvar", ("numlives", "getDvarInt")),
                              ("registerRoundSwitchDvar", ("roundswitch", "getDvarInt")),
                              ("registerWinLimitDvar", ("winlimit", "getDvarInt"))])


def gametype_dvars(store, ff_out, cod4):
    """scr_<gametype>_<limit>: _globallogic.gsc builds the name as "scr_" + gametype + "_timelimit"
    (and so on) when a gametype script calls register*Dvar( level.gameType or "name", default, min,
    max ); the respawn delays it reads as "scr_" + level.gameType + "_playerrespawndelay". Listed per
    stock gametype, with the default and range the script sets, and marked as generated."""
    folder = os.path.join(ff_out, "common_mp", "raw", "maps", "mp", "gametypes")
    ff_path = find_ff(cod4, "common_mp")
    logic_path = os.path.join(folder, "_globallogic.gsc")
    if not os.path.isfile(logic_path) or ff_path is None:
        return 0
    logic = blank_comments(open(logic_path, encoding="latin-1").read())
    label = rel(ff_path) + ":maps/mp/gametypes/"
    built = {f: v for f, v in REGISTER_FUNCS.items()
             if re.search(r'"scr_"\s*\+\s*\w+\s*\+\s*"_' + v[0] + '"', logic)}
    count, gametypes = 0, []
    for p in sorted(glob.glob(os.path.join(folder, "*.gsc"))):
        gt = os.path.basename(p)[:-4]
        if gt.startswith("_"):
            continue
        gametypes.append(gt)
        t = blank_comments(open(p, encoding="latin-1").read())
        for m in re.finditer(r'\b(register\w+Dvar)\s*\(\s*("\w+"|level\.gameType)\s*,\s*([^,]+),\s*([^,]+),\s*([^)]+)\)', t):
            if m.group(1) not in built:
                continue
            suffix, reader = built[m.group(1)]
            g = gt if m.group(2) == "level.gameType" else m.group(2).strip('"')
            default, low, high = (c_value(x) for x in m.groups()[2:])
            store.add("stock", "scr_%s_%s" % (g, suffix), reg="gsc", default=default, min=low, max=high,
                      desc='Generated name: "scr_" + gametype + "_%s", set up by %s.gsc for %s with %s in '
                           '_globallogic.gsc (default and range from that call; the script reads it with %s).'
                           % (suffix, gt, g, m.group(1), reader),
                      proof=("script", label + os.path.basename(p), "line %d" % line_of(t, m.start())))
            count += 1
    for m in re.finditer(r'\b(getDvar\w*)\s*\(\s*"scr_"\s*\+\s*level\.gameType\s*\+\s*"_(\w+)"\s*\)', logic, re.I):
        for gt in gametypes:
            store.add("stock", "scr_%s_%s" % (gt, m.group(2)), reg="gsc",
                      desc='Generated name: "scr_" + level.gameType + "_%s", read by _globallogic.gsc with %s '
                           '(for %s); nothing sets a default.' % (m.group(2), m.group(1), gt),
                      proof=("script", label + "_globallogic.gsc", "line %d" % line_of(logic, m.start())))
            count += 1
    return count


# --------------------------------------------------------------------------
# Promod
# --------------------------------------------------------------------------

# An enforcer: shown (and the screen blocked) for a player who is not spectating, without sv_cheats
ENFORCER_SIG = re.compile(r'!\s*dvarint\(\s*"?sv_cheats"?\s*\)\s*&&\s*team\(\s*"?name"?\s*\)\s*!=\s*"TEAM_SPECTATOR"', re.I)
ENFORCER_TEST = re.compile(r'dvar(?:int|float|bool|string)\s*\(\s*"?(' + NAME_RE + r')"?\s*\)\s*'
                           r'(?:(!=|==|>=|<=|>|<)\s*("[^"]*"|-?[\d.]+|dvar\w+\s*\(\s*"?' + NAME_RE + r'"?\s*\)))?', re.I)


def promod_version(root, fallback):
    """'Promod 2.91' from the newest game["PROMOD_VERSION"] the scripts set."""
    found = []
    for p in glob.glob(os.path.join(root, "**", "*.gsc"), recursive=True):
        found += re.findall(r'PROMOD_VERSION"\s*\]\s*=\s*"[^"]*?V(\d+\.\d+)"', open(p, encoding="latin-1").read())
    return "Promod " + max(found, key=float) if found else fallback


def promod_source(store, root, enforce, version):
    """Scripts, menus and configs; the enforcer conditions of the menus (enforce: lower-case name ->
    {version: {"tests": [(op, value)], "ref": file:line}})."""
    count = 0
    for p in sorted(glob.glob(os.path.join(root, "**", "*"), recursive=True)):
        low = p.lower()
        if low.endswith(".gsc"):
            kind = "gsc"
        elif low.endswith(".menu"):
            kind = "menu"
        elif low.endswith(".cfg"):
            kind = "cfg"
        else:
            continue
        t = open(p, encoding="latin-1").read()
        count += scan_text(store, "promod", t, kind, rel(p))
        if kind != "menu":
            continue
        # Promod X: #define DVAR_ENFORCER ( ... ); the current version's exported menus have the
        # macros expanded: visible when ( ( ! dvarint( "sv_cheats" ) && ... ) )
        bodies = [(m.group(1), m.start()) for m in re.finditer(r"#define\s+\w*ENFORCER\w*\s+(.+)", t)]
        bodies += [(m.group(1), m.start()) for m in re.finditer(r"\bvisible\s+when\s*(\(.*\))", t)]
        for body, pos in bodies:
            if not ENFORCER_SIG.search(body):
                continue
            where = (rel(p), "line %d" % line_of(t, pos))
            for d in ENFORCER_TEST.finditer(body):
                name, op, value = d.group(1), d.group(2), d.group(3)
                if name.lower() == "sv_cheats":
                    continue
                tests = [(op, (value or "").strip('"'))]
                other = re.match(r"dvar\w+\s*\(\s*\"?(" + NAME_RE + r")", value or "")
                if other:
                    tests = [("==", other.group(1))]
                    # the other side of the equality is just as enforced
                    rec2 = enforce.setdefault(other.group(1).lower(), OrderedDict()).setdefault(
                        version, {"tests": [], "ref": "%s:%s" % (where[0], where[1].replace("line ", ""))})
                    if ("==", name) not in rec2["tests"]:
                        rec2["tests"].append(("==", name))
                    store.add("promod", other.group(1), seen="menu", proof=("menu",) + where)
                rec = enforce.setdefault(name.lower(), OrderedDict()).setdefault(
                    version, {"tests": [], "ref": "%s:%s" % (where[0], where[1].replace("line ", ""))})
                for x in tests:
                    if x not in rec["tests"]:
                        rec["tests"].append(x)
                store.add("promod", name, seen="menu", proof=("menu",) + where)
    return count


def requirement(tests, store):
    """The value an enforcer wants, as "is not 125" / "is outside 125 to 250" / "is not equal to x"."""
    ops = {}
    for op, v in tests:
        ops.setdefault(op, []).append(v)
    if "==" in ops:
        other = ops["=="][0]
        return "is not equal to " + store.items.get(other.lower(), {}).get("name", other)
    if "<" in ops and ">" in ops:
        return "is outside %s to %s" % (ops["<"][0], ops[">"][0])
    if "!=" in ops:
        return "is not " + ops["!="][0]
    if None in ops:
        return "is not 0"
    return "fails " + ", ".join("%s %s" % (op, v[0]) for op, v in ops.items())


# --------------------------------------------------------------------------
# merge
# --------------------------------------------------------------------------

PROOF_ORDER = ["registration", "channel list", "engine use", "config", "script", "menu", "string"]
MAX_PROOFS = 3


def protection(e, flags, stock_flags, cod4x_flags, flag_changes, enforce, versions, store):
    """(type, reason, reference) for the dvar, or None when it has none."""
    name = e["name"]
    regs = [p for p in e["proof"] if p[0] == "registration"]

    def ref_of(p):
        return p[1] + ":" + p[2].replace("line ", "").replace("code at ", "") if p else None
    exe_reg = next((p for p in regs if "iw3mp" in p[1]), None)
    dasm_reg = next((p for p in regs if p[1].startswith("cod4_dasm")), None)
    stock_ref = ref_of(exe_reg or dasm_reg)
    x_regs = [p for p in regs if p[1].startswith("cod4x")]
    x_ref = ref_of(x_regs[0] if x_regs else None)
    x_who = "the CoD4x server" if x_regs and all(p[1].startswith("cod4x_server") for p in x_regs) else "CoD4x"
    ref = stock_ref if stock_flags is not None else x_ref
    key = name.lower()

    if stock_flags is not None and stock_flags & CHEAT:
        if cod4x_flags is not None and not cod4x_flags & CHEAT:
            return ("Stock cheat", "Registered with CVAR_CHEAT (0x80) in stock 1.7, but %s registers it without "
                                   "the flag: changeable without sv_cheats on CoD4x." % x_who, x_ref)
        return ("Engine", "Registered with CVAR_CHEAT (0x80) in the stock 1.7 binary. Only works with sv_cheats 1.",
                stock_ref)
    if cod4x_flags is not None and cod4x_flags & CHEAT:
        return ("CoD4x", "Registered with CVAR_CHEAT (0x80) by %s. Only works with sv_cheats 1." % x_who, x_ref)
    if key in enforce:
        info = enforce[key]
        order = [v for v in versions if v in info] + [v for v in info if v not in versions]
        reqs = OrderedDict((v, requirement(info[v]["tests"], store)) for v in order)
        items = list(reqs.items())
        if len(set(reqs.values())) == 1:
            text = "%s %s the screen while it %s; no cheat flag." % (
                " and ".join(order), "blocks" if len(order) == 1 else "block", items[0][1])
        else:
            text = "%s blocks the screen while it %s (%s); no cheat flag." % (
                items[0][0], items[0][1], "; ".join("%s: while it %s" % (v, r) for v, r in items[1:]))
        return ("Promod", text, info[order[0]]["ref"])
    for c in flag_changes:
        if c[0].lower() == key and c[1] == "AddFlags" and c[2] is not None and c[2] & ROM:
            return ("Read-only", "CoD4x makes it read-only (CVAR_ROM).", c[3][0] + ":" + c[3][1].replace("line ", ""))
    if flags is not None and flags & ROM:
        note = ""
        if stock_flags is not None and cod4x_flags is not None and not cod4x_flags & ROM:
            note = " On CoD4x, %s registers it without CVAR_ROM, so there it can be set." % x_who
        return ("Read-only", "Registered read-only (CVAR_ROM): only the game itself sets it." + note, ref)
    if flags is not None and flags & INIT:
        note = ""
        if stock_flags is not None and cod4x_flags is not None and not cod4x_flags & INIT:
            note = " On CoD4x, %s registers it without CVAR_INIT." % x_who
        return ("Init only", "Registered with CVAR_INIT: can only be set on the command line at start." + note, ref)
    cond = store.items.get(key, {}).get("src", {}).get("cod4x", {}).get("flagsIf")
    if cond and cond[1] & (ROM | INIT) and not (flags or 0) & (ROM | INIT):
        kind = "Read-only" if cond[1] & ROM else "Init only"
        return (kind, "%s registers it with %s only while %s is set: then it can %s; otherwise it has no such "
                      "flag." % (x_who[0].upper() + x_who[1:], "CVAR_ROM" if cond[1] & ROM else "CVAR_INIT", cond[0],
                                 "not be set" if cond[1] & ROM else "only be set on the command line at start"), x_ref)
    if stock_flags is not None and cod4x_flags is not None:
        if cod4x_flags & ROM:
            return ("Read-only", "Registered read-only (CVAR_ROM) by %s: only the game itself sets it; stock 1.7 "
                                 "does not make it read-only." % x_who, x_ref)
        if cod4x_flags & INIT:
            return ("Init only", "Registered with CVAR_INIT by %s: can only be set on the command line at start; "
                                 "stock 1.7 does not have the flag." % x_who, x_ref)
    if flags is None:
        if regs:
            return ("unknown", "Registered, but its flags could not be read from the sources.", ref_of(regs[0]))
        if any(p[0] in ("string", "engine use") for p in e["proof"]):
            return ("Script", "Nothing registers it, neither the stock 1.7 binary (Windows or Mac) nor CoD4x: the "
                              "engine only reads or sets it by name, and set, a script or a menu creates it at run "
                              "time. Such a dvar has no flags, so it is not cheat protected.", None)
        return ("Script", "Nothing registers it, neither the stock 1.7 binary (Windows or Mac) nor CoD4x: only "
                          "scripts, menus or configs use it, and set or setDvar creates it at run time. Such a dvar "
                          "has no flags, so it is not cheat protected.", None)
    return None


def build(args):
    current = promod_version(args.promod_current, "Promod (current)") if args.promod_current else None
    ROOTS[:] = [(os.path.abspath(args.cod4), "cod4"), (os.path.abspath(args.dasm), "cod4_dasm"),
                (os.path.abspath(args.cod4x), "cod4x"), (os.path.abspath(args.promod), "promod_x")]
    if args.cod4x_server:
        ROOTS.append((os.path.abspath(args.cod4x_server), "cod4x_server"))
    if current:
        ROOTS.append((os.path.abspath(args.promod_current), "promod_" + current.split()[-1].replace(".", "")))
    store = Store()
    report = OrderedDict()
    dasm = Dasm(args.dasm)
    report["stock dasm registrations"] = stock_dasm(store, dasm, channel_list(args.ff_out, args.cod4))
    report["stock runtime names"] = stock_runtime(store, dasm)
    report["stock names used by the engine"] = stock_by_name(store, dasm)
    report["fast file names (stock / cod4x)"] = scan_ff_exports(store, args.ff_out, args.cod4)
    report["generated scr_<gametype>_* names"] = gametype_dvars(store, args.ff_out, args.cod4)
    flag_changes = []
    n, skipped = cod4x_source(store, args.cod4x, flag_changes)
    report["cod4x client registrations"] = n
    report["cod4x client: never built or never called"] = skipped
    if args.cod4x_server:
        n, skipped = cod4x_source(store, os.path.join(args.cod4x_server, "src"), flag_changes, "CoD4x server")
        report["cod4x server registrations"] = n
        report["cod4x server: never built or never called"] = skipped
    exe_path = os.path.join(args.cod4, "iw3mp.exe.73a846.org")
    if not os.path.exists(exe_path):
        exe_path = os.path.join(args.cod4, "iw3mp.exe")
    exe = open(exe_path, "rb").read()
    report["stock Windows exe"] = stock_winexe(store, exe, rel(exe_path))
    enforce = OrderedDict()
    versions = []
    if current:
        report[current + " names"] = promod_source(store, args.promod_current, enforce, current)
        versions.append(current)
    report["Promod X names"] = promod_source(store, args.promod, enforce, "Promod X")
    versions.append("Promod X")
    report["Promod enforced"] = len(enforce)
    report["temporary flag changes ignored / kept"] = [c[0] + " " + c[1] for c in flag_changes]

    for key, e in store.items.items():
        if not any(p[0] in ("registration",) for p in e["proof"]):
            sp = string_proof(exe_path, exe, e["name"], rel(exe_path))
            if sp:
                e["proof"].append(sp)

    entries, proofs, removed = [], OrderedDict(), []
    for key, e in sorted(store.items.items()):
        if not e["proof"]:
            removed.append(e["name"])
            continue
        src = e["src"]
        order = [s for s in ("stock", "cod4x", "promod") if s in src and src[s].get("reg")]
        main = src[order[0]] if order else {}
        stock_flags = src.get("stock", {}).get("flags")
        cod4x_flags = src.get("cod4x", {}).get("flags")
        flags = stock_flags if stock_flags is not None else cod4x_flags
        prot = protection(e, flags, stock_flags, cod4x_flags, flag_changes, enforce, versions, store)
        default = main.get("default")
        default_from = (order[0] + (" gsc" if main.get("reg") == "gsc" else "")) if default is not None and order else None
        if default is None:
            for s in ("stock", "promod", "cod4x"):
                if src.get(s, {}).get("cfgDefault") is not None:
                    default, default_from = src[s]["cfgDefault"], s + " cfg"
                    break
        alt = {}
        for s in order[1:]:
            other = {k: src[s].get(k) for k in ("default", "min", "max") if src[s].get(k) is not None}
            if other and any(other.get(k) != main.get(k) for k in other):
                alt[s] = other
        item = OrderedDict()
        item["n"] = e["name"]
        item["s"] = [s for s in ("stock", "cod4x", "promod") if s in src]
        item["t"] = main.get("type")
        item["d"] = default
        item["dn"] = default_from
        item["mn"] = main.get("min")
        item["mx"] = main.get("max")
        item["v"] = main.get("values")
        item["f"] = flags
        item["c"] = None if flags is None else bool(flags & CHEAT) or bool(cod4x_flags and cod4x_flags & CHEAT)
        if prot and prot[0] == "Stock cheat":
            item["c"] = False
        if prot and prot[0] == "Script":
            item["c"] = False
        item["x"] = alt or None
        item["ds"] = main.get("desc") or next((src[s].get("desc") for s in order if src[s].get("desc")), None)
        if prot:
            item["p"] = [prot[0], prot[1], prot[2]]
        entries.append(OrderedDict((k, v) for k, v in item.items() if v is not None))
        pr = sorted(e["proof"], key=lambda p: PROOF_ORDER.index(p[0]))
        # one of each kind first, so the proof behind the protection reason stays
        first = [p for i, p in enumerate(pr) if i == 0 or p[0] != pr[i - 1][0]]
        keep = first + [p for p in pr if p not in first]
        proofs[e["name"]] = [list(p) for p in sorted(keep[:max(MAX_PROOFS, len(first))],
                                                     key=lambda p: PROOF_ORDER.index(p[0]))]
    report["removed (no proof)"] = removed
    report["dvars"] = len(entries)
    return entries, proofs, report


# The tabs that read a few dvars' default, range and cheat flag; the subset holds every dvar
# name their scripts quote ("r_filmTweakContrast"), so it follows the scripts by itself.
SUBSET_READERS = ("filmtweaks.js", "minimap.js", "scoreboard.js")
SUBSET_FIELDS = ("n", "d", "mn", "mx", "c")


def write_subset(path, entries, readers_dir):
    by_lower = {e["n"].lower(): e for e in entries}
    names = set()
    for reader in SUBSET_READERS:
        text = open(os.path.join(readers_dir, reader), encoding="utf-8").read()
        names.update(s.lower() for s in re.findall(r'"([A-Za-z_][A-Za-z0-9_]*)"', text) if s.lower() in by_lower)
    subset = [OrderedDict((k, by_lower[n][k]) for k in SUBSET_FIELDS if by_lower[n].get(k) is not None)
              for n in sorted(names, key=lambda n: by_lower[n]["n"].lower())]
    body = json.dumps(subset, ensure_ascii=False, separators=(",", ":")).replace("},{", "},\n{")
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("/*\n * The CoD4 dvars the filmtweaks, minimap and scoreboard tabs read (n, d, mn, mx, c\n"
                 " * as in dvars-data.js): every dvar name %s quote. Generated by\n"
                 " * tools/build-cod4-dvars.py; do not edit by hand.\n */\n" % (", ".join(SUBSET_READERS[:-1]) + " and " + SUBSET_READERS[-1]))
        fh.write("window.COD4_DVAR_SUBSET = " + body + ";\n")
    return len(subset)


def write_data(path, entries):
    """window.COD4_DVARS as the page uses it, written compactly: each protection reason once (R), an
    entry's p as [index into R, reference]; a few lines at load turn p back into [type, reason, ref]."""
    reasons, compact = OrderedDict(), []
    for item in entries:
        item = OrderedDict(item)
        if "p" in item:
            idx = reasons.setdefault((item["p"][0], item["p"][1]), len(reasons))
            item["p"] = [idx] + ([item["p"][2]] if item["p"][2] else [])
        compact.append(item)
    body = json.dumps(compact, ensure_ascii=False, separators=(",", ":")).replace("},{", "},\n{")
    table = json.dumps([list(r) for r in reasons], ensure_ascii=False, separators=(",", ":")).replace('"],["', '"],\n["')
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("/*\n * CoD4 dvars: stock 1.7, CoD4x and Promod. Generated by tools/build-cod4-dvars.py;\n"
                 " * do not edit by hand.\n *\n"
                 " * n name, s sources, t type, d default (dn: where it comes from; \"stock gsc\": the gametype\n"
                 " * script's own call), mn / mx min / max (\"inf\" / \"-inf\" where the engine sets no limit),\n"
                 " * v enum values, f flags, c cheat protected (from registration flags only; false for a dvar\n"
                 " * nothing registers; missing: unknown), x other sources' default / min / max where they\n"
                 " * differ, ds description (the game's own), p protection: [type, reason, source reference].\n"
                 " * In this file p is [index into the reasons, reference]; the function below turns it back\n"
                 " * into [type, reason, reference] when the file loads. Proofs: dvars-proof.json.\n */\n")
        fh.write("window.COD4_DVARS = (function (reasons, dvars)\n{\n"
                 "\tdvars.forEach(function (e)\n\t{\n"
                 "\t\tif (e.p)\n\t\t{\n"
                 "\t\t\tvar r = reasons[e.p[0]];\n"
                 "\t\t\te.p = [r[0], r[1], e.p.length > 1 ? e.p[1] : null];\n"
                 "\t\t}\n\t});\n\treturn dvars;\n})(" + table + ",\n" + body + ");\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--cod4", required=True, help="CoD4 install (iw3mp.exe, zone/)")
    ap.add_argument("--dasm", required=True, help="cod4_dasm/src of the CoD4x server repository")
    ap.add_argument("--cod4x", required=True, help="CoD4x client source")
    ap.add_argument("--cod4x-server", help="CoD4x server repository (its src/ registrations)")
    ap.add_argument("--promod", required=True, help="Promod X source")
    ap.add_argument("--promod-current", help="source tree of the current Promod (e.g. 2.91)")
    ap.add_argument("--ff-out", required=True, help="cod4-ff output folder with the install's fast files exported")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "js", "cod4",
                                                  "dvars-data.js"))
    ap.add_argument("--proof-out", help="where the proofs go (default: dvars-proof.json next to --out)")
    ap.add_argument("--subset-out", help="where the filmtweaks / minimap subset goes (default: dvars-subset.js "
                                         "next to --out)")
    ap.add_argument("--summary")
    args = ap.parse_args()
    entries, proofs, report = build(args)
    write_data(args.out, entries)
    subset_out = args.subset_out or os.path.join(os.path.dirname(os.path.abspath(args.out)), "dvars-subset.js")
    report["subset entries"] = write_subset(subset_out, entries, os.path.join(os.path.dirname(
        os.path.abspath(__file__)), "..", "js", "cod4"))
    proof_out = args.proof_out or os.path.join(os.path.dirname(os.path.abspath(args.out)), "dvars-proof.json")
    with open(proof_out, "w", encoding="utf-8", newline="\n") as fh:
        doc = OrderedDict([("about", "Where each dvar of dvars-data.js was found: [kind, file, place], strongest "
                                     "first, at most %d (more when needed for one of each kind)." % MAX_PROOFS), ("dvars", proofs)])
        fh.write(json.dumps(doc, ensure_ascii=False, separators=(",", ":")).replace('],"', '],\n"') + "\n")
    if args.summary:
        json.dump(report, open(args.summary, "w", encoding="utf-8"), indent=1)
    print(json.dumps(report, indent=1, ensure_ascii=False)[:4000])


if __name__ == "__main__":
    main()
